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
    apiMock.getSession.mockReset();
    apiMock.getDashboard.mockReset();
    apiMock.getPosts.mockReset();
    apiMock.getSuggestions.mockReset();
    apiMock.postAction.mockReset();
    toastMock.error.mockReset();
    toastMock.success.mockReset();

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

    // Recent events: action humanized, source shown, plain numbers/strings never mangled as dates
    expect(screen.getByText("Schedule Post")).toBeInTheDocument();
    expect(screen.getByText("Source: @dank_source")).toBeInTheDocument();
    expect(screen.getByText("42")).toBeInTheDocument();
    expect(screen.getByText("2026")).toBeInTheDocument();
    expect(screen.getByText("queued")).toBeInTheDocument();
  });

  it("syncs PostsPage URL filters, toggles density, and disables action buttons while mutation is pending", async () => {
    const samplePost = makeGroup("p1", "Filtered video meme", "@alpha");
    const makeResponse = (overrides?: Partial<PostsResponse>): PostsResponse => ({
      items: [samplePost],
      page: 1,
      per_page: 20,
      total_pages: 1,
      total_items: 1,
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

    let resolveAction!: (value: { status: string }) => void;
    apiMock.postAction.mockImplementation(
      () =>
        new Promise<{ status: string }>((resolve) => {
          resolveAction = resolve;
        }),
    );

    const { router } = renderAtRoute(
      "/posts?page=1&kind=video&layout=group&source=%40alpha&sort=oldest",
    );

    expect(await screen.findByText("Filtered video meme")).toBeInTheDocument();
    expect(apiMock.getPosts).toHaveBeenCalledWith(1, {
      q: "",
      kind: "video",
      layout: "group",
      source: "@alpha",
      sort: "oldest",
    });

    // Toggle density comfortable -> compact
    expect(screen.getByTestId("posts-grid")).toHaveAttribute(
      "data-density",
      "comfortable",
    );
    fireEvent.click(screen.getByRole("button", { name: "Compact" }));
    expect(screen.getByTestId("posts-grid")).toHaveAttribute(
      "data-density",
      "compact",
    );

    // Trigger pending moderation action -> all buttons disable while in flight
    const sendToBatchBtn = screen.getByRole("button", { name: "Send to batch" });
    const rejectBtn = screen.getByRole("button", { name: "Reject" });
    fireEvent.click(sendToBatchBtn);

    await waitFor(() => {
      expect(sendToBatchBtn).toBeDisabled();
      expect(rejectBtn).toBeDisabled();
    });

    expect(apiMock.postAction).toHaveBeenCalledWith({
      action: "ok",
      origin: "posts",
      paths: ["photos/p1.jpg"],
    });

    await act(async () => {
      resolveAction({ status: "ok" });
    });

    await waitFor(() => {
      expect(toastMock.success).toHaveBeenCalledWith("Send to batch");
      expect(sendToBatchBtn).not.toBeDisabled();
    });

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

  it("syncs SuggestionsPage URL sort & clamped page and disables pending action buttons", async () => {
    const sugGroup = makeGroup("s1", "Fresh user suggestion", "@submitter");
    const response: PaginatedResponse<MediaGroup> = {
      items: [sugGroup],
      page: 1,
      per_page: 20,
      total_pages: 1,
      total_items: 1,
    };

    apiMock.getSuggestions.mockResolvedValue(response);

    let resolveAction!: (value: { status: string }) => void;
    apiMock.postAction.mockImplementation(
      () =>
        new Promise<{ status: string }>((resolve) => {
          resolveAction = resolve;
        }),
    );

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

    // Click Reject -> buttons disable while pending
    const rejectBtn = screen.getByRole("button", { name: "Reject" });
    const pushBtn = screen.getByRole("button", { name: "Push now" });
    fireEvent.click(rejectBtn);

    await waitFor(() => {
      expect(rejectBtn).toBeDisabled();
      expect(pushBtn).toBeDisabled();
    });

    expect(apiMock.postAction).toHaveBeenCalledWith({
      action: "notok",
      origin: "suggestions",
      paths: ["photos/s1.jpg"],
    });

    await act(async () => {
      resolveAction({ status: "ok" });
    });

    await waitFor(() => {
      expect(toastMock.success).toHaveBeenCalledWith("Reject");
      expect(rejectBtn).not.toBeDisabled();
    });
  });
});
