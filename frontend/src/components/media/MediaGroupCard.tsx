import { memo, useState, type ReactNode, type Ref } from "react";
import {
  Check,
  CheckCheck,
  Expand,
  Film,
  Forward,
  Images,
  Pencil,
} from "lucide-react";
import {
  CaptionEditor,
  type CaptionSavePayload,
} from "@/components/media/CaptionEditor";
import {
  extractMediaGroupTimestamp,
  formatBubbleClockTime,
} from "@/components/media/feed-dates";
import { HoverPreviewVideo } from "@/components/media/HoverPreviewVideo";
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
  onSaveCaption?: (payload: CaptionSavePayload) => void | Promise<void>;
  editingCaption?: boolean;
  onEditingCaptionChange?: (editing: boolean) => void;
  selectable?: boolean;
  selected?: boolean;
  selectionMode?: boolean;
  onToggleSelect?: (shiftKey: boolean) => void;
  focused?: boolean;
  cardRef?: Ref<HTMLElement>;
  lightboxOpen?: boolean;
  onLightboxOpenChange?: (open: boolean) => void;
}

export const MediaGroupCard = memo(function MediaGroupCard({
  group,
  actions,
  actionsColumns = 2,
  actionsClassName,
  scheduleInput,
  viewMode,
  density,
  className,
  onSaveCaption,
  editingCaption,
  onEditingCaptionChange,
  selectable = false,
  selected = false,
  selectionMode = false,
  onToggleSelect,
  focused = false,
  cardRef,
  lightboxOpen: controlledLightboxOpen,
  onLightboxOpenChange,
}: MediaGroupCardProps) {
  const { language, t } = useSession();
  const [activeIndex, setActiveIndex] = useState(0);
  const [uncontrolledLightboxOpen, setUncontrolledLightboxOpen] = useState(false);
  const [uncontrolledEditing, setUncontrolledEditing] = useState(false);

  const lightboxOpen =
    controlledLightboxOpen !== undefined
      ? controlledLightboxOpen
      : uncontrolledLightboxOpen;
  const setLightboxOpen = (next: boolean) => {
    if (controlledLightboxOpen === undefined) {
      setUncontrolledLightboxOpen(next);
    }
    onLightboxOpenChange?.(next);
  };

  const isEditingCaption =
    editingCaption !== undefined ? editingCaption : uncontrolledEditing;
  const setIsEditingCaption = (next: boolean) => {
    if (editingCaption === undefined) {
      setUncontrolledEditing(next);
    }
    onEditingCaptionChange?.(next);
  };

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
  const isPureImageMosaic =
    isChat &&
    items.length >= 2 &&
    items.every((item) => item.kind === "image");

  const hasTrashMeta = Boolean(group.trashed_at || group.expires_at);
  const hasBottomBody = Boolean(
    caption || hasTrashMeta || scheduleInput || isEditingCaption,
  );
  const hasTopHeader = Boolean(group.source || (shouldShowSubmitter && submitter));
  const showBubbleTail =
    isChat && (hasBottomBody || (items.length > 1 && !isPureImageMosaic));

  const peer = resolveMediaPeer(group.source ?? activeItem?.source, submitter);

  const submitterLabel = submitter
    ? submitter.is_admin && submitter.source
      ? `${submitter.source} (${t("admin")})`
      : submitter.user_id
        ? t("userId", { id: submitter.user_id })
        : submitter.source || t("unknown")
    : null;

  const countLabel = formatItemCount(group.count, language);
  const groupTimestamp = extractMediaGroupTimestamp(group);
  const shortTime = groupTimestamp
    ? formatBubbleClockTime(groupTimestamp.date)
    : null;
  const isCaptionlessMedia = !hasBottomBody;
  const isCaptionlessVideo =
    isCaptionlessMedia && !isPureImageMosaic && activeItem?.kind === "video";
  const isCaptionlessImage = isCaptionlessMedia && !isCaptionlessVideo;
  const isShortInlineCaption = Boolean(
    caption &&
      !isEditingCaption &&
      !hasTrashMeta &&
      !scheduleInput &&
      caption.length <= 42 &&
      !caption.includes("\n"),
  );

  const initialIncludeAttribution =
    group.include_attribution ?? items[0]?.include_attribution ?? true;

  const openLightboxAt = (index: number) => {
    setActiveIndex(index);
    setLightboxOpen(true);
  };

  const handleSaveCaption = async (payload: CaptionSavePayload) => {
    if (!onSaveCaption) {
      return;
    }
    await Promise.resolve(onSaveCaption(payload));
    setIsEditingCaption(false);
  };

  const renderSelectionCircle = () => {
    if (!selectable) {
      return null;
    }
    const alwaysShow = selectionMode || selected;
    return (
      <button
        type="button"
        data-testid="card-select-toggle"
        aria-label={selected ? t("deselectItem") : t("selectItem")}
        aria-pressed={selected}
        onClick={(event) => {
          event.stopPropagation();
          onToggleSelect?.(event.shiftKey);
        }}
        className={cn(
          "tap-pressable absolute top-2 left-2 z-20 inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-full border-2 border-white/95 transition-[transform,opacity,background-color] duration-150 ease-out",
          selected
            ? "scale-100 bg-[#3390EC] text-white opacity-100 shadow-[0_2px_6px_rgba(0,0,0,0.28)] dark:bg-[#8774E1]"
            : alwaysShow
              ? "scale-100 bg-black/32 text-transparent opacity-100 shadow-[0_1px_4px_rgba(0,0,0,0.28)] backdrop-blur-sm hover:bg-black/48"
              : "scale-95 bg-black/32 text-transparent opacity-0 shadow-[0_1px_4px_rgba(0,0,0,0.28)] backdrop-blur-sm group-hover/card:scale-100 group-hover/card:opacity-100 hover:bg-black/48 focus-visible:scale-100 focus-visible:opacity-100",
        )}
      >
        <Check
          className={cn(
            "h-3.5 w-3.5 stroke-[2.75] transition-[transform,opacity] duration-150 motion-reduce:transition-none",
            selected ? "scale-100 opacity-100" : "scale-50 opacity-0",
          )}
          aria-hidden="true"
        />
      </button>
    );
  };

  const renderEditTriggerInline = () => {
    if (!onSaveCaption || isEditingCaption) {
      return null;
    }
    return (
      <button
        type="button"
        data-testid="edit-caption-button"
        aria-label={t("editCaption")}
        title={t("editCaption")}
        onClick={(event) => {
          event.stopPropagation();
          setIsEditingCaption(true);
        }}
        className="tap-pressable inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-full text-text-secondary/80 transition-colors duration-150 hover:bg-black/[0.06] hover:text-tg-link dark:hover:bg-white/[0.1]"
      >
        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    );
  };

  const renderMosaic = () => {
    const visibleTiles = items.slice(0, 4);
    const overflowCount = Math.max(0, items.length - 4);
    const gridClass =
      items.length === 2
        ? "grid-cols-2 h-[250px] sm:h-[296px]"
        : "grid-cols-2 grid-rows-2 h-[296px] sm:h-[344px]";

    return (
      <div
        data-testid="tg-album-mosaic"
        data-mosaic-count={items.length}
        className={cn(
          "grid w-full gap-[2px] bg-[var(--tg-bubble)]",
          gridClass,
        )}
      >
        {visibleTiles.map((tile, idx) => {
          const isTallLeft = items.length === 3 && idx === 0;
          const isOverflowTile = idx === 3 && overflowCount > 0;

          return (
            <button
              key={tile.path}
              type="button"
              data-testid={`mosaic-tile-${idx}`}
              onClick={() => openLightboxAt(idx)}
              aria-label={`${t("openFullscreen")} (${idx + 1}/${items.length})`}
              title={tile.name}
              className={cn(
                "group/tile relative h-full w-full cursor-pointer overflow-hidden bg-black/[0.05] focus-visible:outline-none dark:bg-black/30",
                isTallLeft && "row-span-2",
              )}
            >
              {tile.url?.trim() ? (
                <img
                  src={tile.url}
                  alt={tile.caption || caption || tile.name}
                  loading="lazy"
                  decoding="async"
                  className="h-full w-full object-cover transition-transform duration-200 group-hover/tile:scale-[1.02] motion-reduce:transition-none"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center bg-surface-2 text-text-muted">
                  <Images className="h-6 w-6" aria-hidden="true" />
                </div>
              )}

              {isOverflowTile ? (
                <span
                  data-testid="mosaic-overflow-badge"
                  className="absolute inset-0 flex items-center justify-center bg-black/52 text-[22px] font-semibold tracking-tight text-white tabular-nums backdrop-blur-[4px]"
                >
                  +{overflowCount}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
    );
  };

  const bubbleContent = (
    <div
      className={cn(
        "tg-bubble !border-0 relative z-[2] flex flex-1 flex-col overflow-hidden shadow-[var(--tg-bubble-shadow)] transition-shadow duration-150",
        showBubbleTail
          ? "tg-bubble-with-tail !rounded-[15px] !rounded-bl-none"
          : "!rounded-[15px]",
        isHorizontal && "md:flex-row",
        focused
          ? "ring-2 ring-[#3390EC] dark:ring-[#8774E1]"
          : selected
            ? "ring-2 ring-[#3390EC]/80 dark:ring-[#8774E1]/80"
            : undefined,
      )}
    >
      {/* TOP Header INSIDE bubble ABOVE media (authentic Telegram Web A Forwarded / Submitter header) */}
      {hasTopHeader && !isHorizontal ? (
        <div className="px-3 py-1.5">
          <div
            className={cn(
              "space-y-0.5",
              group.source && "border-l-2 border-[var(--tg-link)]/70 pl-2",
            )}
          >
            {shouldShowSubmitter && submitter && submitterLabel ? (
              <div className="flex items-center gap-1.5 text-[13px] leading-[17px] font-semibold text-tg-link">
                <span className="truncate">
                  {submitter.is_suggestion
                    ? `${t("suggestions")} · ${submitterLabel}`
                    : submitterLabel}
                </span>
              </div>
            ) : null}

            {group.source ? (
              <div className="inline-flex max-w-full min-w-0 items-center gap-1 text-[13px] leading-[17px] font-semibold text-tg-link">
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
        </div>
      ) : null}

      {/* Flush edge-to-edge borderless media preview region */}
      <div
        className={cn(
          "flex flex-col bg-black/[0.04] dark:bg-black/30",
          !hasTopHeader && !isHorizontal && "rounded-t-[15px] overflow-hidden",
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
            {renderSelectionCircle()}

            {isPureImageMosaic ? (
              renderMosaic()
            ) : activeItem.kind === "image" ? (
              activeItem.url?.trim() ? (
                <button
                  type="button"
                  onClick={() => setLightboxOpen(true)}
                  aria-label={t("openFullscreen")}
                  title={activeItem.name}
                  className={cn(
                    "relative block w-full cursor-pointer focus-visible:outline-none",
                    isGrid || isHorizontal
                      ? "h-full"
                      : "bg-black/[0.06] dark:bg-black/25",
                  )}
                >
                  <img
                    src={activeItem.url}
                    alt={caption || activeItem.name}
                    loading="lazy"
                    decoding="async"
                    className={
                      isGrid || isHorizontal
                        ? "h-full w-full object-cover"
                        : "block h-auto max-h-[540px] w-full bg-black/[0.06] object-contain dark:bg-black/25"
                    }
                  />
                  <span
                    className={cn(
                      "pointer-events-none absolute top-2 inline-flex h-7 w-7 items-center justify-center rounded-full bg-black/55 text-white opacity-0 backdrop-blur-sm transition-opacity duration-150 group-hover:opacity-100",
                      selectable ? "left-10" : "left-2",
                    )}
                  >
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
                <HoverPreviewVideo
                  src={activeItem.url}
                  poster={activeItem.poster_url ?? undefined}
                  controls
                  preload={activeItem.poster_url ? "none" : "metadata"}
                  playsInline
                  title={activeItem.name}
                  className={
                    isGrid || isHorizontal
                      ? "h-full w-full object-contain"
                      : "block max-h-[540px] w-full bg-black object-contain"
                  }
                />
                <div
                  className={cn(
                    "absolute top-2 flex items-center gap-1.5",
                    selectable ? "left-10" : "left-2",
                  )}
                >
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
                  {isCaptionlessVideo && onSaveCaption && !isEditingCaption ? (
                    <button
                      type="button"
                      data-testid="edit-caption-button"
                      aria-label={t("editCaption")}
                      title={t("editCaption")}
                      onClick={(event) => {
                        event.stopPropagation();
                        setIsEditingCaption(true);
                      }}
                      className="tap-pressable inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-full bg-black/60 text-white backdrop-blur-sm hover:bg-black/80"
                    >
                      <Pencil className="h-3 w-3" aria-hidden="true" />
                    </button>
                  ) : null}
                </div>
              </div>
            )}

            {/* Top-right album counter for mixed/video carousels */}
            {isAlbum && !isPureImageMosaic ? (
              <div className="pointer-events-none absolute top-2 right-2 flex items-center gap-1.5">
                <span className="inline-flex items-center gap-1 rounded-full bg-black/48 px-2 py-0.5 text-[11px] leading-4 font-medium text-white tabular-nums backdrop-blur-sm">
                  <Images className="h-3 w-3" aria-hidden="true" />
                  <span>
                    {safeIndex + 1}/{items.length}
                  </span>
                </span>
              </div>
            ) : null}

            {/* Captionless image edit button bottom-left */}
            {isCaptionlessImage && onSaveCaption && !isEditingCaption ? (
              <button
                type="button"
                data-testid="edit-caption-button"
                aria-label={t("editCaption")}
                title={t("editCaption")}
                onClick={(event) => {
                  event.stopPropagation();
                  setIsEditingCaption(true);
                }}
                className="tap-pressable absolute bottom-2 left-2 z-20 inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-full bg-black/48 text-white/90 opacity-80 backdrop-blur-sm transition-[opacity,background-color] duration-150 group-hover/card:opacity-100 hover:bg-black/68 hover:text-white hover:opacity-100 focus-visible:opacity-100"
              >
                <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            ) : null}

            {/* Authentic Telegram Web A overlaid MessageMeta pill in bottom-right corner of captionless media */}
            {isCaptionlessMedia ? (
              <span
                data-testid="media-meta-overlay"
                className="pointer-events-none absolute right-2 bottom-2 z-10 inline-flex items-center gap-1 rounded-full bg-black/48 px-1.5 py-0.5 text-[11px] leading-[15px] font-medium text-white tabular-nums backdrop-blur-sm"
              >
                <span>{countLabel}</span>
                {shortTime ? (
                  <time
                    dateTime={groupTimestamp?.raw}
                    title={formatDisplayDate(groupTimestamp?.raw)}
                  >
                    {shortTime}
                  </time>
                ) : null}
                <CheckCheck aria-hidden="true" className="h-3 w-3 shrink-0" />
              </span>
            ) : null}
          </div>
        ) : null}

        {items.length > 1 && !isPureImageMosaic ? (
          <div className="flex items-center gap-1.5 overflow-x-auto border-t border-border/50 bg-black/[0.03] px-2.5 py-1.5 dark:bg-white/[0.04]">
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
                    "tap-pressable relative h-10 w-10 shrink-0 cursor-pointer overflow-hidden rounded-[10px] border-2 bg-surface-2",
                    isSelected
                      ? "border-[#3390EC] opacity-100 dark:border-[#8774E1]"
                      : "border-transparent opacity-65 hover:opacity-100",
                  )}
                >
                  {item.kind === "image" && item.url?.trim() ? (
                    <img
                      src={item.url}
                      alt=""
                      loading="lazy"
                      decoding="async"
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

      {/* Message Bubble Footer Body (only rendered when caption, editor, meta, scheduleInput, or list header exists) */}
      {hasBottomBody || (isHorizontal && hasTopHeader) ? (
        <div className="flex min-w-0 flex-1 flex-col justify-between gap-1 px-3 py-2">
          <div className="space-y-1.5">
            {isHorizontal && hasTopHeader ? (
              <div
                className={cn(
                  "flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] leading-[17px]",
                  group.source && "border-l-2 border-[var(--tg-link)]/70 pl-2",
                )}
              >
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

            {isEditingCaption && onSaveCaption ? (
              <CaptionEditor
                initialCaption={caption}
                initialIncludeAttribution={initialIncludeAttribution}
                showAttributionToggle={Boolean(submitter?.is_suggestion)}
                onSave={handleSaveCaption}
                onCancel={() => setIsEditingCaption(false)}
              />
            ) : isShortInlineCaption ? (
              <div className="flex flex-wrap items-end justify-between gap-x-2.5 gap-y-0.5">
                <p
                  className={cn(
                    "min-w-0 break-words text-[14.5px] leading-[1.35] text-text",
                    isGrid ? "line-clamp-3" : "whitespace-pre-line",
                  )}
                >
                  {caption}
                </p>
                <div
                  data-testid="media-meta-inline"
                  className="ml-auto inline-flex shrink-0 items-center gap-1 self-end text-[11px] leading-[15px] text-text-secondary tabular-nums"
                >
                  {renderEditTriggerInline()}
                  <span className="inline-flex items-center gap-1">
                    <span>{countLabel}</span>
                    {shortTime ? (
                      <time
                        dateTime={groupTimestamp?.raw}
                        title={formatDisplayDate(groupTimestamp?.raw)}
                      >
                        {shortTime}
                      </time>
                    ) : null}
                    <CheckCheck
                      aria-hidden="true"
                      className="h-3.5 w-3.5 shrink-0 text-tg-link/80"
                    />
                  </span>
                </div>
              </div>
            ) : caption ? (
              <p
                className={cn(
                  "break-words text-[14.5px] leading-[1.35] text-text",
                  isGrid ? "line-clamp-3" : "whitespace-pre-line",
                )}
              >
                {caption}
              </p>
            ) : null}

            {scheduleInput ? <div className="pt-0.5">{scheduleInput}</div> : null}
          </div>

          {/* Bottom-right Telegram message metadata stamp */}
          {!isShortInlineCaption ? (
            <div
              data-testid="media-meta-inline"
              className="mt-auto flex flex-wrap items-center justify-between gap-x-3 gap-y-1 pt-0.5 text-[11px] leading-[15px] text-text-secondary tabular-nums"
            >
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

              <div className="ml-auto inline-flex items-center gap-1.5 text-text-secondary">
                {renderEditTriggerInline()}
                <span className="inline-flex items-center gap-1">
                  <span>{countLabel}</span>
                  {shortTime ? (
                    <time
                      dateTime={groupTimestamp?.raw}
                      title={formatDisplayDate(groupTimestamp?.raw)}
                    >
                      {shortTime}
                    </time>
                  ) : null}
                  <CheckCheck
                    aria-hidden="true"
                    className="h-3.5 w-3.5 shrink-0 text-tg-link/80"
                  />
                </span>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );

  return (
    <article
      ref={cardRef}
      data-view-mode={isChat ? "chat" : "grid"}
      data-focused={focused ? "true" : undefined}
      data-selected={selected ? "true" : undefined}
      className={cn("tg-feed-card group/card flex flex-col", className)}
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

      {lightboxOpen ? (
        <MediaLightbox
          items={items}
          initialIndex={safeIndex}
          open={lightboxOpen}
          onOpenChange={setLightboxOpen}
          groupCaption={group.caption}
          groupSource={group.source}
        />
      ) : null}
    </article>
  );
});
