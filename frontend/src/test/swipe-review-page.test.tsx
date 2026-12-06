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

const toastMock = vi.hoisted(() => ({
  error: vi.fn(),
  success: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: toastMock,
  Toaster: () => null,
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

function makePostsResponse(items: MediaGroup[]): PostsResponse {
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
  };
}

function makeSuggestionsResponse(
  items: MediaGroup[],
): PaginatedResponse<MediaGroup> {
  return {
    items,
    page: 1,
    per_page: 20,
    total_pages: 1,
    total_items: items.length,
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
    apiMock.getSession.mockReset();
    apiMock.getDashboard.mockReset();
    apiMock.getPosts.mockReset();
    apiMock.getSuggestions.mockReset();
    apiMock.postAction.mockReset();
    toastMock.error.mockReset();
    toastMock.success.mockReset();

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
      expect(toastMock.error).toHaveBeenCalledWith("Valkey write failed");
    });

    // Deck must unbrick: buttons enabled, not busy, same card still actionable
    await waitFor(() => {
      expect(screen.getByTestId("swipe-active-card")).toHaveAttribute(
        "data-busy",
        "false",
      );
      expect(rejectBtn).not.toBeDisabled();
      expect(batchBtn).not.toBeDisabled();
    });
    expect(screen.getByText("First meme caption")).toBeInTheDocument();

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

  it("unbricks when mutation resolves without advancing the top card", async () => {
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
      expect(screen.getByTestId("swipe-active-card")).toHaveAttribute(
        "data-busy",
        "false",
      );
      expect(pushBtn).not.toBeDisabled();
    });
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

    // ArrowRight -> Batch ("ok")
    fireEvent.keyDown(window, { key: "ArrowRight" });
    await waitFor(() => {
      expect(apiMock.postAction).toHaveBeenCalledWith({
        action: "ok",
        origin: "posts",
        paths: ["photos/k1-1.jpg"],
      });
    });
    expect(await screen.findByText("Keyboard card 2")).toBeInTheDocument();

    // ArrowLeft -> Reject ("notok")
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    await waitFor(() => {
      expect(apiMock.postAction).toHaveBeenCalledWith({
        action: "notok",
        origin: "posts",
        paths: ["photos/k2-1.jpg"],
      });
    });
    expect(await screen.findByText("Keyboard card 3")).toBeInTheDocument();

    // ArrowUp -> Push ("push")
    fireEvent.keyDown(window, { key: "ArrowUp" });
    await waitFor(() => {
      expect(apiMock.postAction).toHaveBeenCalledWith({
        action: "push",
        origin: "posts",
        paths: ["photos/k3-1.jpg"],
      });
    });
    expect(await screen.findByText("Keyboard card 4")).toBeInTheDocument();

    // ArrowDown -> Schedule ("schedule")
    fireEvent.keyDown(window, { key: "ArrowDown" });
    await waitFor(() => {
      expect(apiMock.postAction).toHaveBeenCalledWith({
        action: "schedule",
        origin: "posts",
        paths: ["photos/k4-1.jpg"],
      });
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
});
