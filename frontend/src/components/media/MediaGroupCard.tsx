import { useState, type ReactNode } from "react";
import { Expand, Film, Images } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { MediaLightbox } from "@/components/media/MediaLightbox";
import type { MediaGroup } from "@/lib/api";
import { formatDisplayDate } from "@/lib/datetime";
import { formatItemCount } from "@/lib/i18n";
import { useSession } from "@/providers/SessionProvider";
import { cn } from "@/lib/utils";

export interface MediaGroupCardProps {
  group: MediaGroup;
  actions?: ReactNode;
  scheduleInput?: ReactNode;
  density?: "comfortable" | "compact" | "list";
  className?: string;
}

export function MediaGroupCard({
  group,
  actions,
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

  return (
    <article
      className={cn(
        "flex flex-col overflow-hidden rounded-[14px] border border-border bg-surface text-text",
        isHorizontal && "md:flex-row",
        className,
      )}
    >
      {/* Media preview region */}
      <div
        className={cn(
          "flex flex-col gap-2 p-3",
          isHorizontal ? "md:w-72 md:shrink-0 lg:w-80" : "w-full",
        )}
      >
        {activeItem ? (
          <div
            className={cn(
              "group relative overflow-hidden rounded-[10px] bg-surface-2",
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
                  <span className="pointer-events-none absolute right-2 bottom-2 inline-flex h-7 w-7 items-center justify-center rounded-[8px] bg-black/55 text-white opacity-0 transition-opacity duration-150 group-hover:opacity-100">
                    <Expand className="h-3.5 w-3.5" />
                  </span>
                </button>
              ) : (
                <div className="flex h-full w-full items-center justify-center text-text-muted">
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
                <button
                  type="button"
                  onClick={() => setLightboxOpen(true)}
                  aria-label={t("openFullscreen")}
                  className="tap-pressable absolute top-2 left-2 inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[8px] bg-black/60 text-white hover:bg-black/80"
                >
                  <Expand className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {group.is_group || items.length > 1 ? (
              <span className="pointer-events-none absolute top-2 right-2 inline-flex items-center gap-1 rounded-full bg-black/65 px-2.5 py-0.5 text-xs font-medium text-white tabular-nums">
                <Images className="h-3.5 w-3.5" />
                {formatItemCount(group.count, language)}
              </span>
            ) : null}
          </div>
        ) : null}

        {items.length > 1 ? (
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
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
                    "tap-pressable relative h-11 w-11 shrink-0 cursor-pointer overflow-hidden rounded-[8px] border-2 bg-surface-2",
                    isSelected
                      ? "border-accent"
                      : "border-transparent opacity-70 hover:opacity-100",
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

      {/* Content & actions */}
      <div className="flex min-w-0 flex-1 flex-col justify-between gap-3 px-4 pt-1 pb-4 md:pt-3">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {group.source ? (
              <Badge variant="primary" className="max-w-full truncate">
                {t("submittedVia", { source: group.source })}
              </Badge>
            ) : null}
            {shouldShowSubmitter && submitter ? (
              <Badge variant="muted">
                {t("suggestedBy")}:{" "}
                {submitter.is_admin && submitter.source
                  ? `${submitter.source} (${t("admin")})`
                  : submitter.user_id
                    ? t("userId", { id: submitter.user_id })
                    : submitter.source || t("unknown")}
              </Badge>
            ) : null}
          </div>

          {caption ? (
            <p className="line-clamp-3 break-words text-sm leading-5 font-medium text-text">
              {caption}
            </p>
          ) : null}

          {group.trashed_at || group.expires_at ? (
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-text-secondary tabular-nums">
              {group.trashed_at ? (
                <span>{t("trashedAt", { time: formatDisplayDate(group.trashed_at) })}</span>
              ) : null}
              {group.expires_at ? (
                <span>{t("expiresAt", { time: formatDisplayDate(group.expires_at) })}</span>
              ) : null}
            </div>
          ) : null}
        </div>

        <div className="space-y-3">
          {scheduleInput}
          {actions ? (
            <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
              {actions}
            </div>
          ) : null}
        </div>
      </div>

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
