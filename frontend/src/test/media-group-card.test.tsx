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
});
