import { QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  extractMediaGroupDate,
  formatBubbleClockTime,
  formatFeedDateDivider,
  groupFeedItemsByDay,
} from "@/components/media/feed-dates";
import { FeedScrollFab } from "@/components/media/FeedScrollFab";
import {
  MediaGroupCard,
  TelegramInlineButton,
  TelegramInlineKeyboard,
  TelegramInlineRow,
} from "@/components/media/MediaGroupCard";
import { SwipeDeck } from "@/components/media/SwipeDeck";
import { TelegramDatePill } from "@/components/ui/TelegramInlineKeyboard";
import type { MediaGroup, PostsResponse } from "@/lib/api";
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
  getTrash: vi.fn(),
}));

vi.mock("sonner", () => ({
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
      getTrash: apiMock.getTrash,
    },
  };
});

function renderAtRoute(initialPath: string) {
  const queryClient = createAppQueryClient();
  const router = createAppRouter(
    createMemoryHistory({ initialEntries: [initialPath] }),
  );
  return render(
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <SessionProvider>
          <RouterProvider router={router} />
        </SessionProvider>
      </QueryClientProvider>
    </ThemeProvider>,
  );
}

describe("Telegram Web A feed date dividers, bubbles, inline buttons, and FAB", () => {
  beforeEach(() => {
    resetOptimisticModerationStore();
    vi.clearAllMocks();
    apiMock.getSession.mockResolvedValue({
      user_id: 1,
      username: "admin",
      language: "en",
      languages: { en: "English", ru: "Русский" },
      default_language: "en",
      bot_username: "meme_bot",
    });
    apiMock.getDashboard.mockResolvedValue({
      suggestions_count: 2,
      posts_count: 3,
      batch_count: 0,
      scheduled_count: 0,
      trash_count: 2,
      daily: {},
      recent_events: [],
    });
  });

  it("formats Today, Yesterday, and calendar dates for EN and RU and groups items by local day", () => {
    const refNow = new Date(2026, 11, 8, 15, 0, 0); // Dec 8, 2026 local
    const today = new Date(2026, 11, 8, 9, 15, 0);
    const yesterday = new Date(2026, 11, 7, 21, 5, 0);
    const dec6 = new Date(2026, 11, 6, 12, 30, 0);

    expect(
      formatFeedDateDivider(today, "en", { today: "Today", yesterday: "Yesterday" }, refNow),
    ).toBe("Today");
    expect(
      formatFeedDateDivider(yesterday, "en", { today: "Today", yesterday: "Yesterday" }, refNow),
    ).toBe("Yesterday");
    expect(
      formatFeedDateDivider(dec6, "en", { today: "Today", yesterday: "Yesterday" }, refNow),
    ).toBe("Dec 6");

    expect(
      formatFeedDateDivider(today, "ru", { today: "Сегодня", yesterday: "Вчера" }, refNow),
    ).toBe("Сегодня");
    expect(
      formatFeedDateDivider(yesterday, "ru", { today: "Сегодня", yesterday: "Вчера" }, refNow),
    ).toBe("Вчера");
    expect(
      formatFeedDateDivider(dec6, "ru", { today: "Сегодня", yesterday: "Вчера" }, refNow),
    ).toContain("6 декабря");

    expect(formatBubbleClockTime(today)).toBe("09:15");

    const groups = groupFeedItemsByDay(
      [
        { id: "a", dt: today },
        { id: "b", dt: new Date(2026, 11, 8, 8, 0, 0) },
        { id: "c", dt: dec6 },
      ],
      (entry) => entry.dt,
      "en",
      { today: "Today", yesterday: "Yesterday" },
      { referenceNow: refNow },
    );
    expect(groups).toHaveLength(2);
    expect(groups[0]?.label).toBe("Today");
    expect(groups[0]?.items.map((x) => x.item.id)).toEqual(["a", "b"]);
    expect(groups[1]?.label).toBe("Dec 6");
    expect(groups[1]?.items.map((x) => x.item.id)).toEqual(["c"]);

    const groupWithCreatedAt = {
      items: [
        {
          path: "photos/one.jpg",
          name: "one.jpg",
          url: "https://example.com/one.jpg",
          kind: "image" as const,
        },
      ],
      count: 1,
      is_group: false,
      created_at: "2026-12-06T11:45:00Z",
    } as MediaGroup;
    expect(extractMediaGroupDate(groupWithCreatedAt)).not.toBeNull();
  });

  it("renders sticky TelegramDatePill and Web A InlineButtons with 4px gap, 8px radius, and 15px bottom outer corners", () => {
    const { container } = render(
      <div>
        <TelegramDatePill sticky data-testid="sticky-pill">
          Dec 6
        </TelegramDatePill>
        <TelegramInlineKeyboard columns={1}>
          <TelegramInlineRow columns={2}>
            <TelegramInlineButton tone="success">Batch</TelegramInlineButton>
            <TelegramInlineButton tone="scheduled">Schedule</TelegramInlineButton>
          </TelegramInlineRow>
          <TelegramInlineRow columns={2}>
            <TelegramInlineButton tone="accent" externalGlyph>
              Push now
            </TelegramInlineButton>
            <TelegramInlineButton tone="danger">Reject</TelegramInlineButton>
          </TelegramInlineRow>
        </TelegramInlineKeyboard>
      </div>,
    );

    const stickyWrapper = screen.getByTestId("sticky-pill");
    expect(stickyWrapper).toHaveClass("sticky");
    expect(stickyWrapper).toHaveTextContent("Dec 6");

    const kb = container.querySelector(".tg-inline-kb");
    expect(kb).toHaveClass("!mt-[4px]", "!gap-[4px]");

    const pushBtn = screen.getByRole("button", { name: "Push now" });
    expect(pushBtn).toHaveClass("min-h-[36px]", "!rounded-[8px]");
    expect(pushBtn.querySelector("svg")).not.toBeNull();
  });

  it("overlays MessageMeta pill on captionless photo/video bubbles and floats inline meta when caption exists", async () => {
    const queryClient = createAppQueryClient();
    const timestampedPhoto = {
      items: [
        {
          path: "photos/capless.jpg",
          name: "capless.jpg",
          url: "https://example.com/capless.jpg",
          kind: "image" as const,
          caption: "   ",
        },
      ],
      count: 1,
      is_group: false,
      caption: null,
      source: "@memes",
      timestamp: "2026-12-06T12:34:00Z",
    } as MediaGroup;

    const timestampedVideo = {
      items: [
        {
          path: "videos/capless.mp4",
          name: "capless.mp4",
          url: "https://example.com/capless.mp4",
          kind: "video" as const,
          caption: null,
        },
      ],
      count: 1,
      is_group: false,
      caption: null,
      timestamp: "2026-12-06T13:15:00Z",
    } as MediaGroup;

    const captionedPhoto = {
      items: [
        {
          path: "photos/captioned.jpg",
          name: "captioned.jpg",
          url: "https://example.com/captioned.jpg",
          kind: "image" as const,
          caption: "Short meme caption",
        },
      ],
      count: 1,
      is_group: false,
      caption: "Short meme caption",
      source: "@memes",
      timestamp: "2026-12-06T14:20:00Z",
    } as MediaGroup;

    const { rerender } = render(
      <QueryClientProvider client={queryClient}>
        <SessionProvider>
          <MediaGroupCard group={timestampedPhoto} />
        </SessionProvider>
      </QueryClientProvider>,
    );

    const photoOverlay = await screen.findByTestId("media-meta-overlay");
    expect(photoOverlay).toHaveClass("bg-black/48", "rounded-full");
    expect(photoOverlay.querySelector("time")).not.toBeNull();
    expect(screen.queryByTestId("media-meta-inline")).not.toBeInTheDocument();

    rerender(
      <QueryClientProvider client={queryClient}>
        <SessionProvider>
          <MediaGroupCard group={timestampedVideo} />
        </SessionProvider>
      </QueryClientProvider>,
    );
    const videoOverlay = await screen.findByTestId("media-meta-overlay");
    expect(videoOverlay).toHaveClass("bg-black/48", "rounded-full");
    expect(videoOverlay.querySelector("time")).not.toBeNull();

    rerender(
      <QueryClientProvider client={queryClient}>
        <SessionProvider>
          <MediaGroupCard group={captionedPhoto} />
        </SessionProvider>
      </QueryClientProvider>,
    );
    expect(screen.queryByTestId("media-meta-overlay")).not.toBeInTheDocument();
    const inlineMeta = await screen.findByTestId("media-meta-inline");
    expect(inlineMeta.querySelector("time")).not.toBeNull();
    expect(screen.getByText("Short meme caption")).toBeInTheDocument();
  });

  it("overlays MessageMeta pill on captionless SwipeDeck cards without fake No caption footer", async () => {
    const queryClient = createAppQueryClient();
    const caplessGroup = {
      items: [
        {
          path: "photos/swipe-capless.jpg",
          name: "processed_photo_999.jpg",
          url: "https://example.com/swipe-capless.jpg",
          kind: "image" as const,
          caption: null,
        },
      ],
      count: 1,
      is_group: false,
      caption: null,
      source: "@swipe_channel",
      timestamp: "2026-12-06T12:00:00Z",
    } as MediaGroup;

    render(
      <QueryClientProvider client={queryClient}>
        <SessionProvider>
          <SwipeDeck
            groups={[caplessGroup]}
            onAction={vi.fn()}
            emptyTitle="No posts"
          />
        </SessionProvider>
      </QueryClientProvider>,
    );

    const overlay = await screen.findByTestId("swipe-media-meta-overlay");
    expect(overlay).toHaveClass("bg-black/48", "rounded-full");
    expect(overlay.querySelector("time")).not.toBeNull();
    expect(screen.queryByText("processed_photo_999.jpg")).not.toBeInTheDocument();
  });

  it("renders FeedScrollFab on scroll > 420px or when newCount > 0 with badge counter", async () => {
    const queryClient = createAppQueryClient();
    const onAction = vi.fn();
    const scrollToSpy = vi
      .spyOn(window, "scrollTo")
      .mockImplementation(() => undefined);

    try {
      Object.defineProperty(window, "scrollY", {
        value: 0,
        writable: true,
        configurable: true,
      });

      const { rerender } = render(
        <QueryClientProvider client={queryClient}>
          <SessionProvider>
            <FeedScrollFab newCount={0} />
          </SessionProvider>
        </QueryClientProvider>,
      );

      expect(screen.queryByTestId("feed-scroll-fab")).not.toBeInTheDocument();

      // Scroll past 420px -> FAB appears and scrolls to top on click
      Object.defineProperty(window, "scrollY", {
        value: 520,
        writable: true,
        configurable: true,
      });
      fireEvent.scroll(window);

      const scrollFab = await screen.findByTestId("feed-scroll-fab");
      expect(scrollFab).toHaveClass("weba-glass-pill", "h-12", "w-12");
      expect(
        screen.queryByTestId("feed-scroll-fab-badge"),
      ).not.toBeInTheDocument();

      fireEvent.click(scrollFab);
      expect(scrollToSpy).toHaveBeenCalledWith({
        top: 0,
        behavior: expect.stringMatching(/smooth|auto/),
      });

      // Reset scroll to 0 and pass newCount > 0 -> FAB stays visible with badge counter
      Object.defineProperty(window, "scrollY", {
        value: 0,
        writable: true,
        configurable: true,
      });
      fireEvent.scroll(window);

      rerender(
        <QueryClientProvider client={queryClient}>
          <SessionProvider>
            <FeedScrollFab newCount={5} onAction={onAction} />
          </SessionProvider>
        </QueryClientProvider>,
      );

      const newPostsFab = await screen.findByTestId("feed-scroll-fab");
      expect(screen.getByTestId("feed-scroll-fab-badge")).toHaveTextContent("5");
      fireEvent.click(newPostsFab);
      expect(onAction).toHaveBeenCalledTimes(1);
    } finally {
      scrollToSpy.mockRestore();
      Object.defineProperty(window, "scrollY", {
        value: 0,
        writable: true,
        configurable: true,
      });
    }
  });

  it("renders sticky date dividers between day groups on PostsPage and TrashPage", async () => {
    const todayIso = new Date().toISOString();
    const olderIso = "2026-01-15T10:00:00Z";

    const postsResponse: PostsResponse = {
      items: [
        {
          group_id: "d1",
          caption: "Today post",
          source: "@chan",
          count: 1,
          is_group: false,
          items: [
            {
              path: "photos/d1.jpg",
              name: "d1.jpg",
              url: "https://example.com/d1.jpg",
              kind: "image",
              caption: "Today post",
            },
          ],
          timestamp: todayIso,
        } as MediaGroup,
        {
          group_id: "d2",
          caption: "Older post",
          source: "@chan",
          count: 1,
          is_group: false,
          items: [
            {
              path: "photos/d2.jpg",
              name: "d2.jpg",
              url: "https://example.com/d2.jpg",
              kind: "image",
              caption: "Older post",
            },
          ],
          timestamp: olderIso,
        } as MediaGroup,
      ],
      page: 1,
      per_page: 20,
      total_pages: 1,
      total_items: 2,
      filters: {
        q: "",
        kind: "all",
        layout: "all",
        source: "all",
        sort: "newest",
        sources: ["@chan"],
      },
    };

    apiMock.getPosts.mockResolvedValue(postsResponse);
    const { unmount } = renderAtRoute("/posts");

    expect(await screen.findByText("Today post")).toBeInTheDocument();
    const postDividers = screen.getAllByTestId("posts-day-divider");
    expect(postDividers).toHaveLength(2);
    expect(postDividers[0]).toHaveClass("sticky");
    expect(postDividers[0]).toHaveTextContent("Today");
    unmount();

    apiMock.getTrash.mockResolvedValue({
      items: [
        {
          group_id: "t1",
          caption: "Trashed today",
          count: 1,
          is_group: false,
          trashed_at: todayIso,
          items: [
            {
              path: "trash/t1.jpg",
              name: "t1.jpg",
              url: "https://example.com/t1.jpg",
              kind: "image",
              caption: "Trashed today",
            },
          ],
        },
        {
          group_id: "t2",
          caption: "Trashed earlier",
          count: 1,
          is_group: false,
          trashed_at: olderIso,
          items: [
            {
              path: "trash/t2.jpg",
              name: "t2.jpg",
              url: "https://example.com/t2.jpg",
              kind: "image",
              caption: "Trashed earlier",
            },
          ],
        },
      ],
      page: 1,
      per_page: 20,
      total_pages: 1,
      total_items: 2,
    });

    renderAtRoute("/trash");
    expect(await screen.findByText("Trashed today")).toBeInTheDocument();
    const trashDividers = screen.getAllByTestId("trash-day-divider");
    expect(trashDividers).toHaveLength(2);
    expect(trashDividers[0]).toHaveClass("sticky");
    expect(trashDividers[0]).toHaveTextContent("Today");
  });
});
