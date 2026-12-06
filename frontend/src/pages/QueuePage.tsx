import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import {
  Clock3,
  Expand,
  Film,
  Image as ImageIcon,
  RefreshCw,
  RotateCcw,
  Save,
} from "lucide-react";
import { MediaLightbox } from "@/components/media/MediaLightbox";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { DateTimePicker } from "@/components/ui/DateTimePicker";
import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/PageState";
import { Pagination } from "@/components/ui/Pagination";
import { api, type MediaAsset, type QueueItem } from "@/lib/api";
import {
  formatDisplayDate,
  getLocalTimeZoneLabel,
  normalizeScheduledAtForApi,
  parseDateTimeValue,
} from "@/lib/datetime";
import { formatItemCount, type SupportedLanguage } from "@/lib/i18n";
import {
  formatQueueItemToastDescription,
  getVisibleQueueItems,
  runOptimisticQueueRemoval,
  runOptimisticQueueReschedule,
  useOptimisticModeration,
} from "@/lib/optimistic-moderation";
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
  onDraftChange: (nextIso: string) => void;
  onSave: () => void;
  onUnschedule: () => void;
  onOpenPreview: () => void;
}

function QueueRow({
  item,
  draftValue,
  canSave,
  onDraftChange,
  onSave,
  onUnschedule,
  onOpenPreview,
}: QueueRowProps) {
  const { language, t } = useSession();
  const hasCaption = Boolean(item.caption?.trim());
  const relative = formatRelativeTime(item.scheduled_at, language);

  return (
    <article className="flex flex-col overflow-hidden rounded-[14px] border border-border bg-surface text-text sm:flex-row">
      {/* Media preview */}
      <div className="p-3 sm:w-52 sm:shrink-0 md:w-60">
        <div className="group relative aspect-[4/3] overflow-hidden rounded-[10px] bg-surface-2">
          {item.kind === "image" ? (
            item.url?.trim() ? (
              <button
                type="button"
                onClick={onOpenPreview}
                aria-label={t("openFullscreen")}
                className="relative block h-full w-full cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
              >
                <img
                  src={item.url}
                  alt={item.caption ?? item.name}
                  loading="lazy"
                  className="h-full w-full object-cover"
                />
                <span className="pointer-events-none absolute right-2 bottom-2 inline-flex h-7 w-7 items-center justify-center rounded-[8px] bg-black/55 text-white transition-opacity duration-150 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100">
                  <Expand className="h-3.5 w-3.5" />
                </span>
              </button>
            ) : null
          ) : (
            <div className="relative h-full w-full bg-black">
              <video
                src={item.url}
                controls
                preload="metadata"
                playsInline
                className="h-full w-full object-contain"
              />
              <button
                type="button"
                onClick={onOpenPreview}
                aria-label={t("openFullscreen")}
                className="tap-pressable absolute top-2 left-2 inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[8px] bg-black/60 text-white hover:bg-black/80"
              >
                <Expand className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Details & scheduling controls */}
      <div className="flex min-w-0 flex-1 flex-col justify-between gap-3 px-4 pt-1 pb-4 sm:py-4 sm:pl-1">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="scheduled" className="tabular-nums">
              <Clock3 className="h-3.5 w-3.5" />
              <span>{formatDisplayDate(item.scheduled_at)}</span>
            </Badge>

            {relative ? (
              <Badge
                variant={relative.isOverdue ? "warning" : "muted"}
                className="tabular-nums"
              >
                {relative.label}
              </Badge>
            ) : null}

            {item.source ? (
              <Badge variant="primary" className="max-w-full truncate">
                {t("submittedVia", { source: item.source })}
              </Badge>
            ) : null}

            <Badge variant="muted">
              {item.kind === "video" ? (
                <Film className="h-3.5 w-3.5" />
              ) : (
                <ImageIcon className="h-3.5 w-3.5" />
              )}
              <span>{item.kind === "video" ? t("videoOnly") : t("imageOnly")}</span>
            </Badge>
          </div>

          <p className="line-clamp-2 break-words text-sm leading-5 font-medium text-text">
            {hasCaption ? item.caption : item.name}
          </p>

          <p className="truncate font-mono text-xs text-text-secondary" title={item.path}>
            {item.path}
          </p>
        </div>

        {/* Inline reschedule + unschedule controls */}
        <div className="flex flex-col gap-2 border-t border-border pt-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-1 flex-col gap-2 sm:flex-row sm:items-center">
            <DateTimePicker
              value={draftValue}
              onChange={onDraftChange}
              className="sm:max-w-xs"
            />
            <Button
              variant="primary"
              size="sm"
              className="h-9 shrink-0"
              disabled={!canSave}
              onClick={onSave}
            >
              <Save className="h-4 w-4" />
              <span>{t("save")}</span>
            </Button>
          </div>

          <Button
            variant="secondary"
            size="sm"
            className="h-9 shrink-0"
            onClick={onUnschedule}
          >
            <RotateCcw className="h-4 w-4" />
            <span>{t("unschedule")}</span>
          </Button>
        </div>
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
  const lastRefillKeyRef = useRef<string>("");

  const query = useQuery({
    queryKey: ["queue", page],
    queryFn: () => api.getQueue(page),
    placeholderData: (previousData) => previousData,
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

    void runOptimisticQueueReschedule({
      queryClient,
      path: item.path,
      scheduledAt,
      request: () => api.scheduleQueue(item.path, scheduledAt),
      successToast: {
        title: t("toastRescheduled"),
        description: formatQueueItemToastDescription(
          item,
          formatDisplayDate(scheduledAt),
        ),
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

    void runOptimisticQueueRemoval({
      queryClient,
      path: item.path,
      dashboardDeltas: { scheduled_count: -1, posts_count: 1 },
      request: () => api.unscheduleQueue(item.path),
      successToast: {
        title: t("toastUnscheduled"),
        description: formatQueueItemToastDescription(item),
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

  const handlePageChange = (nextPage: number) => {
    void navigate({
      to: "/queue",
      search: { page: nextPage },
    });
  };

  if (query.isLoading) {
    return <LoadingState label={t("loading")} />;
  }

  if (query.isError || !query.data) {
    return (
      <ErrorState
        message={t("errorPrefix", { message: query.error?.message ?? t("unknown") })}
        retryLabel={t("retry")}
        onRetry={() => void query.refetch()}
      />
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
    <div className="space-y-6">
      <PageHeader
        title={t("scheduledPosts")}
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

      {isWaitingForRefill ? (
        <LoadingState label={t("loading")} />
      ) : visible.items.length === 0 ? (
        <EmptyState
          title={t("noQueue")}
          icon={<Clock3 className="h-5 w-5" />}
        />
      ) : (
        <div className="space-y-3">
          {visible.items.map((item) => {
            const draftValue = drafts[item.path] ?? item.scheduled_at;
            const normalizedDraft = normalizeScheduledAtForApi(draftValue);
            const normalizedOriginal = normalizeScheduledAtForApi(item.scheduled_at);
            const canSave =
              Boolean(normalizedDraft) && normalizedDraft !== normalizedOriginal;

            return (
              <QueueRow
                key={item.path}
                item={item}
                draftValue={draftValue}
                canSave={canSave}
                onDraftChange={(nextIso) =>
                  setDrafts((current) => ({
                    ...current,
                    [item.path]: nextIso,
                  }))
                }
                onSave={() => {
                  if (!normalizedDraft || normalizedDraft === normalizedOriginal) {
                    return;
                  }
                  handleSave(item, normalizedDraft);
                }}
                onUnschedule={() => handleUnschedule(item)}
                onOpenPreview={() => setPreviewItem(item)}
              />
            );
          })}
        </div>
      )}

      <Pagination
        page={query.data.page}
        totalPages={query.data.total_pages}
        onPageChange={handlePageChange}
      />

      <MediaLightbox
        items={previewItem ? [queueItemToAsset(previewItem)] : []}
        open={Boolean(previewItem)}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            setPreviewItem(null);
          }
        }}
        groupCaption={previewItem?.caption}
        groupSource={previewItem?.source}
      />
    </div>
  );
}

export default QueuePage;
