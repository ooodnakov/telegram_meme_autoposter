import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
} from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import {
  ArrowDown,
  ArrowUp,
  Clock3,
  Expand,
  Film,
  Forward,
  GripVertical,
  Images,
  Pause,
  Pencil,
  Play,
  RefreshCw,
  RotateCcw,
  Save,
} from "lucide-react";
import {
  CaptionEditor,
  type CaptionSavePayload,
} from "@/components/media/CaptionEditor";
import { HoverPreviewVideo } from "@/components/media/HoverPreviewVideo";
import { MediaLightbox } from "@/components/media/MediaLightbox";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { DateTimePicker } from "@/components/ui/DateTimePicker";
import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/PageState";
import { Pagination } from "@/components/ui/Pagination";
import { TelegramAvatar } from "@/components/ui/TelegramAvatar";
import {
  TelegramBubbleTail,
  TelegramDatePill,
  TelegramInlineButton,
  TelegramInlineKeyboard,
} from "@/components/ui/TelegramInlineKeyboard";
import {
  api,
  type MediaAsset,
  type PaginatedResponse,
  type QueueItem,
  type QueuePauseUpdatePayload,
} from "@/lib/api";
import {
  formatDisplayDate,
  getLocalTimeZoneLabel,
  normalizeScheduledAtForApi,
  parseDateTimeValue,
} from "@/lib/datetime";
import {
  formatItemCount,
  type SupportedLanguage,
  type TranslationKey,
} from "@/lib/i18n";
import {
  formatQueueItemToastPayload,
  getVisibleQueueItems,
  runOptimisticCaptionUpdate,
  runOptimisticQueueRemoval,
  runOptimisticQueueReschedule,
  useOptimisticModeration,
} from "@/lib/optimistic-moderation";
import { resolveMediaPeer } from "@/lib/telegram-peer";
import { tgToast } from "@/lib/telegram-toast";
import { cn } from "@/lib/utils";
import { useSession } from "@/providers/SessionProvider";
import { queueRoute } from "@/router";

function formatRelativeTime(
  value: string,
  language: SupportedLanguage,
): { label: string; isOverdue: boolean } | null {
  const parsed = parseDateTimeValue(value);
  if (!parsed) {
    return null;
  }

  const diffSeconds = Math.round((parsed.getTime() - Date.now()) / 1000);
  const isOverdue = diffSeconds < 0;
  const absSeconds = Math.abs(diffSeconds);

  let amount: number;
  let unit: Intl.RelativeTimeFormatUnit;

  if (absSeconds < 60) {
    amount = diffSeconds;
    unit = "second";
  } else if (absSeconds < 3600) {
    amount = Math.round(diffSeconds / 60);
    unit = "minute";
  } else if (absSeconds < 86_400) {
    amount = Math.round(diffSeconds / 3600);
    unit = "hour";
  } else if (absSeconds < 2_592_000) {
    amount = Math.round(diffSeconds / 86_400);
    unit = "day";
  } else if (absSeconds < 31_536_000) {
    amount = Math.round(diffSeconds / 2_592_000);
    unit = "month";
  } else {
    amount = Math.round(diffSeconds / 31_536_000);
    unit = "year";
  }

  try {
    const formatter = new Intl.RelativeTimeFormat(
      language === "ru" ? "ru-RU" : "en-US",
      { numeric: "auto" },
    );
    return {
      label: formatter.format(amount, unit),
      isOverdue,
    };
  } catch {
    return null;
  }
}

function toLocalDayKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function formatShortClockTime(value: string): string {
  const parsed = parseDateTimeValue(value);
  if (!parsed) {
    return formatDisplayDate(value);
  }
  const hours = String(parsed.getHours()).padStart(2, "0");
  const minutes = String(parsed.getMinutes()).padStart(2, "0");
  return `${hours}:${minutes}`;
}

function formatTomorrowLabel(language: SupportedLanguage): string {
  const locale = language === "ru" ? "ru-RU" : "en-US";
  try {
    const raw = new Intl.RelativeTimeFormat(locale, { numeric: "auto" }).format(
      1,
      "day",
    );
    return raw.charAt(0).toUpperCase() + raw.slice(1);
  } catch {
    return language === "ru" ? "Завтра" : "Tomorrow";
  }
}

function formatDayDividerLabel(
  date: Date,
  language: SupportedLanguage,
  t: (key: TranslationKey) => string,
): string {
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const targetStart = new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate(),
  );
  const diffDays = Math.round(
    (targetStart.getTime() - todayStart.getTime()) / 86_400_000,
  );

  if (diffDays === 0) {
    return t("today");
  }
  if (diffDays === 1) {
    return formatTomorrowLabel(language);
  }
  if (diffDays === -1) {
    return t("yesterday");
  }

  const locale = language === "ru" ? "ru-RU" : "en-US";
  const sameYear = date.getFullYear() === now.getFullYear();
  return new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "long",
    ...(sameYear ? {} : { year: "numeric" }),
  }).format(date);
}

interface QueueDayGroup {
  dayKey: string;
  label: string;
  items: QueueItem[];
}

function groupQueueItemsByDay(
  items: ReadonlyArray<QueueItem>,
  language: SupportedLanguage,
  t: (key: TranslationKey) => string,
): QueueDayGroup[] {
  const sorted = [...items].sort((a, b) => {
    const tsA = parseDateTimeValue(a.scheduled_at)?.getTime() ?? Number.POSITIVE_INFINITY;
    const tsB = parseDateTimeValue(b.scheduled_at)?.getTime() ?? Number.POSITIVE_INFINITY;
    return tsA - tsB;
  });

  const groups: QueueDayGroup[] = [];
  const byKey = new Map<string, QueueDayGroup>();

  for (const item of sorted) {
    const parsed = parseDateTimeValue(item.scheduled_at);
    const dayKey = parsed ? toLocalDayKey(parsed) : "unscheduled";
    let group = byKey.get(dayKey);
    if (!group) {
      group = {
        dayKey,
        label: parsed ? formatDayDividerLabel(parsed, language, t) : t("scheduledMessages"),
        items: [],
      };
      byKey.set(dayKey, group);
      groups.push(group);
    }
    group.items.push(item);
  }

  return groups;
}

function queueItemToAsset(item: QueueItem): MediaAsset {
  return {
    path: item.path,
    name: item.name,
    url: item.url,
    mime_type: item.mime_type,
    kind: item.kind,
    caption: item.caption,
    source: item.source,
  };
}

interface QueueRowProps {
  item: QueueItem;
  draftValue: string;
  canSave: boolean;
  canMoveUp: boolean;
  canMoveDown: boolean;
  isReordering: boolean;
  isDragging: boolean;
  isDragOver: boolean;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onDragStart: () => void;
  onDragOver: (event: DragEvent<HTMLElement>) => void;
  onDrop: (event: DragEvent<HTMLElement>) => void;
  onDragEnd: () => void;
  onDraftChange: (nextIso: string) => void;
  onSave: () => void;
  onUnschedule: () => void;
  onOpenPreview: () => void;
  onSaveCaption: (payload: CaptionSavePayload) => void | Promise<void>;
}

function QueueRow({
  item,
  draftValue,
  canSave,
  canMoveUp,
  canMoveDown,
  isReordering,
  isDragging,
  isDragOver,
  onMoveUp,
  onMoveDown,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
  onDraftChange,
  onSave,
  onUnschedule,
  onOpenPreview,
  onSaveCaption,
}: QueueRowProps) {
  const { language, t } = useSession();
  const [isEditingCaption, setIsEditingCaption] = useState(false);
  const caption = item.caption?.trim() ?? "";
  const relative = formatRelativeTime(item.scheduled_at, language);
  const peer = item.source
    ? resolveMediaPeer(item.source)
    : { color: "violet" as const, icon: Clock3 };

  const handleSaveCaption = async (payload: CaptionSavePayload) => {
    await Promise.resolve(onSaveCaption(payload));
    setIsEditingCaption(false);
  };

  return (
    <article
      data-testid="queue-row"
      onDragOver={onDragOver}
      onDrop={onDrop}
      className={cn(
        "tg-feed-card flex flex-col transition-opacity duration-150",
        isDragging && "opacity-55",
      )}
    >
      <div className="flex items-end gap-2">
        <TelegramAvatar
          color={peer.color}
          size="sm"
          label={peer.label}
          icon={peer.icon}
          className="self-end"
        />

        {/* Authentic Telegram Web A 16px Borderless Scheduled Media Message Bubble */}
        <div className="relative min-w-0 max-w-[440px] flex-1">
          <TelegramBubbleTail />
          <div
            className={cn(
              "tg-bubble tg-bubble-with-tail !border-0 relative z-[2] flex flex-1 flex-col overflow-hidden !rounded-[16px] !rounded-bl-none shadow-[var(--tg-bubble-shadow)]",
              isDragOver && "ring-2 ring-[#3390EC] dark:ring-[#8774E1]",
            )}
          >
            {/* TOP Header INSIDE bubble ABOVE media */}
            <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 px-3 pt-2 pb-1.5 text-[12.5px] leading-4">
              {item.source ? (
                <span className="inline-flex max-w-full min-w-0 items-center gap-1 font-semibold text-tg-link">
                  <Forward
                    className="h-3.5 w-3.5 shrink-0 opacity-85"
                    aria-hidden="true"
                  />
                  <span className="truncate">
                    {t("forwardedFrom", { source: item.source })}
                  </span>
                </span>
              ) : null}
              <div className="ml-auto flex shrink-0 items-center gap-1">
                {relative ? (
                  <Badge
                    variant={relative.isOverdue ? "warning" : "scheduled"}
                    className="shrink-0 tabular-nums"
                  >
                    {relative.label}
                  </Badge>
                ) : null}
                <div className="inline-flex items-center gap-0.5 rounded-full bg-black/[0.05] p-0.5 dark:bg-white/[0.08]">
                  <span
                    role="button"
                    tabIndex={0}
                    draggable={!isReordering}
                    data-testid="queue-drag-handle"
                    aria-label={t("dragToReorder")}
                    title={t("dragToReorder")}
                    onDragStart={onDragStart}
                    onDragEnd={onDragEnd}
                    className="inline-flex h-6 w-6 cursor-grab items-center justify-center rounded-full text-text-secondary hover:bg-black/[0.06] hover:text-text active:cursor-grabbing dark:hover:bg-white/[0.1]"
                  >
                    <GripVertical className="h-3.5 w-3.5" aria-hidden="true" />
                  </span>
                  <button
                    type="button"
                    aria-label={t("moveUp")}
                    title={t("moveUp")}
                    disabled={!canMoveUp || isReordering}
                    onClick={onMoveUp}
                    className="tap-pressable inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-full text-text-secondary hover:bg-black/[0.06] hover:text-text disabled:cursor-not-allowed disabled:opacity-35 dark:hover:bg-white/[0.1]"
                  >
                    <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    aria-label={t("moveDown")}
                    title={t("moveDown")}
                    disabled={!canMoveDown || isReordering}
                    onClick={onMoveDown}
                    className="tap-pressable inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-full text-text-secondary hover:bg-black/[0.06] hover:text-text disabled:cursor-not-allowed disabled:opacity-35 dark:hover:bg-white/[0.1]"
                  >
                    <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            </div>

            {/* Uncropped natural-aspect edge-to-edge media preview */}
            <div className="w-full bg-black/[0.06] dark:bg-black/25">
              <div className="group relative overflow-hidden">
                {item.kind === "image" ? (
                  item.url?.trim() ? (
                    <button
                      type="button"
                      onClick={onOpenPreview}
                      aria-label={t("openFullscreen")}
                      title={item.name}
                      className="relative block w-full cursor-pointer bg-black/[0.06] focus-visible:outline-none dark:bg-black/25"
                    >
                      <img
                        src={item.url}
                        alt={caption || item.name}
                        loading="lazy"
                        decoding="async"
                        className="block h-auto max-h-[540px] w-full object-contain"
                      />
                      <span className="pointer-events-none absolute top-2 left-2 inline-flex h-7 w-7 items-center justify-center rounded-full bg-black/55 text-white opacity-0 backdrop-blur-sm transition-opacity duration-150 group-hover:opacity-100">
                        <Expand className="h-3.5 w-3.5" aria-hidden="true" />
                      </span>
                    </button>
                  ) : (
                    <div className="flex min-h-[200px] w-full items-center justify-center bg-surface-2 text-text-muted">
                      <Images className="h-7 w-7" aria-hidden="true" />
                    </div>
                  )
                ) : (
                  <div className="relative w-full bg-black">
                    <HoverPreviewVideo
                      src={item.url}
                      poster={item.poster_url ?? undefined}
                      controls
                      preload={item.poster_url ? "none" : "metadata"}
                      playsInline
                      title={item.name}
                      className="block max-h-[540px] w-full bg-black object-contain"
                    />
                    <div className="absolute top-2 left-2 flex items-center gap-1.5">
                      <span className="pointer-events-none inline-flex items-center gap-1 rounded-full bg-black/60 px-2 py-0.5 text-[11px] font-medium text-white backdrop-blur-sm">
                        <Film className="h-3 w-3" aria-hidden="true" />
                        <span>{t("video")}</span>
                      </span>
                      <button
                        type="button"
                        onClick={onOpenPreview}
                        aria-label={t("openFullscreen")}
                        className="tap-pressable inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-full bg-black/60 text-white backdrop-blur-sm hover:bg-black/80"
                      >
                        <Expand className="h-3 w-3" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Message Bubble Body */}
            <div className="flex min-w-0 flex-1 flex-col gap-2 px-3 py-2">
              {isEditingCaption ? (
                <CaptionEditor
                  initialCaption={caption}
                  initialIncludeAttribution={item.include_attribution}
                  onSave={handleSaveCaption}
                  onCancel={() => setIsEditingCaption(false)}
                />
              ) : caption ? (
                <p className="whitespace-pre-line break-words text-[14px] leading-[1.4] text-text">
                  {caption}
                </p>
              ) : null}

              {/* Clean Web A borderless reschedule strip + bottom-right scheduled clock stamp */}
              <div className="flex flex-col gap-1.5">
                <div className="space-y-1.5 rounded-[12px] bg-black/[0.04] p-2.5 dark:bg-white/[0.06]">
                  <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-text-secondary">
                    <Clock3 className="h-3.5 w-3.5 shrink-0 text-tg-link" aria-hidden="true" />
                    <span>{t("scheduledAt")}</span>
                  </div>
                  <DateTimePicker
                    value={draftValue}
                    onChange={onDraftChange}
                    className="rounded-full border-transparent bg-surface/90 shadow-[0_1px_2px_rgba(0,0,0,0.06)] dark:bg-surface/85"
                  />
                </div>

                <div className="flex items-center justify-end gap-1.5 text-[11px] leading-4 text-text-secondary tabular-nums">
                  {!isEditingCaption ? (
                    <button
                      type="button"
                      data-testid="edit-caption-button"
                      aria-label={t("editCaption")}
                      title={t("editCaption")}
                      onClick={() => setIsEditingCaption(true)}
                      className="tap-pressable inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-full text-text-secondary/80 transition-colors duration-150 hover:bg-black/[0.06] hover:text-tg-link dark:hover:bg-white/[0.1]"
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  ) : null}
                  <span
                    className="inline-flex shrink-0 items-center gap-1 font-medium text-text-secondary"
                    title={formatDisplayDate(item.scheduled_at)}
                  >
                    <span>{formatShortClockTime(item.scheduled_at)}</span>
                    <Clock3
                      className="h-3.5 w-3.5 shrink-0 text-tg-link"
                      aria-hidden="true"
                    />
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Attached Telegram Inline Bot Keyboard matching exact bubble width */}
      <div className="w-full max-w-[484px] pl-[44px]">
        <TelegramInlineKeyboard columns={2}>
          <TelegramInlineButton
            tone="accent"
            disabled={!canSave}
            onClick={onSave}
          >
            <Save />
            <span className="truncate">{t("save")}</span>
          </TelegramInlineButton>
          <TelegramInlineButton tone="danger" onClick={onUnschedule}>
            <RotateCcw />
            <span className="truncate">{t("unschedule")}</span>
          </TelegramInlineButton>
        </TelegramInlineKeyboard>
      </div>
    </article>
  );
}

export function QueuePage() {
  const { page } = queueRoute.useSearch();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const optimistic = useOptimisticModeration();
  const { language, t } = useSession();
  const localTimeZone = useMemo(() => getLocalTimeZoneLabel(), []);

  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [previewItem, setPreviewItem] = useState<QueueItem | null>(null);
  const [draggedPath, setDraggedPath] = useState<string | null>(null);
  const [dragOverPath, setDragOverPath] = useState<string | null>(null);
  const lastRefillKeyRef = useRef<string>("");

  const query = useQuery({
    queryKey: ["queue", page],
    queryFn: () => api.getQueue(page),
    placeholderData: (previousData) => previousData,
  });

  const pauseQuery = useQuery({
    queryKey: ["queue-pause"],
    queryFn: api.getQueuePause,
    retry: false,
  });

  const pauseMutation = useMutation({
    mutationFn: (payload: QueuePauseUpdatePayload) => api.setQueuePause(payload),
    onSuccess: async (nextState) => {
      queryClient.setQueryData(["queue-pause"], {
        paused: nextState.paused,
        paused_until: nextState.paused_until,
        indefinite: nextState.indefinite,
      });
      if (nextState.paused) {
        tgToast.info(t("toastPostingPaused"));
      } else {
        tgToast.success(t("toastPostingResumed"));
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["queue-pause"] }),
        queryClient.invalidateQueries({ queryKey: ["events"] }),
      ]);
    },
    onError: (error: Error) => {
      tgToast.error(t("toastActionFailed"), { description: error.message });
    },
  });

  const reorderMutation = useMutation({
    mutationFn: async ({
      paths,
      reorderedItems,
    }: {
      paths: string[];
      reorderedItems: QueueItem[];
      snapshot: Array<[readonly unknown[], PaginatedResponse<QueueItem> | undefined]>;
    }) => {
      void reorderedItems;
      return api.reorderQueue(paths);
    },
    onMutate: async ({ reorderedItems }) => {
      const snapshot = queryClient.getQueriesData<PaginatedResponse<QueueItem>>({
        queryKey: ["queue"],
      });
      queryClient.setQueryData<PaginatedResponse<QueueItem>>(
        ["queue", page],
        (current) => {
          if (!current) {
            return current;
          }
          const byPath = new Map(reorderedItems.map((item) => [item.path, item]));
          const nextItems = current.items.map(
            (existing) => byPath.get(existing.path) ?? existing,
          );
          nextItems.sort((a, b) => a.scheduled_ts - b.scheduled_ts);
          return { ...current, items: nextItems };
        },
      );
      return { snapshot };
    },
    onSuccess: async () => {
      tgToast.success(t("toastQueueReordered"));
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["queue"] }),
        queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
        queryClient.invalidateQueries({ queryKey: ["events"] }),
      ]);
    },
    onError: (error: Error, variables, context) => {
      const rollbackEntries = context?.snapshot ?? variables.snapshot;
      for (const [queryKey, data] of rollbackEntries) {
        queryClient.setQueryData(queryKey, data);
      }
      tgToast.error(t("toastScheduleFailed"), { description: error.message });
    },
  });

  useEffect(() => {
    if (query.data && !query.isPlaceholderData && query.data.page !== page) {
      void navigate({
        to: "/queue",
        search: { page: query.data.page },
        replace: true,
      });
    }
  }, [navigate, page, query.data, query.isPlaceholderData]);

  const visible = useMemo(
    () => getVisibleQueueItems(query.data, optimistic),
    [query.data, optimistic],
  );

  const settledHiddenCount = optimistic.settledHiddenByScope.queue.size;

  // If the current queue page empties while more scheduled items exist and nothing is in flight,
  // trigger at most one clean refill without looping on dataUpdatedAt.
  useEffect(() => {
    if (visible.items.length > 0) {
      lastRefillKeyRef.current = "";
      return;
    }
    if (
      query.data &&
      !query.isPlaceholderData &&
      visible.totalItems > 0 &&
      !query.isFetching &&
      optimistic.inFlightCount === 0 &&
      settledHiddenCount === 0
    ) {
      const refillKey = `${page}:${visible.totalItems}`;
      if (lastRefillKeyRef.current !== refillKey) {
        lastRefillKeyRef.current = refillKey;
        void query.refetch();
      }
    }
  }, [
    optimistic.inFlightCount,
    page,
    query,
    settledHiddenCount,
    visible.items.length,
    visible.totalItems,
  ]);

  const handleSave = (item: QueueItem, scheduledAt: string) => {
    const previousDraft = drafts[item.path];

    setDrafts((current) => {
      if (!(item.path in current)) {
        return current;
      }
      const next = { ...current };
      delete next[item.path];
      return next;
    });

    const toastPayload = formatQueueItemToastPayload(
      item,
      formatDisplayDate(scheduledAt),
      { photo: t("photo"), video: t("video"), album: t("album") },
    );

    void runOptimisticQueueReschedule({
      queryClient,
      path: item.path,
      scheduledAt,
      request: () => api.scheduleQueue(item.path, scheduledAt),
      successToast: {
        title: t("toastRescheduled"),
        description: toastPayload.description,
        source: toastPayload.source,
        intent: "schedule",
      },
      errorToastTitle: t("toastScheduleFailed"),
      onRollback: () => {
        if (previousDraft !== undefined) {
          setDrafts((current) =>
            item.path in current
              ? current
              : {
                  ...current,
                  [item.path]: previousDraft,
                },
          );
        }
      },
    });
  };

  const handleUnschedule = (item: QueueItem) => {
    const previousDraft = drafts[item.path];

    setDrafts((current) => {
      if (!(item.path in current)) {
        return current;
      }
      const next = { ...current };
      delete next[item.path];
      return next;
    });

    if (previewItem?.path === item.path) {
      setPreviewItem(null);
    }

    const toastPayload = formatQueueItemToastPayload(item, undefined, {
      photo: t("photo"),
      video: t("video"),
      album: t("album"),
    });

    void runOptimisticQueueRemoval({
      queryClient,
      path: item.path,
      dashboardDeltas: { scheduled_count: -1, posts_count: 1 },
      request: () => api.unscheduleQueue(item.path),
      successToast: {
        title: t("toastUnscheduled"),
        description: toastPayload.description,
        source: toastPayload.source,
        intent: "restore",
      },
      errorToastTitle: t("toastActionFailed"),
      onRollback: () => {
        if (previousDraft !== undefined) {
          setDrafts((current) =>
            item.path in current
              ? current
              : {
                  ...current,
                  [item.path]: previousDraft,
                },
          );
        }
      },
    });
  };

  const handleSaveCaption = useCallback(
    async (item: QueueItem, payload: CaptionSavePayload) => {
      await runOptimisticCaptionUpdate({
        queryClient,
        paths: [item.path],
        caption: payload.caption,
        includeAttribution: payload.include_attribution,
        successToastTitle: t("toastCaptionSaved"),
        errorToastTitle: t("toastCaptionSaveFailed"),
      });
    },
    [queryClient, t],
  );

  const handlePageChange = (nextPage: number) => {
    void navigate({
      to: "/queue",
      search: { page: nextPage },
    });
  };

  const dayGroups = useMemo(
    () => groupQueueItemsByDay(visible.items, language, t),
    [visible.items, language, t],
  );

  const orderedItems = useMemo(
    () => dayGroups.flatMap((group) => group.items),
    [dayGroups],
  );

  const itemIndexByPath = useMemo(() => {
    const map = new Map<string, number>();
    orderedItems.forEach((item, index) => {
      map.set(item.path, index);
    });
    return map;
  }, [orderedItems]);

  const submitReorder = useCallback(
    (nextOrder: QueueItem[]) => {
      const slots = orderedItems.map((item) => ({
        scheduled_at: item.scheduled_at,
        scheduled_ts: item.scheduled_ts,
      }));
      const reorderedItems = nextOrder.map((item, idx) => ({
        ...item,
        scheduled_at: slots[idx]?.scheduled_at ?? item.scheduled_at,
        scheduled_ts: slots[idx]?.scheduled_ts ?? item.scheduled_ts,
      }));
      const snapshot = queryClient.getQueriesData<PaginatedResponse<QueueItem>>({
        queryKey: ["queue"],
      });
      reorderMutation.mutate({
        paths: reorderedItems.map((item) => item.path),
        reorderedItems,
        snapshot,
      });
    },
    [orderedItems, queryClient, reorderMutation],
  );

  const handleMoveByOffset = useCallback(
    (path: string, offset: -1 | 1) => {
      const idx = itemIndexByPath.get(path);
      if (idx === undefined) {
        return;
      }
      const targetIdx = idx + offset;
      if (targetIdx < 0 || targetIdx >= orderedItems.length) {
        return;
      }
      const next = [...orderedItems];
      const [moved] = next.splice(idx, 1);
      if (!moved) {
        return;
      }
      next.splice(targetIdx, 0, moved);
      submitReorder(next);
    },
    [itemIndexByPath, orderedItems, submitReorder],
  );

  const handleDropOnPath = useCallback(
    (targetPath: string) => {
      const sourcePath = draggedPath;
      setDraggedPath(null);
      setDragOverPath(null);
      if (!sourcePath || sourcePath === targetPath) {
        return;
      }
      const fromIdx = itemIndexByPath.get(sourcePath);
      const toIdx = itemIndexByPath.get(targetPath);
      if (fromIdx === undefined || toIdx === undefined) {
        return;
      }
      const next = [...orderedItems];
      const [moved] = next.splice(fromIdx, 1);
      if (!moved) {
        return;
      }
      next.splice(toIdx, 0, moved);
      submitReorder(next);
    },
    [draggedPath, itemIndexByPath, orderedItems, submitReorder],
  );

  if (query.isLoading) {
    return (
      <div>
        <PageHeader title={t("scheduledMessages")} />
        <div className="mx-auto w-full max-w-[680px] pt-5">
          <LoadingState
            label={t("loading")}
            className="weba-glass-island rounded-[24px] border-transparent bg-surface/72"
          />
        </div>
      </div>
    );
  }

  if (query.isError || !query.data) {
    return (
      <div>
        <PageHeader title={t("scheduledMessages")} />
        <div className="mx-auto w-full max-w-[680px] pt-5">
          <ErrorState
            message={t("errorPrefix", { message: query.error?.message ?? t("unknown") })}
            retryLabel={t("retry")}
            onRetry={() => void query.refetch()}
            className="weba-glass-island rounded-[24px] border-transparent bg-surface/72"
          />
        </div>
      </div>
    );
  }

  const isWaitingForRefill =
    visible.items.length === 0 &&
    visible.totalItems > 0 &&
    (query.isFetching || optimistic.scopeCounts.queue > 0);

  const description = `${formatItemCount(visible.totalItems, language)} · ${t(
    "localTimeLabel",
    { tz: localTimeZone },
  )}`;

  return (
    <div>
      <PageHeader
        title={t("scheduledMessages")}
        count={visible.totalItems}
        description={description}
        actions={
          <Button
            variant="outline"
            size="sm"
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            <RefreshCw
              className={cn(
                "h-4 w-4",
                query.isFetching && "animate-spin motion-reduce:animate-none",
              )}
            />
            <span>{t("refresh")}</span>
          </Button>
        }
      />

      {/* Real Telegram Scheduled Messages stream over wallpaper */}
      <div className="mx-auto w-full max-w-[680px] space-y-4 pt-3.5 sm:pt-4">
        {/* Floating Auto-Posting Pause Liquid Glass bar */}
        <section
          aria-label={t("autoPostingStatus")}
          data-testid="queue-pause-bar"
          className="weba-glass-island flex flex-wrap items-center justify-between gap-2.5 rounded-[24px] px-4 py-3"
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <span
              aria-hidden="true"
              className={cn(
                "h-2.5 w-2.5 shrink-0 rounded-full",
                pauseQuery.data?.paused ? "bg-warning" : "bg-success",
              )}
            />
            <div className="min-w-0">
              <p className="text-[11.5px] font-medium text-text-secondary">
                {t("autoPostingStatus")}
              </p>
              <p className="truncate text-[13px] font-semibold text-text">
                {pauseQuery.data?.paused
                  ? pauseQuery.data.indefinite || !pauseQuery.data.paused_until
                    ? t("autoPostingPausedIndefinite")
                    : t("autoPostingPausedUntil", {
                        time: formatDisplayDate(
                          new Date(
                            pauseQuery.data.paused_until * 1000,
                          ).toISOString(),
                        ),
                      })
                  : t("autoPostingActive")}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={pauseMutation.isPending}
              onClick={() =>
                pauseMutation.mutate({ paused: true, duration_hours: 2 })
              }
            >
              <Pause className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t("pause2h")}</span>
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={pauseMutation.isPending}
              onClick={() =>
                pauseMutation.mutate({ paused: true, until_tomorrow: true })
              }
            >
              <span>{t("pauseUntilTomorrow")}</span>
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={pauseMutation.isPending}
              onClick={() =>
                pauseMutation.mutate({ paused: true, indefinite: true })
              }
            >
              <span>{t("pauseIndefinite")}</span>
            </Button>
            {pauseQuery.data?.paused ? (
              <Button
                type="button"
                variant="primary"
                size="sm"
                disabled={pauseMutation.isPending}
                onClick={() => pauseMutation.mutate({ paused: false })}
              >
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t("resumePosting")}</span>
              </Button>
            ) : null}
          </div>
        </section>

        {isWaitingForRefill ? (
          <LoadingState
            label={t("loading")}
            className="weba-glass-island rounded-[24px] border-transparent bg-surface/72"
          />
        ) : visible.items.length === 0 ? (
          <EmptyState
            title={t("noQueue")}
            icon={<Clock3 className="h-5 w-5" />}
            className="weba-glass-island rounded-[24px] border-transparent bg-surface/72"
          />
        ) : (
          <div className="flex flex-col gap-4">
            {dayGroups.flatMap((dayGroup, groupIndex) => [
              <div
                key={`day:${dayGroup.dayKey}`}
                data-testid="queue-day-divider"
                className={cn(groupIndex > 0 && "pt-1.5")}
              >
                <TelegramDatePill>{dayGroup.label}</TelegramDatePill>
              </div>,
              ...dayGroup.items.map((item) => {
                const draftValue = drafts[item.path] ?? item.scheduled_at;
                const normalizedDraft = normalizeScheduledAtForApi(draftValue);
                const normalizedOriginal = normalizeScheduledAtForApi(
                  item.scheduled_at,
                );
                const canSave =
                  Boolean(normalizedDraft) &&
                  normalizedDraft !== normalizedOriginal;
                const flatIdx = itemIndexByPath.get(item.path) ?? 0;

                return (
                  <QueueRow
                    key={item.path}
                    item={item}
                    draftValue={draftValue}
                    canSave={canSave}
                    canMoveUp={flatIdx > 0}
                    canMoveDown={flatIdx < orderedItems.length - 1}
                    isReordering={reorderMutation.isPending}
                    isDragging={draggedPath === item.path}
                    isDragOver={
                      dragOverPath === item.path && draggedPath !== item.path
                    }
                    onMoveUp={() => handleMoveByOffset(item.path, -1)}
                    onMoveDown={() => handleMoveByOffset(item.path, 1)}
                    onDragStart={() => setDraggedPath(item.path)}
                    onDragOver={(event) => {
                      event.preventDefault();
                      if (draggedPath && draggedPath !== item.path) {
                        setDragOverPath(item.path);
                      }
                    }}
                    onDrop={(event) => {
                      event.preventDefault();
                      handleDropOnPath(item.path);
                    }}
                    onDragEnd={() => {
                      setDraggedPath(null);
                      setDragOverPath(null);
                    }}
                    onDraftChange={(nextIso) =>
                      setDrafts((current) => ({
                        ...current,
                        [item.path]: nextIso,
                      }))
                    }
                    onSave={() => {
                      if (
                        !normalizedDraft ||
                        normalizedDraft === normalizedOriginal
                      ) {
                        return;
                      }
                      handleSave(item, normalizedDraft);
                    }}
                    onUnschedule={() => handleUnschedule(item)}
                    onOpenPreview={() => setPreviewItem(item)}
                    onSaveCaption={(payload) => handleSaveCaption(item, payload)}
                  />
                );
              }),
            ])}
          </div>
        )}

        <Pagination
          page={query.data.page}
          totalPages={query.data.total_pages}
          onPageChange={handlePageChange}
          className="weba-glass rounded-[22px] px-4 py-2.5"
        />
      </div>

      {previewItem ? (
        <MediaLightbox
          items={[queueItemToAsset(previewItem)]}
          open
          onOpenChange={(nextOpen) => {
            if (!nextOpen) {
              setPreviewItem(null);
            }
          }}
          groupCaption={previewItem.caption}
          groupSource={previewItem.source}
        />
      ) : null}
    </div>
  );
}

export default QueuePage;
