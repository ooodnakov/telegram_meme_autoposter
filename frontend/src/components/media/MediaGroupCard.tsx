import { useState, type ReactNode } from "react";
import { CheckCheck, Expand, Film, Forward, Images } from "lucide-react";
import { MediaLightbox } from "@/components/media/MediaLightbox";
import { TelegramAvatar } from "@/components/ui/TelegramAvatar";
import {
  TelegramBubbleTail,
  TelegramInlineButton,
  TelegramInlineKeyboard,
  TelegramInlineRow,
} from "@/components/ui/TelegramInlineKeyboard";
import type { MediaGroup } from "@/lib/api";
import { formatDisplayDate } from "@/lib/datetime";
import { formatItemCount } from "@/lib/i18n";
import { resolveMediaPeer } from "@/lib/telegram-peer";
import { cn } from "@/lib/utils";
import { useSession } from "@/providers/SessionProvider";

export { TelegramInlineButton, TelegramInlineKeyboard, TelegramInlineRow };

export interface MediaGroupCardProps {
  group: MediaGroup;
  actions?: ReactNode;
  actionsColumns?: 1 | 2 | 3;
  actionsClassName?: string;
  scheduleInput?: ReactNode;
  viewMode?: "chat" | "grid";
  density?: "comfortable" | "compact" | "list";
  className?: string;
}

export function MediaGroupCard({
  group,
  actions,
  actionsColumns = 2,
  actionsClassName,
  scheduleInput,
  viewMode,
  density,
  className,
}: MediaGroupCardProps) {
  const { language, t } = useSession();
  const [activeIndex, setActiveIndex] = useState(0);
  const [lightboxOpen, setLightboxOpen] = useState(false);

  const items = group.items;
  const safeIndex = Math.min(activeIndex, Math.max(0, items.length - 1));
  const activeItem = items[safeIndex] ?? items[0];

  const submitter = group.submitter;
  const shouldShowSubmitter = Boolean(
    submitter && (submitter.is_suggestion || submitter.is_admin || submitter.user_id),
  );

  // Never show auto-generated filenames (e.g. processed_photo_...jpg) as fake captions.
  const caption = (
    group.caption ||
    activeItem?.caption ||
    items[0]?.caption ||
    ""
  ).trim();

  const isHorizontal = density === "list";
  const isGrid = viewMode === "grid" || density === "compact";
  const isChat = !isGrid && !isHorizontal;
  const isAlbum = group.is_group || items.length > 1;

  const hasTrashMeta = Boolean(group.trashed_at || group.expires_at);
  const hasBottomBody = Boolean(caption || hasTrashMeta || scheduleInput);
  const hasTopHeader = Boolean(group.source || (shouldShowSubmitter && submitter));
  const showBubbleTail = isChat && (hasBottomBody || items.length > 1);

  const peer = resolveMediaPeer(group.source ?? activeItem?.source, submitter);

  const submitterLabel = submitter
    ? submitter.is_admin && submitter.source
      ? `${submitter.source} (${t("admin")})`
      : submitter.user_id
        ? t("userId", { id: submitter.user_id })
        : submitter.source || t("unknown")
    : null;

  const countLabel = formatItemCount(group.count, language);
  const isCaptionlessVideo = !hasBottomBody && activeItem?.kind === "video";
  const isCaptionlessImage = !hasBottomBody && activeItem?.kind !== "video";

  const bubbleContent = (
    <div
      className={cn(
        "tg-bubble relative z-[2] flex flex-1 flex-col overflow-hidden",
        showBubbleTail && "tg-bubble-with-tail",
        isChat && !showBubbleTail && "rounded-[15px]",
        isHorizontal && "md:flex-row",
      )}
    >
      {/* TOP Header INSIDE bubble ABOVE media (authentic Telegram Forwarded / Submitter position) */}
      {hasTopHeader && !isHorizontal ? (
        <div className="space-y-0.5 px-3 pt-2 pb-1.5">
          {shouldShowSubmitter && submitter && submitterLabel ? (
            <div className="flex items-center gap-1.5 text-[12.5px] leading-4 font-semibold text-tg-link">
              <span className="truncate">
                {submitter.is_suggestion
                  ? `${t("suggestions")} · ${submitterLabel}`
                  : submitterLabel}
              </span>
            </div>
          ) : null}

          {group.source ? (
            <div className="inline-flex max-w-full min-w-0 items-center gap-1 text-[12.5px] leading-4 font-semibold text-tg-link">
              <Forward
                className="h-3.5 w-3.5 shrink-0 opacity-85"
                aria-hidden="true"
              />
              <span className="truncate">
                {t("forwardedFrom", { source: group.source })}
              </span>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Flush edge-to-edge media preview region */}
      <div
        className={cn(
          "flex flex-col bg-black/[0.06] dark:bg-black/25",
          isHorizontal
            ? "md:w-72 md:shrink-0 md:border-r md:border-border lg:w-80"
            : "w-full",
        )}
      >
        {activeItem ? (
          <div
            className={cn(
              "group relative overflow-hidden",
              isGrid || isHorizontal ? "aspect-[4/3]" : "w-full",
            )}
          >
            {activeItem.kind === "image" ? (
              activeItem.url?.trim() ? (
                <button
                  type="button"
                  onClick={() => setLightboxOpen(true)}
                  aria-label={t("openFullscreen")}
                  title={activeItem.name}
                  className={cn(
                    "relative block w-full cursor-pointer focus-visible:outline-none",
                    isGrid || isHorizontal ? "h-full" : "bg-black/[0.06] dark:bg-black/25",
                  )}
                >
                  <img
                    src={activeItem.url}
                    alt={caption || activeItem.name}
                    loading="lazy"
                    className={
                      isGrid || isHorizontal
                        ? "h-full w-full object-cover"
                        : "block h-auto max-h-[540px] w-full bg-black/[0.06] object-contain dark:bg-black/25"
                    }
                  />
                  <span className="pointer-events-none absolute top-2 left-2 inline-flex h-7 w-7 items-center justify-center rounded-full bg-black/55 text-white opacity-0 backdrop-blur-sm transition-opacity duration-150 group-hover:opacity-100">
                    <Expand className="h-3.5 w-3.5" aria-hidden="true" />
                  </span>
                </button>
              ) : (
                <div
                  className={cn(
                    "flex w-full items-center justify-center bg-surface-2 text-text-muted",
                    isGrid || isHorizontal ? "h-full" : "min-h-[200px]",
                  )}
                >
                  <Images className="h-7 w-7" aria-hidden="true" />
                </div>
              )
            ) : (
              <div
                className={cn(
                  "relative w-full bg-black",
                  (isGrid || isHorizontal) && "h-full",
                )}
              >
                <video
                  src={activeItem.url}
                  controls
                  preload="metadata"
                  playsInline
                  title={activeItem.name}
                  className={
                    isGrid || isHorizontal
                      ? "h-full w-full object-contain"
                      : "block max-h-[540px] w-full bg-black object-contain"
                  }
                />
                <div className="absolute top-2 left-2 flex items-center gap-1.5">
                  <span className="pointer-events-none inline-flex items-center gap-1 rounded-full bg-black/60 px-2 py-0.5 text-[11px] font-medium text-white backdrop-blur-sm">
                    <Film className="h-3 w-3" aria-hidden="true" />
                    <span>{t("video")}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setLightboxOpen(true)}
                    aria-label={t("openFullscreen")}
                    className="tap-pressable inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-full bg-black/60 text-white backdrop-blur-sm hover:bg-black/80"
                  >
                    <Expand className="h-3 w-3" aria-hidden="true" />
                  </button>
                </div>
              </div>
            )}

            {/* Top-right album counter (and captionless video count stamp so native video controls stay unobstructed) */}
            {isAlbum || isCaptionlessVideo ? (
              <div className="pointer-events-none absolute top-2 right-2 flex items-center gap-1.5">
                {isAlbum ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-black/55 px-2 py-0.5 text-[11px] leading-4 font-medium text-white tabular-nums backdrop-blur-sm">
                    <Images className="h-3 w-3" aria-hidden="true" />
                    <span>
                      {safeIndex + 1}/{items.length}
                    </span>
                  </span>
                ) : null}
                {isCaptionlessVideo ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-black/55 px-2 py-0.5 text-[11px] leading-4 font-medium text-white tabular-nums backdrop-blur-sm">
                    <span>{countLabel}</span>
                    <CheckCheck aria-hidden="true" className="h-3 w-3 shrink-0" />
                  </span>
                ) : null}
              </div>
            ) : null}

            {/* Authentic Telegram captionless floating count/check pill in bottom-right of image */}
            {isCaptionlessImage ? (
              <span className="pointer-events-none absolute right-2 bottom-2 inline-flex items-center gap-1 rounded-full bg-black/55 px-2 py-0.5 text-[11px] leading-4 font-medium text-white tabular-nums backdrop-blur-sm">
                <span>{countLabel}</span>
                <CheckCheck aria-hidden="true" className="h-3 w-3 shrink-0" />
              </span>
            ) : null}
          </div>
        ) : null}

        {items.length > 1 ? (
          <div className="flex items-center gap-1.5 overflow-x-auto border-t border-border bg-surface-2/75 px-2.5 py-1.5">
            {items.map((item, idx) => {
              const isSelected = idx === safeIndex;
              return (
                <button
                  key={item.path}
                  type="button"
                  onClick={() => setActiveIndex(idx)}
                  aria-label={`${item.name} (${idx + 1}/${items.length})`}
                  aria-pressed={isSelected}
                  className={cn(
                    "tap-pressable relative h-10 w-10 shrink-0 cursor-pointer overflow-hidden rounded-[8px] border-2 bg-surface-2",
                    isSelected
                      ? "border-accent opacity-100"
                      : "border-transparent opacity-65 hover:opacity-100",
                  )}
                >
                  {item.kind === "image" && item.url?.trim() ? (
                    <img
                      src={item.url}
                      alt=""
                      loading="lazy"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center bg-surface-2 text-text-secondary">
                      {item.kind === "image" ? (
                        <Images className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <Film className="h-4 w-4" aria-hidden="true" />
                      )}
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        ) : null}
      </div>

      {/* Message Bubble Footer Body (only rendered when caption, meta, scheduleInput, or list header exists) */}
      {hasBottomBody || (isHorizontal && hasTopHeader) ? (
        <div className="flex min-w-0 flex-1 flex-col justify-between gap-1.5 px-3 py-2">
          <div className="space-y-1.5">
            {isHorizontal && hasTopHeader ? (
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] leading-4">
                {group.source ? (
                  <span className="inline-flex max-w-full min-w-0 items-center gap-1 font-semibold text-tg-link">
                    <Forward
                      className="h-3.5 w-3.5 shrink-0 opacity-85"
                      aria-hidden="true"
                    />
                    <span className="truncate">
                      {t("forwardedFrom", { source: group.source })}
                    </span>
                  </span>
                ) : null}
                {shouldShowSubmitter && submitter && submitterLabel ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-accent-soft px-2 py-0.5 text-[11.5px] font-medium text-tg-link">
                    {submitter.is_suggestion
                      ? `${t("suggestions")} · ${submitterLabel}`
                      : submitterLabel}
                  </span>
                ) : null}
              </div>
            ) : null}

            {caption ? (
              <p
                className={cn(
                  "break-words text-[14px] leading-[1.4] text-text",
                  isGrid ? "line-clamp-3" : "whitespace-pre-line",
                )}
              >
                {caption}
              </p>
            ) : null}

            {scheduleInput ? <div className="pt-0.5">{scheduleInput}</div> : null}
          </div>

          {/* Bottom-right Telegram message metadata stamp */}
          <div className="mt-auto flex flex-wrap items-center justify-between gap-x-3 gap-y-1 pt-0.5 text-[11px] leading-4 text-text-secondary tabular-nums">
            {hasTrashMeta ? (
              <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-text-secondary">
                {group.trashed_at ? (
                  <span>
                    {t("trashedAt", { time: formatDisplayDate(group.trashed_at) })}
                  </span>
                ) : null}
                {group.expires_at ? (
                  <span>
                    {t("expiresAt", { time: formatDisplayDate(group.expires_at) })}
                  </span>
                ) : null}
              </div>
            ) : null}

            <span className="ml-auto inline-flex items-center gap-1 text-text-secondary">
              <span>{countLabel}</span>
              <CheckCheck
                aria-hidden="true"
                className="h-3.5 w-3.5 shrink-0 text-tg-link/80"
              />
            </span>
          </div>
        </div>
      ) : null}
    </div>
  );

  return (
    <article
      data-view-mode={isChat ? "chat" : "grid"}
      className={cn("flex flex-col", className)}
    >
      {isChat ? (
        <>
          <div className="flex items-end gap-2">
            <TelegramAvatar
              color={peer.color}
              size="sm"
              label={peer.label}
              icon={peer.icon}
              className="self-end"
            />
            <div className="relative min-w-0 max-w-[440px] flex-1">
              {showBubbleTail ? <TelegramBubbleTail /> : null}
              {bubbleContent}
            </div>
          </div>

          {/* Attached Telegram Inline Bot Keyboard matching exact bubble width */}
          {actions ? (
            <div className="w-full max-w-[484px] pl-[44px]">
              <TelegramInlineKeyboard
                columns={actionsColumns}
                className={actionsClassName}
              >
                {actions}
              </TelegramInlineKeyboard>
            </div>
          ) : null}
        </>
      ) : (
        <>
          {bubbleContent}
          {actions ? (
            <TelegramInlineKeyboard
              columns={actionsColumns}
              className={actionsClassName}
            >
              {actions}
            </TelegramInlineKeyboard>
          ) : null}
        </>
      )}

      <MediaLightbox
        items={items}
        initialIndex={safeIndex}
        open={lightboxOpen}
        onOpenChange={setLightboxOpen}
        groupCaption={group.caption}
        groupSource={group.source}
      />
    </article>
  );
}
