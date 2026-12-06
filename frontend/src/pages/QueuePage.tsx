import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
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
import { toast } from "sonner";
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
  isSaving: boolean;
  isUnscheduling: boolean;
  onDraftChange: (nextIso: string) => void;
  onSave: () => void;
  onUnschedule: () => void;
  onOpenPreview: () => void;
}

function QueueRow({
  item,
  draftValue,
  canSave,
  isSaving,
  isUnscheduling,
  onDraftChange,
  onSave,
  onUnschedule,
  onOpenPreview,
}: QueueRowProps) {
  const { language, t } = useSession();
  const isBusy = isSaving || isUnscheduling;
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
              disabled={isBusy}
              className="sm:max-w-xs"
            />
            <Button
              variant="primary"
              size="sm"
              className="h-9 shrink-0"
              disabled={!canSave || isBusy}
              onClick={onSave}
            >
              <Save className="h-4 w-4" />
              <span>{isSaving ? t("loading") : t("save")}</span>
            </Button>
          </div>

          <Button
            variant="secondary"
            size="sm"
            className="h-9 shrink-0"
            disabled={isBusy}
            onClick={onUnschedule}
          >
            <RotateCcw className="h-4 w-4" />
            <span>{isUnscheduling ? t("loading") : t("unschedule")}</span>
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
  const { language, t } = useSession();
  const localTimeZone = useMemo(() => getLocalTimeZoneLabel(), []);

  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [previewItem, setPreviewItem] = useState<QueueItem | null>(null);

  const invalidateQueueCaches = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["queue"] }),
      queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
      queryClient.invalidateQueries({ queryKey: ["posts"] }),
      queryClient.invalidateQueries({ queryKey: ["batch"] }),
      queryClient.invalidateQueries({ queryKey: ["swipe-review"] }),
      queryClient.invalidateQueries({ queryKey: ["stats"] }),
      queryClient.invalidateQueries({ queryKey: ["events"] }),
    ]);
  };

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

  const scheduleMutation = useMutation({
    mutationFn: (payload: { path: string; scheduled_at: string }) =>
      api.scheduleQueue(payload.path, payload.scheduled_at),
    onSuccess: async (_data, variables) => {
      setDrafts((current) => {
        if (!(variables.path in current)) {
          return current;
        }
        const next = { ...current };
        delete next[variables.path];
        return next;
      });
      await invalidateQueueCaches();
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const unscheduleMutation = useMutation({
    mutationFn: (path: string) => api.unscheduleQueue(path),
    onSuccess: async (_data, path) => {
      setDrafts((current) => {
        if (!(path in current)) {
          return current;
        }
        const next = { ...current };
        delete next[path];
        return next;
      });
      await invalidateQueueCaches();
    },
    onError: (error: Error) => toast.error(error.message),
  });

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

  const description = `${formatItemCount(query.data.total_items, language)} · ${t(
    "localTimeLabel",
    { tz: localTimeZone },
  )}`;

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("scheduledPosts")}
        count={query.data.total_items}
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

      {query.data.items.length === 0 ? (
        <EmptyState
          title={t("noQueue")}
          icon={<Clock3 className="h-5 w-5" />}
        />
      ) : (
        <div className="space-y-3">
          {query.data.items.map((item) => {
            const draftValue = drafts[item.path] ?? item.scheduled_at;
            const normalizedDraft = normalizeScheduledAtForApi(draftValue);
            const normalizedOriginal = normalizeScheduledAtForApi(item.scheduled_at);
            const canSave =
              Boolean(normalizedDraft) && normalizedDraft !== normalizedOriginal;

            const isSavingItem =
              scheduleMutation.isPending &&
              scheduleMutation.variables?.path === item.path;
            const isUnschedulingItem =
              unscheduleMutation.isPending &&
              unscheduleMutation.variables === item.path;

            return (
              <QueueRow
                key={item.path}
                item={item}
                draftValue={draftValue}
                canSave={canSave}
                isSaving={isSavingItem}
                isUnscheduling={isUnschedulingItem}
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
                  scheduleMutation.mutate({
                    path: item.path,
                    scheduled_at: normalizedDraft,
                  });
                }}
                onUnschedule={() => unscheduleMutation.mutate(item.path)}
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
