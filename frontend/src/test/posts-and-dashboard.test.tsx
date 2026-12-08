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
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  DashboardSummary,
  MediaGroup,
  PaginatedResponse,
  PostsResponse,
} from "@/lib/api";
import { resetOptimisticModerationStore } from "@/lib/optimistic-moderation";
import { createAppQueryClient } from "@/lib/query-client";
import { SessionProvider } from "@/providers/SessionProvider";
import { ThemeProvider } from "@/providers/ThemeProvider";
import { createAppRouter } from "@/router";

const apiMock = vi.hoisted(() => ({
  getSession: vi.fn(),
  getDashboard: vi.fn(),
  getPosts: vi.fn(),
  getSuggestions: vi.fn(),
  postAction: vi.fn(),
  purgeStalePosts: vi.fn(),
  uploadMedia: vi.fn(),
  getQueuePause: vi.fn(),
  setQueuePause: vi.fn(),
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
      postAction: apiMock.postAction,
      purgeStalePosts: apiMock.purgeStalePosts,
      uploadMedia: apiMock.uploadMedia,
      getQueuePause: apiMock.getQueuePause,
      setQueuePause: apiMock.setQueuePause,
    },
  };
});

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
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

describe("DashboardPage, PostsPage, and SuggestionsPage", () => {
  beforeEach(() => {
    resetOptimisticModerationStore();
    apiMock.getSession.mockReset();
    apiMock.getDashboard.mockReset();
    apiMock.getPosts.mockReset();
    apiMock.getSuggestions.mockReset();
    apiMock.postAction.mockReset();
    apiMock.purgeStalePosts.mockReset();
    apiMock.uploadMedia.mockReset();
    apiMock.getQueuePause.mockReset();
    apiMock.setQueuePause.mockReset();
    apiMock.getQueuePause.mockResolvedValue({
      paused: false,
      paused_until: null,
      indefinite: false,
    });
    tgToastMock.action.mockReset();
    tgToastMock.success.mockReset();
    tgToastMock.info.mockReset();
    tgToastMock.error.mockReset();

    apiMock.getSession.mockResolvedValue({
      user_id: 7,
      username: "chief_mod",
      language: "en",
      languages: { en: "English", ru: "Russian" },
      default_language: "en",
      bot_username: "meme_bot",
    });

    const defaultDashboard: DashboardSummary = {
      suggestions_count: 12,
      posts_count: 34,
      batch_count: 5,
      scheduled_count: 8,
      trash_count: 3,
      next_scheduled_at: "2026-04-12T14:30:00Z",
      daily: {
        media_received: 52,
        photos_processed: 40,
        videos_processed: 12,
        photos_approved: 18,
        videos_approved: 6,
        photos_rejected: 7,
        videos_rejected: 2,
        publish_events: 15,
        channel_deliveries: 30,
        processing_errors: 1,
        storage_errors: 0,
        telegram_errors: 0,
      },
      recent_events: [
        {
          timestamp: "2026-04-12T12:00:00Z",
          action: "schedule_post",
          origin: "posts",
          actor: "@chief_mod",
          items: [
            {
              path: "photos/meme1.jpg",
              name: "meme1.jpg",
              media_type: "photo",
              submitter: {
                is_admin: false,
                is_suggestion: false,
                source: "@dank_source",
              },
            },
          ],
          extra: {
            scheduled_at: "2026-04-12T14:30:00Z",
            batch_size: 42,
            label: "2026",
            note: "queued",
          },
        },
      ],
    };

    apiMock.getDashboard.mockResolvedValue(defaultDashboard);
  });

  it("renders Dashboard KPI links, 24h activity, and safely formatted recent events", async () => {
    renderAtRoute("/");

    const kpiRegion = await screen.findByRole("region", {
      name: "Operational KPIs",
    });

    const suggestionsLink = within(kpiRegion).getByRole("link", {
      name: /Pending suggestions/i,
    });
    expect(suggestionsLink).toHaveAttribute("href", expect.stringContaining("/suggestions"));
    expect(within(suggestionsLink).getByText("12")).toBeInTheDocument();

    const postsLink = within(kpiRegion).getByRole("link", {
      name: /Pending posts/i,
    });
    expect(postsLink).toHaveAttribute("href", expect.stringContaining("/posts"));
    expect(within(postsLink).getByText("34")).toBeInTheDocument();

    const batchLink = within(kpiRegion).getByRole("link", {
      name: /Items in batch/i,
    });
    expect(batchLink).toHaveAttribute("href", expect.stringContaining("/batch"));
    expect(within(batchLink).getByText("5")).toBeInTheDocument();

    const queueLink = within(kpiRegion).getByRole("link", {
      name: /Scheduled posts/i,
    });
    expect(queueLink).toHaveAttribute("href", expect.stringContaining("/queue"));
    expect(within(queueLink).getByText("8")).toBeInTheDocument();

    const trashLink = within(kpiRegion).getByRole("link", {
      name: /Trash items/i,
    });
    expect(trashLink).toHaveAttribute("href", expect.stringContaining("/trash"));
    expect(within(trashLink).getByText("3")).toBeInTheDocument();

    // Recent events: action humanized, source shown, clean Web A chat-list rows + outgoing schedule bubble
    expect(screen.getByText("Schedule Post")).toBeInTheDocument();
    expect(screen.getByText("Source: @dank_source")).toBeInTheDocument();
    expect(screen.getByText("42")).toBeInTheDocument();
    expect(screen.getByText("2026")).toBeInTheDocument();
    expect(screen.getByText("queued")).toBeInTheDocument();
    expect(document.querySelector(".tg-bubble-out")).not.toBeNull();
    expect(document.querySelector(".tg-date-pill")).not.toBeNull();
    expect(
      screen.getAllByTestId("dashboard-recent-event-row").length,
    ).toBeGreaterThan(0);
  });

  it("syncs PostsPage URL filters, toggles density, removes cards optimistically without blocking next card, and restores on failure", async () => {
    const post1 = makeGroup("p1", "Filtered video meme", "@alpha");
    const post2 = makeGroup("p2", "Second rapid meme", "@beta");
    let serverItems = [post1, post2];

    const makeResponse = (overrides?: Partial<PostsResponse>): PostsResponse => ({
      items: serverItems,
      page: 1,
      per_page: 20,
      total_pages: 1,
      total_items: serverItems.length,
      filters: {
        q: "",
        kind: "video",
        layout: "group",
        source: "@alpha",
        sort: "oldest",
        sources: ["@alpha", "@beta"],
      },
      ...overrides,
    });

    apiMock.getPosts.mockImplementation(async () => makeResponse());

    const d1 = createDeferred<{ status: string }>();
    const d2 = createDeferred<{ status: string }>();
    apiMock.postAction
      .mockImplementationOnce(() => d1.promise)
      .mockImplementationOnce(() => d2.promise);

    const { router, queryClient } = renderAtRoute(
      "/posts?page=1&kind=video&layout=group&source=%40alpha&sort=oldest",
    );

    expect(await screen.findByText("Filtered video meme")).toBeInTheDocument();
    expect(screen.getByText("Second rapid meme")).toBeInTheDocument();
    expect(apiMock.getPosts).toHaveBeenCalledWith(1, {
      q: "",
      kind: "video",
      layout: "group",
      source: "@alpha",
      sort: "oldest",
    });

    // Defaults to single-column Telegram chat stream, toggles cleanly to compact grid
    expect(screen.getByTestId("posts-grid")).toHaveAttribute(
      "data-view",
      "chat",
    );
    const gridToggle = screen.getByRole("button", { name: "Grid" });
    const chatToggle = screen.getByRole("button", { name: "Chat" });
    expect(chatToggle).toHaveAttribute("aria-label", "Chat");
    expect(gridToggle).toHaveAttribute("aria-label", "Grid");
    fireEvent.click(gridToggle);
    expect(screen.getByTestId("posts-grid")).toHaveAttribute(
      "data-view",
      "grid",
    );
    fireEvent.click(chatToggle);
    expect(screen.getByTestId("posts-grid")).toHaveAttribute(
      "data-view",
      "chat",
    );

    // Click Send to batch on post1 -> card disappears IMMEDIATELY BEFORE postAction resolves!
    const grid = screen.getByTestId("posts-grid");
    const batchButtons = within(grid).getAllByRole("button", {
      name: "Send to batch",
    });
    expect(batchButtons[0]).toHaveClass("tg-inline-btn");
    fireEvent.click(batchButtons[0]);

    expect(screen.queryByText("Filtered video meme")).not.toBeInTheDocument();
    expect(screen.getByText("Second rapid meme")).toBeInTheDocument();
    expect(tgToastMock.action).not.toHaveBeenCalled();

    // Dashboard sidebar counts update optimistically right away
    expect(
      queryClient.getQueryData<DashboardSummary>(["dashboard"]),
    ).toMatchObject({
      posts_count: 33,
      batch_count: 6,
    });

    // Immediately click Reject on post2 while post1 is STILL pending!
    const remainingRejectBtn = within(grid).getByRole("button", {
      name: "Reject",
    });
    expect(remainingRejectBtn).not.toBeDisabled();
    fireEvent.click(remainingRejectBtn);

    expect(screen.queryByText("Second rapid meme")).not.toBeInTheDocument();
    expect(apiMock.postAction).toHaveBeenNthCalledWith(1, {
      action: "ok",
      origin: "posts",
      paths: ["photos/p1.jpg"],
    });
    expect(apiMock.postAction).toHaveBeenNthCalledWith(2, {
      action: "notok",
      origin: "posts",
      paths: ["photos/p2.jpg"],
    });

    // Resolve post1 -> richColors toast fires ONLY on backend confirmation
    serverItems = [post2];
    await act(async () => {
      d1.resolve({ status: "ok" });
      await d1.promise;
    });

    await waitFor(() => {
      expect(tgToastMock.action).toHaveBeenCalledWith("Sent to batch", {
        description: "Filtered video meme",
        source: "@alpha",
        intent: "batch",
      });
    });

    // Reject post2 -> post2 automatically restores to grid and fires tgToast.error!
    await act(async () => {
      d2.reject(new Error("Storage unavailable"));
    });

    await waitFor(() => {
      expect(tgToastMock.error).toHaveBeenCalledWith("Action failed", {
        description: "Storage unavailable",
      });
    });
    expect(await screen.findByText("Second rapid meme")).toBeInTheDocument();
    expect(screen.queryByText("Filtered video meme")).not.toBeInTheDocument();

    // Clear filters updates URL search params back to defaults
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));

    await waitFor(() => {
      expect(router.state.location.search).toMatchObject({
        page: 1,
        q: "",
        kind: "all",
        layout: "all",
        source: "all",
        sort: "newest",
      });
    });

    // Typing into search input updates URL q after debounce
    const searchInput = screen.getByRole("searchbox", { name: "Search" });
    fireEvent.change(searchInput, { target: { value: "cat" } });

    await waitFor(
      () => {
        expect(router.state.location.search).toMatchObject({
          q: "cat",
          page: 1,
        });
      },
      { timeout: 1500 },
    );
  });

  it("syncs SuggestionsPage URL sort & clamped page and performs instant optimistic removal with rollback", async () => {
    const sugGroup = makeGroup("s1", "Fresh user suggestion", "@submitter");
    let serverSuggestions = [sugGroup];

    apiMock.getSuggestions.mockImplementation(
      async (): Promise<PaginatedResponse<MediaGroup>> => ({
        items: serverSuggestions,
        page: 1,
        per_page: 20,
        total_pages: 1,
        total_items: serverSuggestions.length,
      }),
    );

    const dReject = createDeferred<{ status: string }>();
    const dApprove = createDeferred<{ status: string }>();
    apiMock.postAction
      .mockImplementationOnce(() => dReject.promise)
      .mockImplementationOnce(() => dApprove.promise);

    const { router } = renderAtRoute("/suggestions?page=3&sort=newest");

    expect(await screen.findByText("Fresh user suggestion")).toBeInTheDocument();

    // Server returned clamped page=1 -> URL search param syncs to page=1
    await waitFor(() => {
      expect(router.state.location.search).toMatchObject({
        page: 1,
        sort: "newest",
      });
    });

    // Switch sort to oldest -> updates URL & refetches
    fireEvent.click(screen.getByRole("tab", { name: "Oldest first" }));
    await waitFor(() => {
      expect(router.state.location.search).toMatchObject({
        page: 1,
        sort: "oldest",
      });
      expect(apiMock.getSuggestions).toHaveBeenCalledWith(1, "oldest");
    });

    // Click Reject -> card disappears immediately before request settles
    fireEvent.click(screen.getByRole("button", { name: "Reject" }));
    expect(screen.queryByText("Fresh user suggestion")).not.toBeInTheDocument();
    expect(tgToastMock.action).not.toHaveBeenCalled();

    expect(apiMock.postAction).toHaveBeenCalledWith({
      action: "notok",
      origin: "suggestions",
      paths: ["photos/s1.jpg"],
    });

    // Backend failure restores suggestion card and fires tgToast.error
    await act(async () => {
      dReject.reject(new Error("Network dropped"));
    });

    await waitFor(() => {
      expect(tgToastMock.error).toHaveBeenCalledWith("Action failed", {
        description: "Network dropped",
      });
    });
    expect(await screen.findByText("Fresh user suggestion")).toBeInTheDocument();

    // Retry with Send to batch -> disappears immediately, then confirms via tgToast.action
    fireEvent.click(screen.getByRole("button", { name: "Send to batch" }));
    expect(screen.queryByText("Fresh user suggestion")).not.toBeInTheDocument();

    serverSuggestions = [];
    await act(async () => {
      dApprove.resolve({ status: "ok" });
      await dApprove.promise;
    });

      await waitFor(() => {
      expect(tgToastMock.action).toHaveBeenCalledWith("Sent to batch", {
        description: "Fresh user suggestion",
        source: "@submitter",
        intent: "batch",
      });
    });
  });

  it("supports PostsPage age filter, Purge stale confirmation dialog, and UploadMediaDialog", async () => {
    const post1 = makeGroup("p1", "Recent post", "@alpha");
    apiMock.getPosts.mockResolvedValue({
      items: [post1],
      page: 1,
      per_page: 20,
      total_pages: 1,
      total_items: 1,
      filters: {
        q: "",
        kind: "all",
        layout: "all",
        source: "all",
        sort: "newest",
        sources: ["@alpha"],
      },
    });
    apiMock.purgeStalePosts.mockResolvedValue({
      status: "ok",
      trashed_count: 4,
      older_than_days: 14,
    });
    apiMock.uploadMedia.mockResolvedValue({
      status: "ok",
      path: "photos/uploaded.jpg",
      kind: "image",
      destination: "batch",
    });

    const { router } = renderAtRoute("/posts");
    expect(await screen.findByText("Recent post")).toBeInTheDocument();

    // Age filter pill group updates URL and calls getPosts with age
    fireEvent.click(screen.getByRole("button", { name: "7d" }));
    await waitFor(() => {
      expect(router.state.location.search).toMatchObject({ age: "7d", page: 1 });
      expect(apiMock.getPosts).toHaveBeenCalledWith(
        1,
        expect.objectContaining({ age: "7d" }),
      );
    });

    // Purge stale dialog: select 14d preset and confirm
    fireEvent.click(screen.getByRole("button", { name: "Purge stale" }));
    const purgeDialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(purgeDialog).getByRole("button", { name: "14d" }));
    fireEvent.click(
      within(purgeDialog).getByRole("button", { name: "Move to trash" }),
    );

    await waitFor(() => {
      expect(apiMock.purgeStalePosts).toHaveBeenCalledWith(14);
      expect(tgToastMock.action).toHaveBeenCalledWith(
        "Moved 4 stale posts to trash",
        { intent: "reject" },
      );
    });

    // Open UploadMediaDialog, pick image, choose Batch destination, submit
    fireEvent.click(screen.getByRole("button", { name: "Upload" }));
    const uploadDialog = await screen.findByRole("dialog");
    const fileInput = within(uploadDialog).getByTestId(
      "upload-media-file-input",
    ) as HTMLInputElement;
    const imgFile = new File(["img"], "fresh.png", { type: "image/png" });
    fireEvent.change(fileInput, { target: { files: [imgFile] } });

    fireEvent.click(within(uploadDialog).getByRole("button", { name: "Batch" }));
    fireEvent.click(
      within(uploadDialog).getByRole("button", { name: "Upload media" }),
    );

    await waitFor(() => {
      expect(apiMock.uploadMedia).toHaveBeenCalledTimes(1);
    });
    const uploadedForm = apiMock.uploadMedia.mock.calls[0][0] as FormData;
    expect(uploadedForm.get("destination")).toBe("batch");
    expect(uploadedForm.get("apply_watermark")).toBe("true");
    expect(tgToastMock.success).toHaveBeenCalledWith("Media uploaded");
  });

  it("shows DashboardPage auto-posting paused banner and allows quick Resume + Upload", async () => {
    apiMock.getQueuePause.mockResolvedValue({
      paused: true,
      paused_until: null,
      indefinite: true,
    });
    apiMock.setQueuePause.mockResolvedValue({
      status: "ok",
      paused: false,
      paused_until: null,
      indefinite: false,
    });

    renderAtRoute("/");

    const banner = await screen.findByTestId("dashboard-pause-banner");
    expect(within(banner).getByText("Paused indefinitely")).toBeInTheDocument();

    fireEvent.click(within(banner).getByRole("button", { name: "Resume" }));
    await waitFor(() => {
      expect(apiMock.setQueuePause).toHaveBeenCalledWith({ paused: false });
      expect(tgToastMock.success).toHaveBeenCalledWith("Auto-posting resumed");
    });

    // Quick upload button on Dashboard
    fireEvent.click(screen.getByRole("button", { name: "Upload" }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
  });
});
