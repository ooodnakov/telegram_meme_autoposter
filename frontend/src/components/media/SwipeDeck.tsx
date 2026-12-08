import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import {
  animate,
  motion,
  useMotionValue,
  useReducedMotion,
  useTransform,
  type PanInfo,
} from "motion/react";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  CheckCheck,
  Clock,
  Expand,
  Film,
  Forward,
  Images,
  Layers,
  RefreshCw,
  Send,
  X,
} from "lucide-react";
import {
  extractMediaGroupTimestamp,
  formatBubbleClockTime,
} from "@/components/media/feed-dates";
import { MediaLightbox } from "@/components/media/MediaLightbox";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/PageState";
import {
  TelegramDatePill,
  TelegramInlineButton,
} from "@/components/ui/TelegramInlineKeyboard";
import type { MediaGroup } from "@/lib/api";
import { formatDisplayDate } from "@/lib/datetime";
import { formatItemCount } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { useSession } from "@/providers/SessionProvider";

export type SwipeAction = "ok" | "notok" | "push" | "schedule";

export interface SwipeDeckProps {
  groups: ReadonlyArray<MediaGroup>;
  totalItems?: number;
  onAction: (group: MediaGroup, action: SwipeAction) => void | Promise<void>;
  emptyTitle: string;
  emptyDescription?: string;
  emptyAction?: ReactNode;
  isRefreshing?: boolean;
  onRefresh?: () => void;
}

interface ExitingCardSnapshot {
  id: number;
  action: SwipeAction;
  previewUrl?: string;
  kind: "image" | "video";
  startX: number;
  startY: number;
  startRotate: number;
}

const EXIT_ANIMATION_DURATION_S = 0.15;
const EXIT_CLEANUP_FALLBACK_MS = 220;
const MAX_EXITING_CARDS = 3;

const SWIPE_OFFSET_THRESHOLD = 110;
const SWIPE_VELOCITY_THRESHOLD = 420;
const DRAG_CLICK_GUARD_PX = 8;
const DRAG_CLICK_GUARD_MS = 250;

function getGroupKey(group: MediaGroup | undefined): string {
  if (!group) {
    return "";
  }
  return group.group_id || group.items.map((item) => item.path).join("|");
}

function resolveSwipeFromPan(
  offset: { x: number; y: number },
  velocity: { x: number; y: number },
): SwipeAction | null {
  const absX = Math.abs(offset.x);
  const absY = Math.abs(offset.y);
  const velX = Math.abs(velocity.x);
  const velY = Math.abs(velocity.y);

  const isHorizontal = absX === 0 && absY === 0 ? velX >= velY : absX >= absY;

  if (isHorizontal) {
    if (absX >= SWIPE_OFFSET_THRESHOLD || velX > SWIPE_VELOCITY_THRESHOLD) {
      const dir = offset.x !== 0 ? offset.x : velocity.x;
      return dir > 0 ? "ok" : "notok";
    }
    return null;
  }

  if (absY >= SWIPE_OFFSET_THRESHOLD || velY > SWIPE_VELOCITY_THRESHOLD) {
    const dir = offset.y !== 0 ? offset.y : velocity.y;
    return dir < 0 ? "push" : "schedule";
  }
  return null;
}

function getExitTarget(action: SwipeAction): {
  x: number;
  y: number;
  rotate: number;
} {
  switch (action) {
    case "ok":
      return { x: 420, y: 0, rotate: 12 };
    case "notok":
      return { x: -420, y: 0, rotate: -12 };
    case "push":
      return { x: 0, y: -360, rotate: 0 };
    case "schedule":
      return { x: 0, y: 360, rotate: 0 };
  }
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tagName = target.tagName;
  if (tagName === "INPUT" || tagName === "TEXTAREA" || tagName === "SELECT") {
    return true;
  }
  if (target.isContentEditable) {
    return true;
  }
  return Boolean(
    target.closest('[contenteditable="true"], [role="textbox"], [role="combobox"]'),
  );
}

function isInteractiveActivationTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  return Boolean(
    target.closest(
      'button, a[href], [role="button"], [role="tab"], [role="menuitem"], [role="option"]',
    ),
  );
}

function hasOpenModalDialog(): boolean {
  if (typeof document === "undefined") {
    return false;
  }
  return Boolean(
    document.querySelector('[role="dialog"], [role="alertdialog"]'),
  );
}

export function SwipeDeck({
  groups,
  totalItems,
  onAction,
  emptyTitle,
  emptyDescription,
  emptyAction,
  isRefreshing = false,
  onRefresh,
}: SwipeDeckProps) {
  const { language, t } = useSession();
  const shouldReduceMotion = useReducedMotion() ?? false;

  const activeGroup = groups[0];
  const nextGroup = groups[1];
  const activeGroupKey = getGroupKey(activeGroup);

  const [activeItemIndex, setActiveItemIndex] = useState(0);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [exitingCards, setExitingCards] = useState<ExitingCardSnapshot[]>([]);

  const exitIdRef = useRef(0);
  const exitTimersRef = useRef<Map<number, number>>(new Map());

  const isDraggingRef = useRef(false);
  const didDragRef = useRef(false);
  const cancelledPointerRef = useRef(false);
  const lastDragEndedAtRef = useRef(0);
  const pointerStartRef = useRef<{ x: number; y: number } | null>(null);

  const x = useMotionValue(0);
  const y = useMotionValue(0);

  const rotate = useTransform(
    x,
    [-240, 0, 240],
    shouldReduceMotion ? [0, 0, 0] : [-10, 0, 10],
  );

  const dragProgress = useTransform([x, y], ([lx, ly]: number[]) =>
    Math.min(1, Math.hypot(lx, ly) / 140),
  );
  const nextCardScale = useTransform(
    dragProgress,
    [0, 1],
    shouldReduceMotion ? [0.98, 0.98] : [0.955, 0.99],
  );
  const nextCardY = useTransform(
    dragProgress,
    [0, 1],
    shouldReduceMotion ? [8, 8] : [12, 4],
  );
  const nextCardOpacity = useTransform(dragProgress, [0, 1], [0.65, 0.95]);

  const rightBadgeOpacity = useTransform([x, y], ([lx, ly]: number[]) =>
    Math.abs(lx) >= Math.abs(ly) && lx > 20
      ? Math.min(1, (lx - 20) / 90)
      : 0,
  );
  const leftBadgeOpacity = useTransform([x, y], ([lx, ly]: number[]) =>
    Math.abs(lx) >= Math.abs(ly) && lx < -20
      ? Math.min(1, (-lx - 20) / 90)
      : 0,
  );
  const upBadgeOpacity = useTransform([x, y], ([lx, ly]: number[]) =>
    Math.abs(ly) > Math.abs(lx) && ly < -20
      ? Math.min(1, (-ly - 20) / 90)
      : 0,
  );
  const downBadgeOpacity = useTransform([x, y], ([lx, ly]: number[]) =>
    Math.abs(ly) > Math.abs(lx) && ly > 20
      ? Math.min(1, (ly - 20) / 90)
      : 0,
  );

  const resetCardPosition = useCallback(
    (instant = false) => {
      x.stop();
      y.stop();
      if (instant || shouldReduceMotion) {
        x.set(0);
        y.set(0);
        return;
      }
      void animate(x, 0, {
        type: "spring",
        stiffness: 460,
        damping: 34,
        mass: 0.8,
      });
      void animate(y, 0, {
        type: "spring",
        stiffness: 460,
        damping: 34,
        mass: 0.8,
      });
    },
    [shouldReduceMotion, x, y],
  );

  const removeExitingCard = useCallback((id: number) => {
    const timer = exitTimersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      exitTimersRef.current.delete(id);
    }
    setExitingCards((current) =>
      current.some((card) => card.id === id)
        ? current.filter((card) => card.id !== id)
        : current,
    );
  }, []);

  useEffect(() => {
    const timers = exitTimersRef.current;
    return () => {
      for (const timer of timers.values()) {
        window.clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  // Reset card state cleanly whenever the top card changes (advancement or source tab switch)
  useEffect(() => {
    setActiveItemIndex(0);
    setLightboxOpen(false);
    isDraggingRef.current = false;
    didDragRef.current = false;
    cancelledPointerRef.current = false;
    x.stop();
    y.stop();
    x.set(0);
    y.set(0);
  }, [activeGroupKey, x, y]);

  // Preload upcoming card preview images for snappy card transitions
  useEffect(() => {
    if (typeof Image === "undefined") {
      return;
    }
    const upcoming = groups.slice(1, 4);
    upcoming.forEach((group) => {
      const preview = group.items.find((item) => item.kind === "image");
      if (preview?.url) {
        const img = new Image();
        img.src = preview.url;
      }
    });
  }, [groups]);

  const triggerAction = useCallback(
    (action: SwipeAction, source: "drag" | "button" | "keyboard") => {
      if (!activeGroup) {
        return;
      }

      const groupToModerate = activeGroup;
      const startX = source === "drag" ? x.get() : 0;
      const startY = source === "drag" ? y.get() : 0;

      // Reset active card coordinates immediately so the next card appears cleanly centered at 0ms
      x.stop();
      y.stop();
      x.set(0);
      y.set(0);
      isDraggingRef.current = false;
      didDragRef.current = false;
      cancelledPointerRef.current = false;
      pointerStartRef.current = null;

      if (source !== "keyboard" && !shouldReduceMotion) {
        const previewItem =
          groupToModerate.items.find((item) => item.kind === "image") ??
          groupToModerate.items[0];
        const ghostId = ++exitIdRef.current;
        const startRotate = Math.max(-10, Math.min(10, (startX / 240) * 10));
        const ghost: ExitingCardSnapshot = {
          id: ghostId,
          action,
          previewUrl:
            previewItem?.kind === "image" && previewItem.url?.trim()
              ? previewItem.url
              : undefined,
          kind: previewItem?.kind ?? "image",
          startX,
          startY,
          startRotate,
        };

        setExitingCards((current) => {
          const next = [...current, ghost];
          if (next.length > MAX_EXITING_CARDS) {
            const dropped = next.shift();
            if (dropped) {
              const droppedTimer = exitTimersRef.current.get(dropped.id);
              if (droppedTimer !== undefined) {
                window.clearTimeout(droppedTimer);
                exitTimersRef.current.delete(dropped.id);
              }
            }
          }
          return next;
        });

        const cleanupTimer = window.setTimeout(() => {
          removeExitingCard(ghostId);
        }, EXIT_CLEANUP_FALLBACK_MS);
        exitTimersRef.current.set(ghostId, cleanupTimer);
      }

      // Fire optimistic moderation immediately without blocking the next card
      void Promise.resolve(onAction(groupToModerate, action)).catch(() => undefined);
    },
    [activeGroup, onAction, removeExitingCard, shouldReduceMotion, x, y],
  );

  // Instant keyboard shortcuts (zero animation delay, ignored in inputs/dialogs)
  useEffect(() => {
    if (!activeGroup) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        event.repeat ||
        lightboxOpen ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        isEditableTarget(event.target) ||
        hasOpenModalDialog()
      ) {
        return;
      }

      const targetEl = event.target instanceof HTMLElement ? event.target : null;
      const inTabList = Boolean(targetEl?.closest('[role="tablist"]'));

      if (event.key === "ArrowLeft" && !inTabList) {
        event.preventDefault();
        triggerAction("notok", "keyboard");
      } else if (event.key === "ArrowRight" && !inTabList) {
        event.preventDefault();
        triggerAction("ok", "keyboard");
      } else if (event.key === "ArrowUp" && !inTabList) {
        event.preventDefault();
        triggerAction("push", "keyboard");
      } else if (event.key === "ArrowDown" && !inTabList) {
        event.preventDefault();
        triggerAction("schedule", "keyboard");
      } else if (
        (event.key === " " || event.key === "Enter") &&
        !isInteractiveActivationTarget(event.target)
      ) {
        event.preventDefault();
        setLightboxOpen(true);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [activeGroup, lightboxOpen, triggerAction]);

  const handleCardPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    cancelledPointerRef.current = false;
    didDragRef.current = false;
    pointerStartRef.current = { x: event.clientX, y: event.clientY };
  };

  const handleCardPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!pointerStartRef.current) {
      return;
    }
    const dx = event.clientX - pointerStartRef.current.x;
    const dy = event.clientY - pointerStartRef.current.y;
    if (Math.hypot(dx, dy) > DRAG_CLICK_GUARD_PX) {
      didDragRef.current = true;
    }
  };

  const handleCardPointerUp = () => {
    pointerStartRef.current = null;
  };

  const handleCardPointerCancel = () => {
    pointerStartRef.current = null;
    cancelledPointerRef.current = true;
    isDraggingRef.current = false;
    didDragRef.current = true;
    lastDragEndedAtRef.current = Date.now();
    resetCardPosition(false);
  };

  const handleDragStart = () => {
    if (cancelledPointerRef.current) {
      return;
    }
    isDraggingRef.current = true;
    didDragRef.current = true;
  };

  const handleDragEnd = (
    _event: MouseEvent | TouchEvent | PointerEvent,
    info: PanInfo,
  ) => {
    isDraggingRef.current = false;
    pointerStartRef.current = null;
    lastDragEndedAtRef.current = Date.now();

    if (cancelledPointerRef.current) {
      cancelledPointerRef.current = false;
      resetCardPosition(false);
      return;
    }

    const action = resolveSwipeFromPan(info.offset, info.velocity);
    if (action) {
      triggerAction(action, "drag");
    } else {
      resetCardPosition(false);
    }
  };

  const openLightboxIfNotDragged = () => {
    if (
      isDraggingRef.current ||
      didDragRef.current ||
      Date.now() - lastDragEndedAtRef.current < DRAG_CLICK_GUARD_MS
    ) {
      didDragRef.current = false;
      return;
    }
    setLightboxOpen(true);
  };

  const activeItems = activeGroup?.items ?? [];
  const safeItemIndex = Math.min(
    activeItemIndex,
    Math.max(0, activeItems.length - 1),
  );
  const activeItem = activeItems[safeItemIndex] ?? activeItems[0];

  const nextPreviewItem = useMemo(
    () =>
      nextGroup?.items.find((item) => item.kind === "image") ??
      nextGroup?.items[0] ??
      null,
    [nextGroup],
  );

  if (!activeGroup) {
    return (
      <div className="mx-auto w-full max-w-2xl">
        <EmptyState
          title={emptyTitle}
          description={emptyDescription}
          className="shadow-[var(--tg-bubble-shadow)]"
          action={
            emptyAction ??
            (onRefresh ? (
              <Button
                variant="secondary"
                size="sm"
                disabled={isRefreshing}
                onClick={onRefresh}
              >
                <RefreshCw
                  className={cn(
                    "h-4 w-4",
                    isRefreshing && "animate-spin motion-reduce:animate-none",
                  )}
                />
                <span>{t("refresh")}</span>
              </Button>
            ) : undefined)
          }
        />
      </div>
    );
  }

  const caption = (
    activeGroup.caption ||
    activeItem?.caption ||
    activeItems[0]?.caption ||
    ""
  ).trim();
  const activeTimestamp = extractMediaGroupTimestamp(activeGroup);
  const shortTime = activeTimestamp
    ? formatBubbleClockTime(activeTimestamp.date)
    : null;
  const countLabel = formatItemCount(activeGroup.count, language);
  const isShortInlineCaption = Boolean(
    caption && caption.length <= 42 && !caption.includes("\n"),
  );
  const submitter = activeGroup.submitter;
  const shouldShowSubmitter = Boolean(
    submitter &&
      (submitter.is_suggestion || submitter.is_admin || submitter.user_id),
  );
  const remainingCount = totalItems ?? groups.length;
  const hasBubbleHeader = Boolean(
    activeGroup.source || (shouldShowSubmitter && submitter),
  );

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-2.5 pb-1 lg:gap-3.5 lg:pb-2">
      {/* Floating Telegram pill status strip over wallpaper */}
      <div className="flex items-center justify-between gap-2">
        <TelegramDatePill inline className="min-w-0 max-w-[75%] truncate">
          <span className="truncate">{t("swipeHelp")}</span>
        </TelegramDatePill>
        <TelegramDatePill inline className="shrink-0 tabular-nums">
          {formatItemCount(remainingCount, language)}
        </TelegramDatePill>
      </div>

      {/* Stacked Telegram Media Message Bubble arena */}
      <div className="relative select-none">
        {/* Stacked preview bubble behind active bubble for depth */}
        {nextGroup ? (
          <motion.div
            aria-hidden="true"
            style={{
              scale: nextCardScale,
              y: nextCardY,
              opacity: nextCardOpacity,
            }}
            className="tg-bubble !border-0 pointer-events-none absolute inset-x-2 top-0 bottom-0 z-0 overflow-hidden !rounded-[15px]"
          >
            <div className="flex h-full flex-col">
              <div className="relative h-[clamp(220px,42dvh,380px)] w-full overflow-hidden bg-black/[0.05] dark:bg-black/30 lg:h-[min(54vh,500px)]">
                {nextPreviewItem?.kind === "image" && nextPreviewItem.url?.trim() ? (
                  <img
                    src={nextPreviewItem.url}
                    alt=""
                    className="h-full w-full object-contain opacity-80"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-text-muted">
                    {nextPreviewItem?.kind === "image" ? (
                      <Images className="h-8 w-8" />
                    ) : (
                      <Film className="h-8 w-8" />
                    )}
                  </div>
                )}
              </div>
              <div className="flex-1 bg-tg-bubble px-4 py-3" />
            </div>
          </motion.div>
        ) : null}

        {/* Draggable active Telegram Media Message Bubble */}
        <motion.div
          key={activeGroupKey}
          data-testid="swipe-active-card"
          data-busy="false"
          drag={!lightboxOpen}
          dragMomentum={false}
          dragElastic={0.85}
          style={{ x, y, rotate }}
          onPointerDown={handleCardPointerDown}
          onPointerMove={handleCardPointerMove}
          onPointerUp={handleCardPointerUp}
          onPointerCancel={handleCardPointerCancel}
          onDragStart={handleDragStart}
          onDragEnd={handleDragEnd}
          className="tg-bubble !border-0 relative z-10 flex cursor-grab flex-col overflow-hidden !rounded-[15px] text-text touch-none active:cursor-grabbing"
        >
          {/* Authentic Telegram Web A forwarded / suggestion header */}
          {hasBubbleHeader ? (
            <div className="px-3 py-1.5">
              <div
                className={cn(
                  "flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px] leading-[17px]",
                  activeGroup.source &&
                    "border-l-2 border-[var(--tg-link)]/70 pl-2",
                )}
              >
                {activeGroup.source ? (
                  <span className="inline-flex min-w-0 max-w-full items-center gap-1 font-semibold text-tg-link">
                    <Forward className="h-3.5 w-3.5 shrink-0 opacity-85" />
                    <span className="truncate">
                      {t("forwardedFrom", { source: activeGroup.source })}
                    </span>
                  </span>
                ) : null}
                {shouldShowSubmitter && submitter ? (
                  <span className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-tg-link">
                    {t("suggestedBy")}:{" "}
                    {submitter.is_admin && submitter.source
                      ? `${submitter.source} (${t("admin")})`
                      : submitter.user_id
                        ? t("userId", { id: submitter.user_id })
                        : submitter.source || t("unknown")}
                  </span>
                ) : null}
              </div>
            </div>
          ) : null}

          {/* Flush edge-to-edge media viewport */}
          <div className="relative h-[clamp(220px,42dvh,380px)] w-full overflow-hidden bg-black/[0.05] dark:bg-black/30 lg:h-[min(54vh,500px)]">
            {activeItem ? (
              activeItem.kind === "image" ? (
                activeItem.url?.trim() ? (
                  <button
                    type="button"
                    onClick={openLightboxIfNotDragged}
                    aria-label={t("openFullscreen")}
                    className="relative block h-full w-full cursor-pointer focus-visible:outline-none"
                  >
                    <img
                      src={activeItem.url}
                      alt={caption || activeItem.name}
                      draggable={false}
                      decoding="async"
                      fetchPriority="high"
                      className="h-full w-full object-contain select-none"
                    />
                  </button>
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-text-muted">
                    <Images className="h-8 w-8" />
                  </div>
                )
              ) : (
                <div
                  className="relative h-full w-full bg-black"
                  onPointerDown={(event) => event.stopPropagation()}
                >
                  <video
                    src={activeItem.url}
                    poster={activeItem.poster_url ?? undefined}
                    controls
                    preload={activeItem.poster_url ? "none" : "metadata"}
                    playsInline
                    className="h-full w-full object-contain"
                  />
                </div>
              )
            ) : null}

            {/* Top-left fullscreen button (never initiates card drag) */}
            <button
              type="button"
              onPointerDown={(event) => event.stopPropagation()}
              onClick={() => setLightboxOpen(true)}
              aria-label={t("preview")}
              className="tap-pressable absolute top-2.5 left-2.5 z-20 inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full bg-black/60 text-white backdrop-blur-sm hover:bg-black/75"
            >
              <Expand className="h-4 w-4" />
            </button>

            {/* Top-right album counter */}
            {activeItems.length > 1 ? (
              <span className="pointer-events-none absolute top-2.5 right-2.5 z-20 inline-flex items-center gap-1 rounded-full bg-black/48 px-2 py-0.5 text-xs font-medium text-white tabular-nums backdrop-blur-sm">
                <Images className="h-3.5 w-3.5" />
                <span>
                  {safeItemIndex + 1} / {activeItems.length}
                </span>
              </span>
            ) : null}

            {/* Authentic Telegram Web A overlaid MessageMeta pill for captionless swipe cards */}
            {!caption ? (
              <span
                data-testid="swipe-media-meta-overlay"
                className="pointer-events-none absolute right-2 bottom-2 z-20 inline-flex items-center gap-1 rounded-full bg-black/48 px-1.5 py-0.5 text-[11px] leading-[15px] font-medium text-white tabular-nums backdrop-blur-sm"
              >
                <span>{countLabel}</span>
                {shortTime ? (
                  <time
                    dateTime={activeTimestamp?.raw}
                    title={formatDisplayDate(activeTimestamp?.raw)}
                  >
                    {shortTime}
                  </time>
                ) : null}
                <CheckCheck aria-hidden="true" className="h-3 w-3 shrink-0" />
              </span>
            ) : null}

            {/* Directional Telegram-colored swipe intent overlays */}
            <motion.div
              aria-hidden="true"
              style={{ opacity: rightBadgeOpacity }}
              className="pointer-events-none absolute top-4 left-14 z-20 inline-flex items-center gap-1.5 rounded-[12px] bg-success-solid px-3 py-1.5 text-sm font-semibold text-success-fg shadow-md"
            >
              <Layers className="h-4 w-4" />
              <span>{t("sendToBatch")}</span>
            </motion.div>

            <motion.div
              aria-hidden="true"
              style={{ opacity: leftBadgeOpacity }}
              className="pointer-events-none absolute top-4 right-4 z-20 inline-flex items-center gap-1.5 rounded-[12px] bg-danger-solid px-3 py-1.5 text-sm font-semibold text-danger-fg shadow-md"
            >
              <X className="h-4 w-4" />
              <span>{t("reject")}</span>
            </motion.div>

            <motion.div
              aria-hidden="true"
              style={{ opacity: upBadgeOpacity }}
              className="pointer-events-none absolute top-4 left-1/2 z-20 inline-flex -translate-x-1/2 items-center gap-1.5 rounded-[12px] bg-[#2478d6] px-3 py-1.5 text-sm font-semibold text-white shadow-md dark:bg-[#766ac8]"
            >
              <Send className="h-4 w-4" />
              <span>{t("pushNow")}</span>
            </motion.div>

            <motion.div
              aria-hidden="true"
              style={{ opacity: downBadgeOpacity }}
              className="pointer-events-none absolute bottom-4 left-1/2 z-20 inline-flex -translate-x-1/2 items-center gap-1.5 rounded-[12px] bg-[#5c4ac7] px-3 py-1.5 text-sm font-semibold text-white shadow-md dark:bg-[#766ac8]"
            >
              <Clock className="h-4 w-4" />
              <span>{t("schedule")}</span>
            </motion.div>
          </div>

          {/* Scrollable album filmstrip showing ALL items (1..10+, never capped) */}
          {activeItems.length > 1 ? (
            <div
              data-testid="swipe-album-filmstrip"
              onPointerDown={(event) => event.stopPropagation()}
              className="flex items-center gap-1.5 overflow-x-auto border-t border-border bg-surface-2/80 px-3 py-1.5 dark:bg-[#191919]/85"
            >
              {activeItems.map((item, idx) => {
                const isSelected = idx === safeItemIndex;
                return (
                  <button
                    key={item.path}
                    type="button"
                    onClick={() => setActiveItemIndex(idx)}
                    aria-label={`${item.name} (${idx + 1}/${activeItems.length})`}
                    aria-pressed={isSelected}
                    className={cn(
                      "tap-pressable relative h-10 w-10 shrink-0 cursor-pointer overflow-hidden rounded-[8px] border-2 bg-surface-2",
                      isSelected
                        ? "border-[#3390EC] opacity-100 dark:border-[#8774E1]"
                        : "border-transparent opacity-65 hover:opacity-100",
                    )}
                  >
                    {item.kind === "image" && item.url?.trim() ? (
                      <img
                        src={item.url}
                        alt=""
                        draggable={false}
                        loading="lazy"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-text-secondary">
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

          {/* Telegram message caption & bottom-right stamp (omitted when captionless; meta overlays media directly) */}
          {caption ? (
            <div className="px-3 py-2">
              {isShortInlineCaption ? (
                <div className="flex flex-wrap items-end justify-between gap-x-2.5 gap-y-0.5">
                  <p className="min-w-0 line-clamp-2 break-words text-[14px] leading-[1.35] text-text sm:line-clamp-3 sm:text-[14.5px]">
                    {caption}
                  </p>
                  <span
                    data-testid="swipe-media-meta-inline"
                    className="ml-auto inline-flex shrink-0 items-center gap-1 self-end text-[11px] leading-[15px] text-text-secondary tabular-nums"
                  >
                    <span>{countLabel}</span>
                    {shortTime ? (
                      <time
                        dateTime={activeTimestamp?.raw}
                        title={formatDisplayDate(activeTimestamp?.raw)}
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
              ) : (
                <div className="space-y-1">
                  <p className="line-clamp-2 break-words text-[14px] leading-[1.35] text-text sm:line-clamp-3 sm:text-[14.5px]">
                    {caption}
                  </p>
                  <div
                    data-testid="swipe-media-meta-inline"
                    className="flex items-center justify-end gap-1 text-[11px] leading-[15px] text-text-secondary tabular-nums"
                  >
                    <span>{countLabel}</span>
                    {shortTime ? (
                      <time
                        dateTime={activeTimestamp?.raw}
                        title={formatDisplayDate(activeTimestamp?.raw)}
                      >
                        {shortTime}
                      </time>
                    ) : null}
                    <CheckCheck
                      aria-hidden="true"
                      className="h-3.5 w-3.5 shrink-0 text-tg-link/80"
                    />
                  </div>
                </div>
              )}
            </div>
          ) : null}
        </motion.div>

        {/* Non-blocking fly-out visual ghosts so swipes animate ~150ms without delaying the next card */}
        {exitingCards.map((ghost) => {
          const target = getExitTarget(ghost.action);
          return (
            <motion.div
              key={ghost.id}
              aria-hidden="true"
              initial={{
                x: ghost.startX,
                y: ghost.startY,
                rotate: ghost.startRotate,
                opacity: 1,
              }}
              animate={{
                x: target.x,
                y: target.y,
                rotate: target.rotate,
                opacity: 0,
              }}
              transition={{
                duration: EXIT_ANIMATION_DURATION_S,
                ease: [0.23, 1, 0.32, 1],
              }}
              onAnimationComplete={() => removeExitingCard(ghost.id)}
              className="tg-bubble !border-0 pointer-events-none absolute inset-0 z-20 flex flex-col overflow-hidden !rounded-[15px]"
            >
              <div className="relative h-[clamp(220px,42dvh,380px)] w-full overflow-hidden bg-black/[0.05] dark:bg-black/30 lg:h-[min(54vh,500px)]">
                {ghost.previewUrl ? (
                  <img
                    src={ghost.previewUrl}
                    alt=""
                    className="h-full w-full object-contain"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-text-muted">
                    {ghost.kind === "image" ? (
                      <Images className="h-8 w-8" />
                    ) : (
                      <Film className="h-8 w-8" />
                    )}
                  </div>
                )}

                <span
                  className={cn(
                    "absolute top-4 inline-flex h-9 w-9 items-center justify-center rounded-[12px] shadow-md",
                    ghost.action === "ok" &&
                      "left-4 bg-success-solid text-success-fg",
                    ghost.action === "notok" &&
                      "right-4 bg-danger-solid text-danger-fg",
                    ghost.action === "push" &&
                      "left-1/2 -translate-x-1/2 bg-[#2478d6] text-white dark:bg-[#766ac8]",
                    ghost.action === "schedule" &&
                      "top-auto bottom-4 left-1/2 -translate-x-1/2 bg-[#5c4ac7] text-white dark:bg-[#766ac8]",
                  )}
                >
                  {ghost.action === "ok" ? (
                    <Layers className="h-4 w-4" />
                  ) : ghost.action === "notok" ? (
                    <X className="h-4 w-4" />
                  ) : ghost.action === "push" ? (
                    <Send className="h-4 w-4" />
                  ) : (
                    <Clock className="h-4 w-4" />
                  )}
                </span>
              </div>
              <div className="flex-1 bg-tg-bubble px-4 py-3" />
            </motion.div>
          );
        })}
      </div>

      {/* Frosted Telegram floating action controls OUTSIDE the bubble */}
      <div
        data-testid="swipe-action-dock"
        className="grid grid-cols-2 gap-1.5 pt-0.5 sm:grid-cols-4"
      >
        <TelegramInlineButton
          tone="danger"
          onClick={() => triggerAction("notok", "button")}
          className="h-10 justify-between !rounded-[12px] px-3 text-[13.5px] font-semibold sm:justify-center"
        >
          <span className="inline-flex min-w-0 items-center gap-1.5">
            <X />
            <span className="truncate">{t("reject")}</span>
          </span>
          <ArrowLeft aria-hidden="true" className="!size-3.5 opacity-70 sm:hidden" />
        </TelegramInlineButton>

        <TelegramInlineButton
          tone="scheduled"
          onClick={() => triggerAction("schedule", "button")}
          className="h-10 justify-between !rounded-[12px] px-3 text-[13.5px] font-semibold sm:justify-center"
        >
          <span className="inline-flex min-w-0 items-center gap-1.5">
            <Clock />
            <span className="truncate">{t("schedule")}</span>
          </span>
          <ArrowDown aria-hidden="true" className="!size-3.5 opacity-70 sm:hidden" />
        </TelegramInlineButton>

        <TelegramInlineButton
          tone="accent"
          externalGlyph
          onClick={() => triggerAction("push", "button")}
          className="h-10 justify-between !rounded-[12px] px-3 text-[13.5px] font-semibold sm:justify-center"
        >
          <span className="inline-flex min-w-0 items-center gap-1.5">
            <Send />
            <span className="truncate">{t("pushNow")}</span>
          </span>
          <ArrowUp aria-hidden="true" className="!size-3.5 opacity-70 sm:hidden" />
        </TelegramInlineButton>

        <TelegramInlineButton
          tone="success"
          onClick={() => triggerAction("ok", "button")}
          className="h-10 justify-between !rounded-[12px] px-3 text-[13.5px] font-semibold sm:justify-center"
        >
          <span className="inline-flex min-w-0 items-center gap-1.5">
            <Layers />
            <span className="truncate">{t("sendToBatch")}</span>
          </span>
          <ArrowRight aria-hidden="true" className="!size-3.5 opacity-70 sm:hidden" />
        </TelegramInlineButton>
      </div>

      {/* Subtle frosted desktop keyboard shortcut pill over wallpaper */}
      <div className="hidden justify-center sm:flex">
        <div className="inline-flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 rounded-full border border-white/12 bg-[#202020]/84 px-4 py-1.5 text-xs text-white/85 shadow-[0_4px_16px_rgba(0,0,0,0.22)] backdrop-blur-md dark:bg-black/80">
          <span className="inline-flex items-center gap-1.5">
            <kbd className="rounded-[6px] border border-white/18 bg-white/12 px-1.5 py-0.5 font-mono text-[11px] font-medium text-white">
              ←
            </kbd>
            <span>{t("reject")}</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <kbd className="rounded-[6px] border border-white/18 bg-white/12 px-1.5 py-0.5 font-mono text-[11px] font-medium text-white">
              →
            </kbd>
            <span>{t("sendToBatch")}</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <kbd className="rounded-[6px] border border-white/18 bg-white/12 px-1.5 py-0.5 font-mono text-[11px] font-medium text-white">
              ↑
            </kbd>
            <span>{t("pushNow")}</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <kbd className="rounded-[6px] border border-white/18 bg-white/12 px-1.5 py-0.5 font-mono text-[11px] font-medium text-white">
              ↓
            </kbd>
            <span>{t("schedule")}</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <kbd className="rounded-[6px] border border-white/18 bg-white/12 px-1.5 py-0.5 font-mono text-[11px] font-medium text-white">
              Space
            </kbd>
            <span>{t("preview")}</span>
          </span>
        </div>
      </div>

      <MediaLightbox
        items={activeItems}
        initialIndex={safeItemIndex}
        open={lightboxOpen}
        onOpenChange={setLightboxOpen}
        groupCaption={activeGroup.caption}
        groupSource={activeGroup.source}
      />
    </div>
  );
}
