import { useState, type ReactNode } from "react";
import { CheckCheck, Expand, Film, Forward, Images } from "lucide-react";
import { MediaLightbox } from "@/components/media/MediaLightbox";
import {
  TelegramInlineButton,
  TelegramInlineKeyboard,
  TelegramInlineRow,
} from "@/components/ui/TelegramInlineKeyboard";
import type { MediaGroup } from "@/lib/api";
import { formatDisplayDate } from "@/lib/datetime";
import { formatItemCount } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { useSession } from "@/providers/SessionProvider";

export { TelegramInlineButton, TelegramInlineKeyboard, TelegramInlineRow };

export interface MediaGroupCardProps {
  group: MediaGroup;
  actions?: ReactNode;
  actionsColumns?: 1 | 2 | 3;
  actionsClassName?: string;
  scheduleInput?: ReactNode;
  density?: "comfortable" | "compact" | "list";
  className?: string;
}

export function MediaGroupCard({
  group,
  actions,
  actionsColumns = 2,
  actionsClassName,
  scheduleInput,
  density = "comfortable",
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

  const caption =
    group.caption || activeItem?.caption || items[0]?.caption || items[0]?.name || "";

  const isHorizontal = density === "list";
  const isAlbum = group.is_group || items.length > 1;

  return (
    <article className={cn("flex flex-col", className)}>
      {/* Authentic Telegram Media Message Bubble */}
      <div
        className={cn(
          "tg-bubble flex flex-1 flex-col overflow-hidden",
          isHorizontal && "md:flex-row",
        )}
      >
        {/* Flush edge-to-edge media preview region */}
        <div
          className={cn(
            "flex flex-col bg-black/5 dark:bg-black/25",
            isHorizontal
              ? "md:w-72 md:shrink-0 md:border-r md:border-border lg:w-80"
              : "w-full",
          )}
        >
          {activeItem ? (
            <div
              className={cn(
                "group relative overflow-hidden",
                density === "compact" ? "aspect-square" : "aspect-[4/3]",
              )}
            >
              {activeItem.kind === "image" ? (
                activeItem.url?.trim() ? (
                  <button
                    type="button"
                    onClick={() => setLightboxOpen(true)}
                    aria-label={t("openFullscreen")}
                    className="relative block h-full w-full cursor-pointer focus-visible:outline-none"
                  >
                    <img
                      src={activeItem.url}
                      alt={activeItem.caption ?? activeItem.name}
                      loading="lazy"
                      className="h-full w-full object-cover"
                    />
                    <span className="pointer-events-none absolute right-2 bottom-2 inline-flex h-7 w-7 items-center justify-center rounded-full bg-black/55 text-white opacity-0 backdrop-blur-sm transition-opacity duration-150 group-hover:opacity-100">
                      <Expand className="h-3.5 w-3.5" />
                    </span>
                  </button>
                ) : (
                  <div className="flex h-full w-full items-center justify-center bg-surface-2 text-text-muted">
                    <Images className="h-7 w-7" />
                  </div>
                )
              ) : (
                <div className="relative h-full w-full bg-black">
                  <video
                    src={activeItem.url}
                    controls
                    preload="metadata"
                    playsInline
                    className="h-full w-full object-contain"
                  />
                  <div className="absolute top-2 left-2 flex items-center gap-1.5">
                    <span className="pointer-events-none inline-flex items-center gap-1 rounded-full bg-black/60 px-2 py-0.5 text-[11px] font-medium text-white backdrop-blur-sm">
                      <Film className="h-3 w-3" />
                      <span>{t("video")}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setLightboxOpen(true)}
                      aria-label={t("openFullscreen")}
                      className="tap-pressable inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-full bg-black/60 text-white backdrop-blur-sm hover:bg-black/80"
                    >
                      <Expand className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              )}

              {isAlbum ? (
                <span className="pointer-events-none absolute top-2 right-2 inline-flex items-center gap-1 rounded-full bg-black/55 px-2 py-0.5 text-[11px] font-medium text-white tabular-nums backdrop-blur-sm">
                  <Images className="h-3 w-3" />
                  <span>
                    {safeIndex + 1}/{items.length}
                  </span>
                </span>
              ) : null}
            </div>
          ) : null}

          {items.length > 1 ? (
            <div className="flex items-center gap-1.5 overflow-x-auto border-t border-border bg-surface-2/75 px-2.5 py-2">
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
                          <Images className="h-4 w-4" />
                        ) : (
                          <Film className="h-4 w-4" />
                        )}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>

        {/* Message Bubble Body */}
        <div className="flex min-w-0 flex-1 flex-col justify-between gap-2 px-3 py-2.5">
          <div className="space-y-1.5">
            {group.source || (shouldShowSubmitter && submitter) ? (
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] leading-4">
                {group.source ? (
                  <span className="inline-flex min-w-0 max-w-full items-center gap-1 font-semibold text-tg-link">
                    <Forward className="h-3.5 w-3.5 shrink-0 opacity-85" />
                    <span className="truncate">
                      {t("forwardedFrom", { source: group.source })}
                    </span>
                  </span>
                ) : null}
                {shouldShowSubmitter && submitter ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-accent-soft px-2 py-0.5 text-[11.5px] font-medium text-tg-link">
                    {t("suggestedBy")}:{" "}
                    {submitter.is_admin && submitter.source
                      ? `${submitter.source} (${t("admin")})`
                      : submitter.user_id
                        ? t("userId", { id: submitter.user_id })
                        : submitter.source || t("unknown")}
                  </span>
                ) : null}
              </div>
            ) : null}

            {caption ? (
              <p className="line-clamp-3 break-words text-[14px] leading-[1.4] text-text">
                {caption}
              </p>
            ) : null}

            {scheduleInput ? <div className="pt-1">{scheduleInput}</div> : null}
          </div>

          {/* Bottom-right Telegram message metadata stamp */}
          <div className="mt-auto flex flex-wrap items-center justify-between gap-x-3 gap-y-1 pt-1 text-[11.5px] leading-4 text-text-secondary tabular-nums">
            {group.trashed_at || group.expires_at ? (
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

            <span className="ml-auto inline-flex items-center gap-1.5 text-text-secondary">
              <span>{formatItemCount(group.count, language)}</span>
              <CheckCheck
                aria-hidden="true"
                className="h-3.5 w-3.5 shrink-0 text-tg-link/80"
              />
            </span>
          </div>
        </div>
      </div>

      {/* Attached Telegram Inline Bot Keyboard */}
      {actions ? (
        <TelegramInlineKeyboard
          columns={actionsColumns}
          className={actionsClassName}
        >
          {actions}
        </TelegramInlineKeyboard>
      ) : null}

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
