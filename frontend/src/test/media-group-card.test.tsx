import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  MediaGroupCard,
  TelegramInlineButton,
} from "@/components/media/MediaGroupCard";
import { TelegramDatePill } from "@/components/ui/TelegramInlineKeyboard";

vi.mock("@/providers/SessionProvider", () => ({
  useSession: () => ({
    language: "en" as const,
    t: (key: string, params?: Record<string, string | number>) => {
      const map: Record<string, string> = {
        suggestions: "Suggestions",
        suggestedBy: "Suggested by",
        userId: `User #${params?.id}`,
        totalItems: `${params?.count} items`,
        submittedVia: `Source: ${params?.source}`,
        forwardedFrom: `Forwarded from ${params?.source}`,
        video: "Video",
        trashedAt: `Trashed at ${params?.time}`,
        expiresAt: `Expires at ${params?.time}`,
        unknown: "Unknown",
        admin: "Admin",
        openFullscreen: "Open fullscreen preview",
        fullscreenPreviewDescription: "Preview the selected media in full screen.",
        close: "Close",
        previousMedia: "Previous media",
        nextMedia: "Next media",
      };
      return map[key] ?? key;
    },
  }),
}));

describe("MediaGroupCard", () => {
  it("renders grouped media details, switches album thumbnails, and opens lightbox", async () => {
    render(
      <MediaGroupCard
        group={{
          items: [
            {
              path: "photos/a.jpg",
              name: "a.jpg",
              url: "https://example.com/a.jpg",
              kind: "image",
              caption: "Caption A",
            },
            {
              path: "videos/b.mp4",
              name: "b.mp4",
              url: "https://example.com/b.mp4",
              kind: "video",
            },
          ],
          count: 2,
          is_group: true,
          caption: "Album caption",
          source: "@source",
          submitter: {
            is_admin: false,
            is_suggestion: true,
            user_id: 42,
          },
        }}
      />,
    );

    expect(screen.getByText("Album caption")).toBeInTheDocument();
    expect(screen.getByText("2 items")).toBeInTheDocument();
    expect(screen.getByText("1/2")).toBeInTheDocument();
    expect(screen.getByText("Forwarded from @source")).toBeInTheDocument();
    expect(screen.getByText(/User #42/)).toBeInTheDocument();

    // Open fullscreen lightbox from image preview
    fireEvent.click(screen.getByRole("button", { name: "Open fullscreen preview" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText("1 / 2")).toBeInTheDocument();

    // Navigate album via ArrowRight and close via Escape
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(screen.getByText("2 / 2")).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  });

  it("omits 'Suggested by: Unknown' for channel-ingested posts", () => {
    render(
      <MediaGroupCard
        group={{
          items: [
            {
              path: "photos/channel.jpg",
              name: "channel.jpg",
              url: "https://example.com/channel.jpg",
              kind: "image",
              caption: "Channel post",
              source: "@channel_source",
            },
          ],
          count: 1,
          is_group: false,
          caption: "Channel post",
          source: "@channel_source",
          submitter: {
            is_admin: false,
            is_suggestion: false,
            source: "@channel_source",
          },
        }}
      />,
    );

    expect(screen.getByText("Forwarded from @channel_source")).toBeInTheDocument();
    expect(screen.queryByText(/Suggested by/)).not.toBeInTheDocument();
  });

  it("renders Telegram message bubble with attached inline keyboard and date pill", () => {
    const onApprove = vi.fn();
    const { container } = render(
      <div>
        <TelegramDatePill>Today</TelegramDatePill>
        <MediaGroupCard
          group={{
            items: [
              {
                path: "photos/meme.jpg",
                name: "meme.jpg",
                url: "https://example.com/meme.jpg",
                kind: "image",
                caption: "Bubble caption",
              },
            ],
            count: 1,
            is_group: false,
            caption: "Bubble caption",
            source: "@memes",
          }}
          actions={
            <>
              <TelegramInlineButton tone="success" onClick={onApprove}>
                Approve
              </TelegramInlineButton>
              <TelegramInlineButton tone="accent" externalGlyph>
                Open
              </TelegramInlineButton>
            </>
          }
        />
      </div>,
    );

    expect(container.querySelector(".tg-date-pill")).toHaveTextContent("Today");
    expect(container.querySelector(".tg-bubble")).not.toBeNull();
    expect(container.querySelector(".tg-inline-kb")).not.toBeNull();

    const approveBtn = screen.getByRole("button", { name: "Approve" });
    expect(approveBtn).toHaveAttribute("data-tone", "success");
    fireEvent.click(approveBtn);
    expect(onApprove).toHaveBeenCalledTimes(1);

    const openBtn = screen.getByRole("button", { name: "Open" });
    expect(openBtn).toHaveAttribute("data-tone", "accent");
    expect(openBtn.querySelector("svg")).not.toBeNull();
  });

  it("renders Telegram chat stream layout with top Forwarded header above uncropped media and hides raw processed filenames", () => {
    const { container } = render(
      <MediaGroupCard
        group={{
          items: [
            {
              path: "photos/processed_photo_1001431105812_117100_b31adbb1.jpg",
              name: "processed_photo_1001431105812_117100_b31adbb1.jpg",
              url: "https://example.com/tall-meme.jpg",
              kind: "image",
              caption: null,
              source: "jopniytt",
            },
          ],
          count: 1,
          is_group: false,
          caption: null,
          source: "jopniytt",
        }}
      />,
    );

    // Header appears ABOVE the image in DOM order (authentic Telegram position)
    const forwardedEl = screen.getByText("Forwarded from jopniytt");
    const imgEl = screen.getByRole("img");
    expect(
      forwardedEl.compareDocumentPosition(imgEl) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    // Uncropped natural-aspect image in chat stream mode
    expect(imgEl).toHaveClass("object-contain");
    expect(imgEl).not.toHaveClass("object-cover");

    // Raw auto-generated filename is NOT rendered as caption text
    expect(
      screen.queryByText("processed_photo_1001431105812_117100_b31adbb1.jpg"),
    ).not.toBeInTheDocument();

    // Floating captionless count pill + left 36px Telegram avatar
    expect(screen.getByText("1 item")).toBeInTheDocument();
    expect(container.querySelector(".h-9.w-9.rounded-full")).not.toBeNull();
  });

  it("uses compact cropped aspect-[4/3] preview only when switched to grid mode", () => {
    render(
      <MediaGroupCard
        viewMode="grid"
        group={{
          items: [
            {
              path: "photos/grid.jpg",
              name: "grid.jpg",
              url: "https://example.com/grid.jpg",
              kind: "image",
              caption: "Grid caption",
            },
          ],
          count: 1,
          is_group: false,
          caption: "Grid caption",
          source: "@grid_src",
        }}
      />,
    );

    const imgEl = screen.getByRole("img");
    expect(imgEl).toHaveClass("object-cover");
  });

  it("renders 2-photo, 3-photo, and 4+ photo Telegram mosaics with +N overlay and opens lightbox at clicked tile index", async () => {
    const makePhotos = (n: number) =>
      Array.from({ length: n }, (_, idx) => ({
        path: `photos/m-${idx + 1}.jpg`,
        name: `m-${idx + 1}.jpg`,
        url: `https://example.com/m-${idx + 1}.jpg`,
        kind: "image" as const,
      }));

    // 2 photos -> 2-column side-by-side mosaic
    const { unmount: unmount2 } = render(
      <MediaGroupCard
        group={{
          items: makePhotos(2),
          count: 2,
          is_group: true,
          caption: "Duo",
        }}
      />,
    );
    const mosaic2 = screen.getByTestId("tg-album-mosaic");
    expect(mosaic2).toHaveAttribute("data-mosaic-count", "2");
    expect(mosaic2).toHaveClass("grid-cols-2", "gap-[2px]");
    fireEvent.click(screen.getByTestId("mosaic-tile-1"));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText("2 / 2")).toBeInTheDocument();
    unmount2();

    // 3 photos -> 1 tall left tile (row-span-2) + 2 stacked right tiles
    const { unmount: unmount3 } = render(
      <MediaGroupCard
        group={{
          items: makePhotos(3),
          count: 3,
          is_group: true,
          caption: "Trio",
        }}
      />,
    );
    expect(screen.getByTestId("mosaic-tile-0")).toHaveClass("row-span-2");
    fireEvent.click(screen.getByTestId("mosaic-tile-2"));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText("3 / 3")).toBeInTheDocument();
    unmount3();

    // 6 photos -> 2x2 mosaic with +2 overflow badge on 4th tile, clicking 4th opens lightbox at index 3 (4 / 6)
    render(
      <MediaGroupCard
        group={{
          items: makePhotos(6),
          count: 6,
          is_group: true,
          caption: "Album of six",
        }}
      />,
    );
    const mosaic6 = screen.getByTestId("tg-album-mosaic");
    expect(mosaic6).toHaveAttribute("data-mosaic-count", "6");
    expect(screen.getByTestId("mosaic-overflow-badge")).toHaveTextContent("+2");
    fireEvent.click(screen.getByTestId("mosaic-tile-3"));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText("4 / 6")).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  });

  it("plays muted video hover preview on desktop fine-pointer and pauses/resets on mouse leave", () => {
    const originalMatchMedia = window.matchMedia;
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      configurable: true,
      value: (query: string) => ({
        matches: query.includes("hover: hover"),
        media: query,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      }),
    });

    try {
      const { container } = render(
        <MediaGroupCard
          group={{
            items: [
              {
                path: "videos/clip.mp4",
                name: "clip.mp4",
                url: "https://example.com/clip.mp4",
                kind: "video",
              },
            ],
            count: 1,
            is_group: false,
            caption: "Funny clip",
          }}
        />,
      );

      const video = container.querySelector("video") as HTMLVideoElement;
      expect(video).not.toBeNull();
      const playSpy = vi
        .spyOn(video, "play")
        .mockImplementation(() => Promise.resolve());
      const pauseSpy = vi
        .spyOn(video, "pause")
        .mockImplementation(() => undefined);
      Object.defineProperty(video, "paused", { value: true, configurable: true });

      fireEvent.mouseEnter(video);
      expect(video.muted).toBe(true);
      expect(playSpy).toHaveBeenCalledTimes(1);

      video.currentTime = 4.2;
      fireEvent.mouseLeave(video);
      expect(pauseSpy).toHaveBeenCalledTimes(1);
      expect(video.currentTime).toBe(0);
    } finally {
      Object.defineProperty(window, "matchMedia", {
        writable: true,
        configurable: true,
        value: originalMatchMedia,
      });
    }
  });

  it("renders video poster and preload='none' when poster_url is provided, and falls back to preload='metadata'", () => {
    const { container, rerender } = render(
      <MediaGroupCard
        group={{
          items: [
            {
              path: "videos/poster-clip.mp4",
              name: "poster-clip.mp4",
              url: "https://example.com/poster-clip.mp4",
              poster_url: "/media/posters/poster-clip.webp",
              kind: "video",
            },
          ],
          count: 1,
          is_group: false,
          caption: "With poster",
        }}
      />,
    );

    const videoWithPoster = container.querySelector("video") as HTMLVideoElement;
    expect(videoWithPoster).toHaveAttribute(
      "poster",
      "/media/posters/poster-clip.webp",
    );
    expect(videoWithPoster).toHaveAttribute("preload", "none");

    rerender(
      <MediaGroupCard
        group={{
          items: [
            {
              path: "videos/no-poster-clip.mp4",
              name: "no-poster-clip.mp4",
              url: "https://example.com/no-poster-clip.mp4",
              poster_url: null,
              kind: "video",
            },
          ],
          count: 1,
          is_group: false,
          caption: "Without poster",
        }}
      />,
    );

    const videoWithoutPoster = container.querySelector("video") as HTMLVideoElement;
    expect(videoWithoutPoster).not.toHaveAttribute("poster");
    expect(videoWithoutPoster).toHaveAttribute("preload", "metadata");
  });
});
