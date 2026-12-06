import { QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CaptionEditor } from "@/components/media/CaptionEditor";
import {
  resetLiveStreamStore,
  useLiveStream,
} from "@/hooks/useLiveStream";
import type {
  DashboardSummary,
  MediaGroup,
  PostsResponse,
  QueueItem,
} from "@/lib/api";
import {
  resetOptimisticModerationStore,
  runOptimisticCaptionUpdate,
  runOptimisticGroupRemoval,
  UNDO_INVALIDATION_KEYS,
} from "@/lib/optimistic-moderation";
import { createAppQueryClient } from "@/lib/query-client";
import type { TelegramToastAction } from "@/lib/telegram-toast";
import { SessionProvider } from "@/providers/SessionProvider";
import { ThemeProvider } from "@/providers/ThemeProvider";
import { createAppRouter } from "@/router";

const apiMock = vi.hoisted(() => ({
  getSession: vi.fn(),
  getDashboard: vi.fn(),
  getPosts: vi.fn(),
  getSuggestions: vi.fn(),
  getTrash: vi.fn(),
  postAction: vi.fn(),
  bulkAction: vi.fn(),
  undoBatch: vi.fn(),
  unscheduleQueue: vi.fn(),
  restoreTrash: vi.fn(),
  deleteTrash: vi.fn(),
  updateCaption: vi.fn(),
  generateCaption: vi.fn(),
}));

const tgToastMock = vi.hoisted(() => ({
  action: vi.fn(),
  success: vi.fn(),
  info: vi.fn(),
  error: vi.fn(),
}));

vi.mock("sonner", () => ({
  Toaster: () => null,
}));

vi.mock("@/lib/telegram-toast", () => ({
  tgToast: tgToastMock,
}));

vi.mock("@/lib/api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api")>("@/lib/api");
  return {
    ...actual,
    api: {
      ...actual.api,
      getSession: apiMock.getSession,
      getDashboard: apiMock.getDashboard,
      getPosts: apiMock.getPosts,
      getSuggestions: apiMock.getSuggestions,
      getTrash: apiMock.getTrash,
      postAction: apiMock.postAction,
      bulkAction: apiMock.bulkAction,
      undoBatch: apiMock.undoBatch,
      unscheduleQueue: apiMock.unscheduleQueue,
      restoreTrash: apiMock.restoreTrash,
      deleteTrash: apiMock.deleteTrash,
      updateCaption: apiMock.updateCaption,
      generateCaption: apiMock.generateCaption,
    },
  };
});

class MockEventSource {
  static instances: MockEventSource[] = [];
  url: string;
  closed = false;
  private listeners = new Map<string, Set<EventListener>>();

  constructor(url: string) {
    this.url = url;
    MockEventSource.instances.push(this);
  }

  addEventListener(type: string, listener: EventListener) {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
  }

  removeEventListener(type: string, listener: EventListener) {
    this.listeners.get(type)?.delete(listener);
  }

  close() {
    this.closed = true;
  }

  emit(type: string, payload?: unknown) {
    const set = this.listeners.get(type);
    if (!set) {
      return;
    }
    for (const listener of set) {
      listener(payload as Event);
    }
  }
}

function makeGroup(id: string, caption: string, source = "@alpha"): MediaGroup {
  return {
    group_id: id,
    caption,
    source,
    count: 1,
    is_group: false,
    items: [
      {
        path: `photos/${id}.jpg`,
        name: `${id}.jpg`,
        url: `https://example.com/${id}.jpg`,
        kind: "image",
        caption,
        source,
      },
    ],
  };
}

function makeDashboard(overrides?: Partial<DashboardSummary>): DashboardSummary {
  return {
    suggestions_count: 4,
    posts_count: 10,
    batch_count: 2,
    scheduled_count: 3,
    trash_count: 1,
    next_scheduled_at: null,
    daily: {},
    recent_events: [],
    ...overrides,
  };
}

function renderAtRoute(initialPath: string) {
  const queryClient = createAppQueryClient();
  const router = createAppRouter(
    createMemoryHistory({ initialEntries: [initialPath] }),
  );
  return {
    queryClient,
    router,
    ...render(
      <ThemeProvider>
        <QueryClientProvider client={queryClient}>
          <SessionProvider>
            <RouterProvider router={router} />
          </SessionProvider>
        </QueryClientProvider>
      </ThemeProvider>,
    ),
  };
}

describe("Power UX features (Undo, CaptionEditor, Multi-Select, Keyboard Nav, SSE, Preload)", () => {
  const originalEventSource = globalThis.EventSource;

  beforeEach(() => {
    resetOptimisticModerationStore();
    resetLiveStreamStore();
    MockEventSource.instances = [];
    vi.clearAllMocks();

    apiMock.getSession.mockResolvedValue({
      user_id: 7,
      username: "chief_mod",
      language: "en",
      languages: { en: "English", ru: "Russian" },
      default_language: "en",
      bot_username: "meme_bot",
    });
    apiMock.getDashboard.mockResolvedValue(makeDashboard());
  });

  afterEach(() => {
    globalThis.EventSource = originalEventSource;
    vi.useRealTimers();
  });

  it("shows 6s Undo toast on ok/schedule/notok with result_paths and invokes exact inverse APIs + cache invalidations", async () => {
    const queryClient = createAppQueryClient();
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
    apiMock.undoBatch.mockResolvedValue({
      status: "ok",
      restored_paths: ["photos/b1.jpg"],
    });
    apiMock.unscheduleQueue.mockResolvedValue({ status: "ok" });
    apiMock.restoreTrash.mockResolvedValue({ status: "ok", restored: 1 });

    // 1. Batch ("ok") -> api.undoBatch
    await runOptimisticGroupRemoval({
      queryClient,
      scope: "posts",
      paths: ["photos/b1.jpg"],
      request: async () => ({ status: "ok", result_paths: ["batch/b1.jpg"] }),
      successToast: { title: "Sent to batch", intent: "batch" },
      undo: {
        action: "ok",
        label: "Undo",
        successTitle: "Action undone",
        errorTitle: "Failed to undo",
      },
      errorToastTitle: "Action failed",
    });

    expect(tgToastMock.action).toHaveBeenLastCalledWith(
      "Sent to batch",
      expect.objectContaining({
        duration: 6000,
        intent: "batch",
        action: expect.objectContaining({ label: "Undo" }),
      }),
    );
    const batchUndo = tgToastMock.action.mock.calls.at(-1)?.[1]
      ?.action as TelegramToastAction;
    invalidateSpy.mockClear();
    await batchUndo.onClick();
    await batchUndo.onClick(); // double-click guard
    expect(apiMock.undoBatch).toHaveBeenCalledTimes(1);
    expect(apiMock.undoBatch).toHaveBeenCalledWith(["batch/b1.jpg"]);
    for (const key of UNDO_INVALIDATION_KEYS) {
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: [key] });
    }
    expect(tgToastMock.action).toHaveBeenLastCalledWith("Action undone", {
      description: undefined,
      source: undefined,
      intent: "restore",
    });

    // 2. Schedule ("schedule") -> Promise.all(api.unscheduleQueue)
    await runOptimisticGroupRemoval({
      queryClient,
      scope: "posts",
      paths: ["photos/s1.jpg", "photos/s2.jpg"],
      request: async () => ({
        status: "ok",
        result_paths: ["scheduled/s1.jpg", "scheduled/s2.jpg"],
      }),
      successToast: { title: "Scheduled", intent: "schedule" },
      undo: {
        action: "schedule",
        label: "Undo",
        successTitle: "Action undone",
        errorTitle: "Failed to undo",
      },
      errorToastTitle: "Action failed",
    });
    const scheduleUndo = tgToastMock.action.mock.calls.at(-1)?.[1]
      ?.action as TelegramToastAction;
    await scheduleUndo.onClick();
    expect(apiMock.unscheduleQueue).toHaveBeenCalledTimes(2);
    expect(apiMock.unscheduleQueue).toHaveBeenCalledWith("scheduled/s1.jpg");
    expect(apiMock.unscheduleQueue).toHaveBeenCalledWith("scheduled/s2.jpg");

    // 3. Reject ("notok") -> api.restoreTrash
    await runOptimisticGroupRemoval({
      queryClient,
      scope: "posts",
      paths: ["photos/t1.jpg"],
      request: async () => ({ status: "ok", result_paths: ["trash/t1.jpg"] }),
      successToast: { title: "Rejected", intent: "reject" },
      undo: {
        action: "notok",
        label: "Undo",
        successTitle: "Action undone",
        errorTitle: "Failed to undo",
      },
      errorToastTitle: "Action failed",
    });
    const rejectUndo = tgToastMock.action.mock.calls.at(-1)?.[1]
      ?.action as TelegramToastAction;
    await rejectUndo.onClick();
    expect(apiMock.restoreTrash).toHaveBeenCalledWith(["trash/t1.jpg"]);
  });

  it("renders inline CaptionEditor with attribution toggle, AI caption generation, Ctrl+Enter save, Esc cancel, and optimistic cache update", async () => {
    const queryClient = createAppQueryClient();
    const onSave = vi.fn();
    const onCancel = vi.fn();
    apiMock.generateCaption.mockResolvedValue({
      status: "ok",
      caption: "AI-crafted punchline",
    });

    render(
      <ThemeProvider>
        <QueryClientProvider client={queryClient}>
          <SessionProvider>
            <CaptionEditor
              initialCaption="Old caption"
              initialIncludeAttribution={true}
              showAttributionToggle={true}
              primaryPath="photos/sug1.jpg"
              onSave={onSave}
              onCancel={onCancel}
            />
          </SessionProvider>
        </QueryClientProvider>
      </ThemeProvider>,
    );

    const textarea = await screen.findByRole("textbox", { name: "Caption" });
    expect(textarea).toHaveFocus();
    expect(screen.getByTestId("caption-char-counter")).toHaveTextContent(
      "11/1024",
    );

    // Trigger AI caption generation
    fireEvent.click(screen.getByRole("button", { name: "AI caption" }));
    await waitFor(() => {
      expect(apiMock.generateCaption).toHaveBeenCalledWith("photos/sug1.jpg");
      expect(textarea).toHaveValue("AI-crafted punchline");
    });
    expect(tgToastMock.info).toHaveBeenCalledWith("AI caption generated");

    // Toggle submitter attribution switch off (@base-ui/react Switch dispatches PointerEvent on click)
    const originalPointerEvent = (window as unknown as Record<string, unknown>)
      .PointerEvent;
    if (typeof originalPointerEvent === "undefined") {
      (window as unknown as Record<string, unknown>).PointerEvent =
        window.MouseEvent;
    }
    try {
      const attributionSwitch = screen.getByRole("switch", {
        name: "Show submitter attribution",
      });
      expect(attributionSwitch).toHaveAttribute("aria-checked", "true");
      fireEvent.click(attributionSwitch);
      expect(attributionSwitch).toHaveAttribute("aria-checked", "false");
    } finally {
      if (typeof originalPointerEvent === "undefined") {
        delete (window as unknown as Record<string, unknown>).PointerEvent;
      } else {
        (window as unknown as Record<string, unknown>).PointerEvent =
          originalPointerEvent;
      }
    }

    // Ctrl+Enter saves caption + include_attribution
    fireEvent.keyDown(textarea, { key: "Enter", ctrlKey: true });
    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith({
        caption: "AI-crafted punchline",
        include_attribution: false,
      });
    });

    // Escape cancels editor
    fireEvent.keyDown(textarea, { key: "Escape" });
    expect(onCancel).toHaveBeenCalledTimes(1);

    // Optimistic caption update patches both MediaGroup and QueueItem caches
    const group = makeGroup("c1", "Before");
    const queueItem: QueueItem = {
      path: "photos/c1.jpg",
      name: "c1.jpg",
      url: "https://example.com/c1.jpg",
      kind: "image",
      caption: "Before",
      scheduled_at: "2026-09-01T10:00:00Z",
      scheduled_ts: 1788256800,
    };
    queryClient.setQueryData(["posts", 1], {
      items: [group],
      page: 1,
      per_page: 20,
      total_pages: 1,
      total_items: 1,
    });
    queryClient.setQueryData(["queue", 1], {
      items: [queueItem],
      page: 1,
      per_page: 20,
      total_pages: 1,
      total_items: 1,
    });
    apiMock.updateCaption.mockResolvedValue({
      status: "ok",
      caption: "After",
      include_attribution: false,
    });

    const ok = await runOptimisticCaptionUpdate({
      queryClient,
      paths: ["photos/c1.jpg"],
      caption: "After",
      includeAttribution: false,
      successToastTitle: "Caption saved",
      errorToastTitle: "Failed to save caption",
    });
    expect(ok).toBe(true);
    expect(apiMock.updateCaption).toHaveBeenCalledWith({
      paths: ["photos/c1.jpg"],
      caption: "After",
      include_attribution: false,
    });
    expect(
      (queryClient.getQueryData(["posts", 1]) as { items: MediaGroup[] }).items[0]
        .caption,
    ).toBe("After");
    expect(
      (queryClient.getQueryData(["queue", 1]) as { items: QueueItem[] }).items[0]
        .caption,
    ).toBe("After");
    expect(tgToastMock.success).toHaveBeenCalledWith("Caption saved", {
      description: "After",
      intent: "success",
    });
  });

  it("supports Shift+Click multi-select, Select all, bulk action bar, Esc clear, and full keyboard nav (j/k/b/d/e/x/Space) on PostsPage", async () => {
    const p1 = makeGroup("p1", "Post One", "@one");
    const p2 = makeGroup("p2", "Post Two", "@two");
    const p3 = makeGroup("p3", "Post Three", "@three");
    const p4 = makeGroup("p4", "Post Four", "@four");
    let serverItems = [p1, p2, p3, p4];

    apiMock.getPosts.mockImplementation(
      async (): Promise<PostsResponse> => ({
        items: serverItems,
        page: 1,
        per_page: 20,
        total_pages: 1,
        total_items: serverItems.length,
        filters: {
          q: "",
          kind: "all",
          layout: "all",
          source: "all",
          sort: "newest",
          sources: ["@one", "@two", "@three", "@four"],
        },
      }),
    );
    apiMock.bulkAction.mockImplementation(async () => {
      serverItems = [p4];
      return {
        status: "ok",
        processed: 3,
        failed: 0,
        result_groups: [["batch/p1.jpg"], ["batch/p2.jpg"], ["batch/p3.jpg"]],
      };
    });
    apiMock.postAction.mockImplementation(async () => {
      serverItems = [];
      return {
        status: "ok",
        result_paths: ["trash/p4.jpg"],
      };
    });
    apiMock.updateCaption.mockImplementation(async () => {
      serverItems = [
        {
          ...p4,
          caption: "Edited via keyboard",
          items: [{ ...p4.items[0], caption: "Edited via keyboard" }],
        },
      ];
      return {
        status: "ok",
        caption: "Edited via keyboard",
      };
    });

    renderAtRoute("/posts");
    expect(await screen.findByText("Post One")).toBeInTheDocument();

    // Header "Select all" button is hidden until "Select" is clicked
    expect(
      screen.queryByTestId("header-select-all-button"),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Select" }));
    const headerSelectAll = screen.getByTestId("header-select-all-button");
    expect(headerSelectAll).toHaveTextContent("Select all");

    // Clicking header "Select all" selects every visible post and toggles to "Deselect all"
    fireEvent.click(headerSelectAll);
    expect(screen.getByTestId("selection-count")).toHaveTextContent(
      "4 selected",
    );
    expect(headerSelectAll).toHaveTextContent("Deselect all");

    // Clicking again clears selection and hides the header "Select all" button
    fireEvent.click(headerSelectAll);
    expect(
      screen.queryByTestId("selection-action-bar"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("header-select-all-button"),
    ).not.toBeInTheDocument();

    // Shift+Click range selection: select p1 then Shift+Click p3 -> selects p1, p2, p3
    const selectButtons = screen.getAllByTestId("card-select-toggle");
    expect(selectButtons).toHaveLength(4);
    fireEvent.click(selectButtons[0]);
    fireEvent.click(selectButtons[2], { shiftKey: true });

    const bar = screen.getByTestId("selection-action-bar");
    expect(within(bar).getByTestId("selection-count")).toHaveTextContent(
      "3 selected",
    );

    // Select all -> 4 selected, then Escape clears selection
    fireEvent.click(within(bar).getByRole("button", { name: "Select all" }));
    expect(within(bar).getByTestId("selection-count")).toHaveTextContent(
      "4 selected",
    );

    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("selection-action-bar")).not.toBeInTheDocument();

    // Re-select p1..p3 and run bulk Send to batch
    fireEvent.click(selectButtons[0]);
    fireEvent.click(selectButtons[2], { shiftKey: true });
    const bulkBar = screen.getByTestId("selection-action-bar");
    fireEvent.click(
      within(bulkBar).getByRole("button", { name: "Send to batch" }),
    );

    // All 3 selected cards disappear immediately (0ms optimistic)
    expect(screen.queryByText("Post One")).not.toBeInTheDocument();
    expect(screen.queryByText("Post Two")).not.toBeInTheDocument();
    expect(screen.queryByText("Post Three")).not.toBeInTheDocument();
    expect(screen.getByText("Post Four")).toBeInTheDocument();

    await waitFor(() => {
      expect(apiMock.bulkAction).toHaveBeenCalledWith({
        action: "ok",
        origin: "posts",
        groups: [["photos/p1.jpg"], ["photos/p2.jpg"], ["photos/p3.jpg"]],
      });
    });

    // Wait for bulk invalidation settle so remaining card list is stable
    await waitFor(() => {
      expect(screen.getAllByRole("article")).toHaveLength(1);
    });

    // Keyboard nav on remaining card (Post Four):
    // j focuses Post Four
    fireEvent.keyDown(window, { key: "j" });
    const articles = screen.getAllByRole("article");
    expect(articles[0]).toHaveAttribute("data-focused", "true");

    // k stays clamped cleanly on index 0
    fireEvent.keyDown(window, { key: "k" });
    expect(screen.getAllByRole("article")[0]).toHaveAttribute(
      "data-focused",
      "true",
    );

    // x toggles selection on focused post
    fireEvent.keyDown(window, { key: "x" });
    expect(screen.getByTestId("selection-action-bar")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "x" });
    expect(screen.queryByTestId("selection-action-bar")).not.toBeInTheDocument();

    // Space opens MediaLightbox for focused post, Esc closes lightbox
    fireEvent.keyDown(window, { key: " " });
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    // e opens inline CaptionEditor on focused post
    fireEvent.keyDown(window, { key: "e" });
    const captionInput = screen.getByRole("textbox", { name: "Caption" });
    fireEvent.change(captionInput, { target: { value: "Edited via keyboard" } });
    fireEvent.keyDown(captionInput, { key: "Enter", ctrlKey: true });
    await waitFor(() => {
      expect(apiMock.updateCaption).toHaveBeenCalledWith({
        paths: ["photos/p4.jpg"],
        caption: "Edited via keyboard",
      });
    });

    // d rejects focused post to Trash optimistically
    fireEvent.keyDown(window, { key: "d" });
    expect(screen.queryByText("Edited via keyboard")).not.toBeInTheDocument();
    expect(apiMock.postAction).toHaveBeenCalledWith({
      action: "notok",
      origin: "posts",
      paths: ["photos/p4.jpg"],
    });

    // Keyboard shortcuts '?' popover button opens cheatsheet
    fireEvent.click(
      screen.getByRole("button", { name: "Keyboard shortcuts" }),
    );
    expect(await screen.findByText("Next post")).toBeInTheDocument();
  });

  it("handles live SSE snapshot updates in useLiveStream, updates dashboard badges, and displays clickable new posts pill on PostsPage", async () => {
    globalThis.EventSource = MockEventSource as unknown as typeof EventSource;

    const p1 = makeGroup("live1", "Existing post", "@live");
    const p2 = makeGroup("live2", "Arrived via SSE", "@live");
    let postsItems = [p1];

    apiMock.getPosts.mockImplementation(async () => ({
      items: postsItems,
      page: 1,
      per_page: 20,
      total_pages: 1,
      total_items: postsItems.length,
      filters: {
        q: "",
        kind: "all",
        layout: "all",
        source: "all",
        sort: "newest",
        sources: ["@live"],
      },
    }));

    const { queryClient } = renderAtRoute("/posts");
    expect(await screen.findByText("Existing post")).toBeInTheDocument();

    // AppShell mounts useLiveStream(Boolean(session)) connected to /api/stream
    await waitFor(() => {
      expect(MockEventSource.instances).toHaveLength(1);
    });
    const es = MockEventSource.instances[0];
    expect(es.url).toBe("/api/stream");

    // Initial snapshot establishes baseline (posts_count: 10), then +3 new posts arrive
    act(() => {
      es.emit("open");
      es.emit("snapshot", {
        data: JSON.stringify({
          suggestions_count: 4,
          posts_count: 10,
          batch_count: 2,
          scheduled_count: 3,
          trash_count: 1,
          latest_event_ts: 1700000001,
        }),
      });
      es.emit("snapshot", {
        data: JSON.stringify({
          suggestions_count: 6,
          posts_count: 13,
          batch_count: 5,
          scheduled_count: 3,
          trash_count: 1,
          latest_event_ts: 1700000009,
        }),
      });
    });

    // Dashboard cache updated live with new badge counts
    expect(
      queryClient.getQueryData<DashboardSummary>(["dashboard"]),
    ).toMatchObject({
      suggestions_count: 6,
      posts_count: 13,
      batch_count: 5,
    });

    // Floating Telegram "3 new posts ↓" pill appears on PostsPage
    const pill = await screen.findByTestId("new-posts-pill");
    expect(pill).toHaveTextContent("3 new posts ↓");

    // Clicking the pill refetches /posts and resets the counter
    postsItems = [p2, p1];
    fireEvent.click(pill);
    expect(screen.queryByTestId("new-posts-pill")).not.toBeInTheDocument();
    expect(await screen.findByText("Arrived via SSE")).toBeInTheDocument();
  });

  it("closes EventSource cleanly on unmount and uses exponential backoff on errors (stopping on 401)", () => {
    vi.useFakeTimers();
    globalThis.EventSource = MockEventSource as unknown as typeof EventSource;
    const queryClient = createAppQueryClient();

    function StreamProbe({ enabled }: { enabled: boolean }) {
      const state = useLiveStream(enabled, { isOnPostsPage: true });
      return <span data-testid="probe-new-posts">{state.newPostsCount}</span>;
    }

    const { rerender, unmount } = render(
      <QueryClientProvider client={queryClient}>
        <StreamProbe enabled={true} />
      </QueryClientProvider>,
    );

    expect(MockEventSource.instances).toHaveLength(1);
    const first = MockEventSource.instances[0];

    // Establish baseline (5) then bump to 8 -> newPostsCount becomes 3
    act(() => {
      first.emit("open");
      first.emit("snapshot", {
        data: JSON.stringify({
          suggestions_count: 0,
          posts_count: 5,
          batch_count: 0,
          scheduled_count: 0,
          trash_count: 0,
        }),
      });
      first.emit("snapshot", {
        data: JSON.stringify({
          suggestions_count: 0,
          posts_count: 8,
          batch_count: 0,
          scheduled_count: 0,
          trash_count: 0,
        }),
      });
    });
    expect(screen.getByTestId("probe-new-posts")).toHaveTextContent("3");

    // Transient error -> closes and schedules reconnect after 1s
    act(() => {
      first.emit("error", {});
    });
    expect(first.closed).toBe(true);
    expect(MockEventSource.instances).toHaveLength(1);

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(MockEventSource.instances).toHaveLength(2);

    // 401 unauthorized error -> closes and does NOT reconnect
    const second = MockEventSource.instances[1];
    act(() => {
      second.emit("error", { status: 401 });
    });
    expect(second.closed).toBe(true);
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(MockEventSource.instances).toHaveLength(2);

    // Disabling (logout) clears baseline & newPostsCount so re-login never computes a stale delta
    rerender(
      <QueryClientProvider client={queryClient}>
        <StreamProbe enabled={false} />
      </QueryClientProvider>,
    );
    expect(screen.getByTestId("probe-new-posts")).toHaveTextContent("0");

    rerender(
      <QueryClientProvider client={queryClient}>
        <StreamProbe enabled={true} />
      </QueryClientProvider>,
    );
    expect(MockEventSource.instances).toHaveLength(3);
    const third = MockEventSource.instances[2];
    expect(third.closed).toBe(false);

    // First snapshot after re-login has higher posts_count than previous session (20 > 8),
    // but must NOT produce a stale delta because baseline was cleared on logout.
    act(() => {
      third.emit("snapshot", {
        data: JSON.stringify({
          suggestions_count: 0,
          posts_count: 20,
          batch_count: 0,
          scheduled_count: 0,
          trash_count: 0,
        }),
      });
    });
    expect(screen.getByTestId("probe-new-posts")).toHaveTextContent("0");

    unmount();
    expect(third.closed).toBe(true);
  });

  it("preloads the next 3 upcoming image URLs in SwipeReviewPage", async () => {
    const originalImage = globalThis.Image;
    const loadedSrcs: string[] = [];

    class TrackingImage {
      decoding = "";
      set src(val: string) {
        loadedSrcs.push(val);
      }
    }
    globalThis.Image = TrackingImage as unknown as typeof Image;

    try {
      const items = [
        makeGroup("sw0", "Current card"),
        makeGroup("sw1", "Upcoming 1"),
        makeGroup("sw2", "Upcoming 2"),
        makeGroup("sw3", "Upcoming 3"),
        makeGroup("sw4", "Upcoming 4"),
      ];
      apiMock.getPosts.mockResolvedValue({
        items,
        page: 1,
        per_page: 20,
        total_pages: 1,
        total_items: items.length,
        filters: {
          q: "",
          kind: "all",
          layout: "all",
          source: "all",
          sort: "newest",
          sources: [],
        },
      });
      apiMock.getSuggestions.mockResolvedValue({
        items: [],
        page: 1,
        per_page: 20,
        total_pages: 1,
        total_items: 0,
      });

      renderAtRoute("/swipe-review");
      expect(await screen.findByText("Current card")).toBeInTheDocument();

      await waitFor(() => {
        expect(loadedSrcs).toContain("https://example.com/sw1.jpg");
        expect(loadedSrcs).toContain("https://example.com/sw2.jpg");
        expect(loadedSrcs).toContain("https://example.com/sw3.jpg");
      });
      expect(loadedSrcs).not.toContain("https://example.com/sw4.jpg");
    } finally {
      globalThis.Image = originalImage;
    }
  });

  it("supports TrashPage multi-select bulk Delete forever guarded by AlertDialog and ignores SSE snapshots during in-flight optimistic actions", async () => {
    globalThis.EventSource = MockEventSource as unknown as typeof EventSource;
    const t1 = makeGroup("tr1", "Trash item one", "@src1");
    const t2 = makeGroup("tr2", "Trash item two", "@src2");

    apiMock.getTrash.mockResolvedValue({
      items: [t1, t2],
      page: 1,
      per_page: 20,
      total_pages: 1,
      total_items: 2,
    });
    apiMock.deleteTrash.mockResolvedValue({ status: "ok", deleted: 2 });

    const { queryClient } = renderAtRoute("/trash");
    expect(await screen.findByText("Trash item one")).toBeInTheDocument();

    // Enter select mode via header Select button and select both items
    fireEvent.click(screen.getByRole("button", { name: "Select" }));
    const toggles = screen.getAllByTestId("card-select-toggle");
    fireEvent.click(toggles[0]);
    fireEvent.click(toggles[1]);

    const bar = screen.getByTestId("selection-action-bar");
    expect(within(bar).getByTestId("selection-count")).toHaveTextContent(
      "2 selected",
    );

    // Clicking bulk Delete forever opens AlertDialog; confirming deletes both optimistically
    fireEvent.click(
      within(bar).getByRole("button", { name: "Delete forever" }),
    );
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("Delete 2 items permanently?");

    // Hold an in-flight optimistic deletion to confirm SSE snapshot doesn't clobber cache mid-flight
    let resolveDelete!: (val: { status: string; deleted: number }) => void;
    apiMock.deleteTrash.mockImplementationOnce(
      () =>
        new Promise((res) => {
          resolveDelete = res;
        }),
    );

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Delete forever" }),
    );

    expect(screen.queryByText("Trash item one")).not.toBeInTheDocument();
    expect(screen.queryByText("Trash item two")).not.toBeInTheDocument();

    const es = MockEventSource.instances[0];
    if (es) {
      act(() => {
        es.emit("snapshot", {
          data: JSON.stringify({
            suggestions_count: 99,
            posts_count: 99,
            batch_count: 99,
            scheduled_count: 99,
            trash_count: 99,
          }),
        });
      });
      // Snapshot must have been skipped while inFlightCount > 0
      expect(
        queryClient.getQueryData<DashboardSummary>(["dashboard"])?.posts_count,
      ).not.toBe(99);
    }

    await act(async () => {
      resolveDelete({ status: "ok", deleted: 2 });
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(apiMock.deleteTrash).toHaveBeenCalledWith([
        "photos/tr1.jpg",
        "photos/tr2.jpg",
      ]);
      expect(tgToastMock.action).toHaveBeenCalledWith(
        "Deleted permanently",
        expect.objectContaining({ intent: "delete" }),
      );
    });
  });
});
