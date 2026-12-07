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
import { SwipeDeck } from "@/components/media/SwipeDeck";
import type { MediaGroup, PaginatedResponse, PostsResponse } from "@/lib/api";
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

function makeGroup(
  id: string,
  caption: string,
  source = "@memes_channel",
  itemCount = 1,
): MediaGroup {
  return {
    group_id: id,
    caption,
    source,
    count: itemCount,
    is_group: itemCount > 1,
    items: Array.from({ length: itemCount }, (_, idx) => ({
      path: `photos/${id}-${idx + 1}.jpg`,
      name: `${id}-${idx + 1}.jpg`,
      url: `https://example.com/${id}-${idx + 1}.jpg`,
      kind: "image" as const,
      caption: idx === 0 ? caption : undefined,
      source,
    })),
  };
}

function makePostsResponse(
  items: MediaGroup[],
  overrides?: Partial<PostsResponse>,
): PostsResponse {
  return {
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
      sources: ["@memes_channel"],
    },
    ...overrides,
  };
}

function makeSuggestionsResponse(
  items: MediaGroup[],
  overrides?: Partial<PaginatedResponse<MediaGroup>>,
): PaginatedResponse<MediaGroup> {
  return {
    items,
    page: 1,
    per_page: 20,
    total_pages: 1,
    total_items: items.length,
    ...overrides,
  };
}

function renderSwipeReviewApp() {
  const queryClient = createAppQueryClient();
  const router = createAppRouter(
    createMemoryHistory({ initialEntries: ["/swipe-review"] }),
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

describe("SwipeReviewPage & SwipeDeck", () => {
  beforeEach(() => {
    resetOptimisticModerationStore();
    apiMock.getSession.mockReset();
    apiMock.getDashboard.mockReset();
    apiMock.getPosts.mockReset();
    apiMock.getSuggestions.mockReset();
    apiMock.postAction.mockReset();
    tgToastMock.action.mockReset();
    tgToastMock.error.mockReset();
    tgToastMock.info.mockReset();
    tgToastMock.success.mockReset();

    apiMock.getSession.mockResolvedValue({
      user_id: 1,
      username: "mod_admin",
      language: "en",
      languages: { en: "English", ru: "Russian" },
      default_language: "en",
      bot_username: "meme_bot",
    });

    apiMock.getDashboard.mockResolvedValue({
      suggestions_count: 1,
      batch_count: 2,
      posts_count: 2,
      trash_count: 0,
      scheduled_count: 1,
      daily: {},
      recent_events: [],
    });
  });

  it("advances immediately on swipe/click BEFORE backend resolves, supports rapid multi-swiping, and toasts only after settle", async () => {
    const c1 = makeGroup("fast-1", "Card One Meme", "@source_one");
    const c2 = makeGroup("fast-2", "Card Two Meme", "@source_two");
    const c3 = makeGroup("fast-3", "Card Three Meme", "@source_three");
    let serverPosts = [c1, c2, c3];

    apiMock.getPosts.mockImplementation(async () =>
      makePostsResponse(serverPosts),
    );
    apiMock.getSuggestions.mockResolvedValue(makeSuggestionsResponse([]));

    const d1 = createDeferred<{ status: string }>();
    const d2 = createDeferred<{ status: string }>();
    apiMock.postAction
      .mockImplementationOnce(() => d1.promise)
      .mockImplementationOnce(() => d2.promise);

    renderSwipeReviewApp();

    expect(await screen.findByText("Card One Meme")).toBeInTheDocument();
    expect(screen.getByText("Forwarded from @source_one")).toBeInTheDocument();
    expect(screen.getByTestId("swipe-active-card")).toHaveClass("tg-bubble");
    expect(screen.queryByTestId("swipe-sync-pill")).not.toBeInTheDocument();

    const dock = screen.getByTestId("swipe-action-dock");
    const batchBtn = within(dock).getByRole("button", { name: "Send to batch" });
    const rejectBtn = within(dock).getByRole("button", { name: "Reject" });
    expect(batchBtn).toHaveClass("tg-inline-btn");
    expect(rejectBtn).toHaveClass("tg-inline-btn");

    // Swipe Card 1 -> Card 2 MUST appear immediately BEFORE postAction resolves!
    fireEvent.click(batchBtn);

    expect(screen.getByText("Card Two Meme")).toBeInTheDocument();
    expect(screen.queryByText("Card One Meme")).not.toBeInTheDocument();
    expect(screen.getByTestId("swipe-active-card")).toHaveAttribute(
      "data-busy",
      "false",
    );
    expect(batchBtn).not.toBeDisabled();
    expect(rejectBtn).not.toBeDisabled();
    expect(screen.getByTestId("swipe-sync-pill")).toHaveTextContent("Syncing 1…");
    expect(tgToastMock.action).not.toHaveBeenCalled();

    // Immediately swipe Card 2 while Card 1 is STILL pending -> Card 3 appears immediately!
    fireEvent.click(rejectBtn);

    expect(screen.getByText("Card Three Meme")).toBeInTheDocument();
    expect(screen.queryByText("Card Two Meme")).not.toBeInTheDocument();
    expect(screen.getByTestId("swipe-sync-pill")).toHaveTextContent("Syncing 2…");
    expect(tgToastMock.action).not.toHaveBeenCalled();

    expect(apiMock.postAction).toHaveBeenNthCalledWith(1, {
      action: "ok",
      origin: "posts",
      paths: ["photos/fast-1-1.jpg"],
    });
    expect(apiMock.postAction).toHaveBeenNthCalledWith(2, {
      action: "notok",
      origin: "posts",
      paths: ["photos/fast-2-1.jpg"],
    });

    const getPostsCallsBeforeSettle = apiMock.getPosts.mock.calls.length;

    // Resolve Card 1 while Card 2 is still in flight -> toast fires for Card 1,
    // Card 2 stays hidden, and no premature refetch fires while Card 2 is pending
    serverPosts = [c2, c3];
    await act(async () => {
      d1.resolve({ status: "ok" });
      await d1.promise;
    });

    await waitFor(() => {
      expect(tgToastMock.action).toHaveBeenCalledWith("Sent to batch", {
        description: "Card One Meme",
        source: "@source_one",
        intent: "batch",
      });
    });
    expect(screen.getByTestId("swipe-sync-pill")).toHaveTextContent("Syncing 1…");
    expect(screen.getByText("Card Three Meme")).toBeInTheDocument();
    expect(screen.queryByText("Card Two Meme")).not.toBeInTheDocument();
    expect(apiMock.getPosts.mock.calls.length).toBe(getPostsCallsBeforeSettle);

    // Resolve Card 2 -> toast fires, sync pill disappears, background refetch runs
    serverPosts = [c3];
    await act(async () => {
      d2.resolve({ status: "ok" });
      await d2.promise;
    });

    await waitFor(() => {
      expect(tgToastMock.action).toHaveBeenCalledWith("Rejected", {
        description: "Card Two Meme",
        source: "@source_two",
        intent: "reject",
      });
      expect(screen.queryByTestId("swipe-sync-pill")).not.toBeInTheDocument();
    });
    await waitFor(() => {
      expect(apiMock.getPosts.mock.calls.length).toBeGreaterThan(
        getPostsCallsBeforeSettle,
      );
    });
    expect(screen.getByText("Card Three Meme")).toBeInTheDocument();
  });

  it("restores only the failed card without resurrecting concurrent in-flight swipes", async () => {
    const first = makeGroup("err-1", "Failing card one", "@fail_src");
    const second = makeGroup("err-2", "Pending card two", "@ok_src");
    const third = makeGroup("err-3", "Third card waiting", "@ok_src");
    let serverPosts = [first, second, third];

    apiMock.getPosts.mockImplementation(async () =>
      makePostsResponse(serverPosts),
    );
    apiMock.getSuggestions.mockResolvedValue(makeSuggestionsResponse([]));

    const d1 = createDeferred<{ status: string }>();
    const d2 = createDeferred<{ status: string }>();
    apiMock.postAction
      .mockImplementationOnce(() => d1.promise)
      .mockImplementationOnce(() => d2.promise);

    renderSwipeReviewApp();
    expect(await screen.findByText("Failing card one")).toBeInTheDocument();

    const dock = screen.getByTestId("swipe-action-dock");
    fireEvent.click(within(dock).getByRole("button", { name: "Reject" }));
    expect(screen.getByText("Pending card two")).toBeInTheDocument();

    fireEvent.click(within(dock).getByRole("button", { name: "Send to batch" }));
    expect(screen.getByText("Third card waiting")).toBeInTheDocument();

    // Card 1 fails while Card 2 is still pending
    await act(async () => {
      d1.reject(new Error("Valkey write failed"));
    });

    await waitFor(() => {
      expect(tgToastMock.error).toHaveBeenCalledWith("Action failed", {
        description: "Valkey write failed",
      });
    });

    // Card 1 is restored to the top of the deck, while Card 2 stays hidden (never resurrected!)
    expect(await screen.findByText("Failing card one")).toBeInTheDocument();
    expect(screen.queryByText("Pending card two")).not.toBeInTheDocument();
    expect(screen.getByTestId("swipe-sync-pill")).toHaveTextContent("Syncing 1…");

    // Card 2 resolves cleanly
    serverPosts = [first, third];
    await act(async () => {
      d2.resolve({ status: "ok" });
      await d2.promise;
    });

    await waitFor(() => {
      expect(tgToastMock.action).toHaveBeenCalledWith("Sent to batch", {
        description: "Pending card two",
        source: "@ok_src",
        intent: "batch",
      });
      expect(screen.queryByTestId("swipe-sync-pill")).not.toBeInTheDocument();
    });
    expect(screen.getByText("Failing card one")).toBeInTheDocument();
  });

  it("recovers cleanly when a moderation mutation fails so the deck never bricks", async () => {
    const first = makeGroup("post-1", "First meme caption");
    const second = makeGroup("post-2", "Second meme caption");
    let currentPosts = [first, second];

    apiMock.getPosts.mockImplementation(async () =>
      makePostsResponse(currentPosts),
    );
    apiMock.getSuggestions.mockResolvedValue(makeSuggestionsResponse([]));

    apiMock.postAction
      .mockRejectedValueOnce(new Error("Valkey write failed"))
      .mockImplementationOnce(async () => {
        currentPosts = [second];
        return { status: "ok" };
      });

    renderSwipeReviewApp();

    expect(await screen.findByText("First meme caption")).toBeInTheDocument();

    const dock = screen.getByTestId("swipe-action-dock");
    const rejectBtn = within(dock).getByRole("button", { name: "Reject" });
    const batchBtn = within(dock).getByRole("button", { name: "Send to batch" });

    fireEvent.click(rejectBtn);

    await waitFor(() => {
      expect(tgToastMock.error).toHaveBeenCalledWith("Action failed", {
        description: "Valkey write failed",
      });
    });

    // Deck must unbrick: buttons enabled, not busy, failed card restored & actionable
    await waitFor(() => {
      expect(screen.getByTestId("swipe-active-card")).toHaveAttribute(
        "data-busy",
        "false",
      );
      expect(rejectBtn).not.toBeDisabled();
      expect(batchBtn).not.toBeDisabled();
      expect(screen.getByText("First meme caption")).toBeInTheDocument();
    });

    // Retry with Send to batch -> succeeds and advances deck to card #2
    fireEvent.click(batchBtn);

    await waitFor(() => {
      expect(apiMock.postAction).toHaveBeenLastCalledWith({
        action: "ok",
        origin: "posts",
        paths: ["photos/post-1-1.jpg"],
      });
    });

    expect(await screen.findByText("Second meme caption")).toBeInTheDocument();
  });

  it("unbricks when mutation resolves without server removing the top card", async () => {
    const stuckGroup = makeGroup("stuck-1", "Still on top");
    apiMock.getPosts.mockResolvedValue(makePostsResponse([stuckGroup]));
    apiMock.getSuggestions.mockResolvedValue(makeSuggestionsResponse([]));
    apiMock.postAction.mockResolvedValue({ status: "ok" });

    renderSwipeReviewApp();

    expect(await screen.findByText("Still on top")).toBeInTheDocument();
    const dock = screen.getByTestId("swipe-action-dock");
    const pushBtn = within(dock).getByRole("button", { name: "Push now" });

    fireEvent.click(pushBtn);

    await waitFor(() => {
      expect(apiMock.postAction).toHaveBeenCalledTimes(1);
      expect(tgToastMock.action).toHaveBeenCalledWith("Published", {
        description: "Still on top",
        source: "@memes_channel",
        intent: "publish",
      });
    });

    // After refetch returns the same item, deck remains completely interactive
    expect(await screen.findByText("Still on top")).toBeInTheDocument();
    expect(screen.getByTestId("swipe-active-card")).toHaveAttribute(
      "data-busy",
      "false",
    );
    expect(
      within(screen.getByTestId("swipe-action-dock")).getByRole("button", {
        name: "Push now",
      }),
    ).not.toBeDisabled();
  });

  it("prefetches page 2 seamlessly when remaining cards drop to <= 5 so rapid swiping never stalls", async () => {
    const page1Items = Array.from({ length: 6 }, (_, i) =>
      makeGroup(`p1-${i + 1}`, `Page 1 Card ${i + 1}`),
    );
    const page2Items = [makeGroup("p2-1", "Page 2 Seamless Card")];

    apiMock.getPosts.mockImplementation(async (page: number) => {
      if (page === 2) {
        return makePostsResponse(page2Items, {
          page: 2,
          per_page: 6,
          total_pages: 2,
          total_items: 7,
        });
      }
      return makePostsResponse(page1Items, {
        page: 1,
        per_page: 6,
        total_pages: 2,
        total_items: 7,
      });
    });
    apiMock.getSuggestions.mockResolvedValue(makeSuggestionsResponse([]));
    // Keep all postAction requests pending to prove page 2 buffers ahead with zero wait
    apiMock.postAction.mockImplementation(
      () => new Promise<{ status: string }>(() => {}),
    );

    renderSwipeReviewApp();
    expect(await screen.findByText("Page 1 Card 1")).toBeInTheDocument();
    expect(apiMock.getPosts).toHaveBeenCalledTimes(1);

    // Swipe card 1 -> remaining drops to 5 -> page 2 prefetch fires immediately
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(screen.getByText("Page 1 Card 2")).toBeInTheDocument();

    await waitFor(() => {
      expect(apiMock.getPosts).toHaveBeenCalledWith(2);
    });

    // Swipe through remaining 5 cards on page 1 nonstop -> Page 2 Seamless Card appears instantly!
    for (let i = 0; i < 5; i += 1) {
      fireEvent.keyDown(window, { key: "ArrowRight" });
    }

    expect(await screen.findByText("Page 2 Seamless Card")).toBeInTheDocument();

    // Swipe the final Page 2 card while all 7 postAction requests are still pending:
    // count MUST reach 0, empty state renders cleanly, and getPosts(1) MUST NOT spam-loop!
    fireEvent.keyDown(window, { key: "ArrowRight" });

    expect(await screen.findByText("No posts pending.")).toBeInTheDocument();
    const postsTab = within(screen.getByRole("tablist")).getByRole("tab", {
      name: /Posts/i,
    });
    expect(within(postsTab).getByText("0")).toBeInTheDocument();
    expect(screen.getByTestId("swipe-sync-pill")).toHaveTextContent("Syncing 7…");

    // Wait a tick to ensure no background refetch loop fires while actions are pending
    await act(async () => {
      await new Promise((resolve) => window.setTimeout(resolve, 40));
    });
    expect(apiMock.getPosts).toHaveBeenCalledTimes(2);
    expect(
      apiMock.getPosts.mock.calls.filter((call) => call[0] === 1),
    ).toHaveLength(1);
  });

  it("supports instant keyboard shortcuts and ignores them inside inputs and open dialogs", async () => {
    const groups = [
      makeGroup("k1", "Keyboard card 1"),
      makeGroup("k2", "Keyboard card 2"),
      makeGroup("k3", "Keyboard card 3"),
      makeGroup("k4", "Keyboard card 4"),
    ];
    let remaining = [...groups];

    apiMock.getPosts.mockImplementation(async () =>
      makePostsResponse(remaining),
    );
    apiMock.getSuggestions.mockResolvedValue(makeSuggestionsResponse([]));
    apiMock.postAction.mockImplementation(async () => {
      remaining = remaining.slice(1);
      return { status: "ok" };
    });

    renderSwipeReviewApp();
    expect(await screen.findByText("Keyboard card 1")).toBeInTheDocument();

    // Space opens fullscreen MediaLightbox; arrows while dialog is open must NOT fire moderation actions
    fireEvent.keyDown(window, { key: " " });
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    expect(apiMock.postAction).not.toHaveBeenCalled();

    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    // Keyboard shortcuts when focus is inside an input must be ignored
    const tempInput = document.createElement("input");
    document.body.appendChild(tempInput);
    tempInput.focus();
    fireEvent.keyDown(tempInput, { key: "ArrowRight" });
    expect(apiMock.postAction).not.toHaveBeenCalled();
    tempInput.remove();

    // Key-hold repeat events must be ignored so holding an arrow never wipes cards
    fireEvent.keyDown(window, { key: "ArrowRight", repeat: true });
    expect(apiMock.postAction).not.toHaveBeenCalled();
    expect(screen.getByText("Keyboard card 1")).toBeInTheDocument();

    // ArrowRight -> Batch ("ok")
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(screen.getByText("Keyboard card 2")).toBeInTheDocument();
    expect(apiMock.postAction).toHaveBeenCalledWith({
      action: "ok",
      origin: "posts",
      paths: ["photos/k1-1.jpg"],
    });

    // ArrowLeft -> Reject ("notok")
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    expect(screen.getByText("Keyboard card 3")).toBeInTheDocument();
    expect(apiMock.postAction).toHaveBeenCalledWith({
      action: "notok",
      origin: "posts",
      paths: ["photos/k2-1.jpg"],
    });

    // ArrowUp -> Push ("push")
    fireEvent.keyDown(window, { key: "ArrowUp" });
    expect(screen.getByText("Keyboard card 4")).toBeInTheDocument();
    expect(apiMock.postAction).toHaveBeenCalledWith({
      action: "push",
      origin: "posts",
      paths: ["photos/k3-1.jpg"],
    });

    // ArrowDown -> Schedule ("schedule")
    fireEvent.keyDown(window, { key: "ArrowDown" });
    expect(apiMock.postAction).toHaveBeenCalledWith({
      action: "schedule",
      origin: "posts",
      paths: ["photos/k4-1.jpg"],
    });

    await waitFor(() => {
      expect(tgToastMock.action).toHaveBeenCalledTimes(4);
      expect(screen.queryByTestId("swipe-sync-pill")).not.toBeInTheDocument();
    });
  });

  it("renders all album items (>4) in scrollable filmstrip and supports source tab switching", async () => {
    const albumPost = makeGroup("album-6", "Six-item meme album", "@album_src", 6);
    const suggestionItem = makeGroup("sug-1", "Community suggestion meme", "@user_sub", 1);

    apiMock.getPosts.mockResolvedValue(makePostsResponse([albumPost]));
    apiMock.getSuggestions.mockResolvedValue(
      makeSuggestionsResponse([suggestionItem]),
    );
    apiMock.postAction.mockResolvedValue({ status: "ok" });

    renderSwipeReviewApp();

    expect(await screen.findByText("Six-item meme album")).toBeInTheDocument();
    expect(screen.getByText("1 / 6")).toBeInTheDocument();

    const filmstrip = screen.getByTestId("swipe-album-filmstrip");
    const thumbs = within(filmstrip).getAllByRole("button");
    expect(thumbs).toHaveLength(6);

    // Selecting item #6 updates active album counter
    fireEvent.click(thumbs[5]);
    expect(screen.getByText("6 / 6")).toBeInTheDocument();

    // Switch source tab to Suggestions and verify origin = "suggestions"
    const tablist = screen.getByRole("tablist");
    fireEvent.click(within(tablist).getByRole("tab", { name: /Suggestions/i }));

    expect(
      await screen.findByText("Community suggestion meme"),
    ).toBeInTheDocument();

    const dock = screen.getByTestId("swipe-action-dock");
    fireEvent.click(within(dock).getByRole("button", { name: "Send to batch" }));

    await waitFor(() => {
      expect(apiMock.postAction).toHaveBeenCalledWith({
        action: "ok",
        origin: "suggestions",
        paths: ["photos/sug-1-1.jpg"],
      });
      expect(tgToastMock.action).toHaveBeenCalledWith("Sent to batch", {
        description: "Community suggestion meme",
        source: "@user_sub",
        intent: "batch",
      });
    });
  });

  it("resets drag on pointerCancel without committing an action or opening lightbox", async () => {
    const onAction = vi.fn().mockResolvedValue(undefined);
    const group = makeGroup("cancel-1", "Pointer cancel card");
    const queryClient = createAppQueryClient();

    render(
      <ThemeProvider>
        <QueryClientProvider client={queryClient}>
          <SessionProvider>
            <SwipeDeck
              groups={[group]}
              onAction={onAction}
              emptyTitle="No posts pending."
            />
          </SessionProvider>
        </QueryClientProvider>
      </ThemeProvider>,
    );

    const card = await screen.findByTestId("swipe-active-card");
    const previewButton = screen.getByRole("button", {
      name: "Open fullscreen preview",
    });

    await act(async () => {
      fireEvent.pointerDown(card, { clientX: 100, clientY: 100, pointerId: 1 });
      fireEvent.pointerMove(card, { clientX: 240, clientY: 100, pointerId: 1 });
      fireEvent.pointerCancel(card, { pointerId: 1 });
      fireEvent.click(previewButton);
    });

    expect(onAction).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("applies lightweight WebP poster and preload='none' on SwipeDeck videos when poster_url is set", async () => {
    const onAction = vi.fn().mockResolvedValue(undefined);
    const videoGroup: MediaGroup = {
      group_id: "vid-1",
      caption: "Video meme with poster",
      source: "@video_memes",
      count: 1,
      is_group: false,
      items: [
        {
          path: "videos/vid-1.mp4",
          name: "vid-1.mp4",
          url: "https://example.com/vid-1.mp4",
          poster_url: "/media/posters/vid-1.webp",
          kind: "video",
          caption: "Video meme with poster",
          source: "@video_memes",
        },
      ],
    };
    const queryClient = createAppQueryClient();

    const { container } = render(
      <ThemeProvider>
        <QueryClientProvider client={queryClient}>
          <SessionProvider>
            <SwipeDeck
              groups={[videoGroup]}
              onAction={onAction}
              emptyTitle="No posts pending."
            />
          </SessionProvider>
        </QueryClientProvider>
      </ThemeProvider>,
    );

    await screen.findByTestId("swipe-active-card");
    const video = container.querySelector("video") as HTMLVideoElement;
    expect(video).not.toBeNull();
    expect(video).toHaveAttribute("poster", "/media/posters/vid-1.webp");
    expect(video).toHaveAttribute("preload", "none");
  });
});
