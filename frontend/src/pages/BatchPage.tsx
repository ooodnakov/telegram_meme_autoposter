import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { CalendarClock, Layers3, RefreshCw, Send, Trash2 } from "lucide-react";
import type { CaptionSavePayload } from "@/components/media/CaptionEditor";
import {
  MediaGroupCard,
  TelegramInlineButton,
  TelegramInlineRow,
} from "@/components/media/MediaGroupCard";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/AlertDialog";
import { Button } from "@/components/ui/Button";
import { buttonClasses } from "@/components/ui/button-styles";
import { DateTimePicker } from "@/components/ui/DateTimePicker";
import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/PageState";
import { Pagination } from "@/components/ui/Pagination";
import { api, type MediaGroup } from "@/lib/api";
import { formatDisplayDate, normalizeScheduledAtForApi } from "@/lib/datetime";
import { formatItemCount } from "@/lib/i18n";
import {
  ALL_MODERATION_INVALIDATION_KEYS,
  formatMediaGroupToastPayload,
  getModerationActionToastIntent,
  getModerationActionToastKey,
  getModerationDashboardDeltas,
  getVisibleMediaGroups,
  runOptimisticCaptionUpdate,
  runOptimisticGroupRemoval,
  useOptimisticModeration,
} from "@/lib/optimistic-moderation";
import { tgToast } from "@/lib/telegram-toast";
import { cn } from "@/lib/utils";
import { useSession } from "@/providers/SessionProvider";
import { batchRoute } from "@/router";

type BatchAction = "push" | "remove_batch";

function getGroupKey(paths: string[]): string {
  return paths.join("|");
}

export function BatchPage() {
  const { page } = batchRoute.useSearch();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const optimistic = useOptimisticModeration();
  const { language, t } = useSession();
  const [scheduleInputs, setScheduleInputs] = useState<Record<string, string>>({});
  const lastRefillKeyRef = useRef<string>("");

  const invalidateBatchCaches = async () => {
    await Promise.all(
      ALL_MODERATION_INVALIDATION_KEYS.map((key) =>
        queryClient.invalidateQueries({ queryKey: [key] }),
      ),
    );
  };

  const query = useQuery({
    queryKey: ["batch", page],
    queryFn: () => api.getBatch(page),
    placeholderData: (previousData) => previousData,
  });

  useEffect(() => {
    if (query.data && !query.isPlaceholderData && query.data.page !== page) {
      void navigate({
        to: "/batch",
        search: { page: query.data.page },
        replace: true,
      });
    }
  }, [navigate, page, query.data, query.isPlaceholderData]);

  const visible = useMemo(
    () => getVisibleMediaGroups(query.data, optimistic, "batch"),
    [query.data, optimistic],
  );

  const settledHiddenCount = optimistic.settledHiddenByScope.batch.size;

  // If the current page empties while more batch items exist and nothing is in flight,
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

  const sendMutation = useMutation({
    mutationFn: () => api.sendBatch(),
    onSuccess: async (result) => {
      const description =
        typeof result?.processed_groups === "number" &&
        result.processed_groups > 0
          ? formatItemCount(result.processed_groups, language)
          : undefined;
      tgToast.action(t("batchSent"), {
        description,
        intent: "publish",
      });
      if (page !== 1) {
        void navigate({ to: "/batch", search: { page: 1 }, replace: true });
      }
      await invalidateBatchCaches();
    },
    onError: (error: Error) => {
      tgToast.error(t("toastActionFailed"), { description: error.message });
    },
  });

  const scheduleAllMutation = useMutation({
    mutationFn: () => api.scheduleAllBatch(),
    onSuccess: async (result) => {
      tgToast.action(
        t("toastBatchScheduledAll", {
          count: result?.scheduled_count ?? 0,
        }),
        { intent: "schedule" },
      );
      if (page !== 1) {
        void navigate({ to: "/batch", search: { page: 1 }, replace: true });
      }
      await invalidateBatchCaches();
    },
    onError: (error: Error) => {
      tgToast.error(t("toastScheduleFailed"), { description: error.message });
    },
  });

  const handleManualSchedule = (
    group: MediaGroup,
    groupKey: string,
    scheduledAt: string,
  ) => {
    const paths = group.items.map((item) => item.path);
    const previousInput = scheduleInputs[groupKey];

    setScheduleInputs((current) => {
      if (!(groupKey in current)) {
        return current;
      }
      const next = { ...current };
      delete next[groupKey];
      return next;
    });

    const toastPayload = formatMediaGroupToastPayload(group, paths, {
      photo: t("photo"),
      video: t("video"),
      album: t("album"),
    });
    const displayDate = formatDisplayDate(scheduledAt);
    const description = toastPayload.description
      ? `${displayDate} · ${toastPayload.description}`
      : displayDate;

    void runOptimisticGroupRemoval({
      queryClient,
      scope: "batch",
      paths,
      dashboardDeltas: getModerationDashboardDeltas("batch", "schedule"),
      request: () =>
        api.manualSchedule({
          origin: "batch",
          paths,
          scheduled_at: scheduledAt,
        }),
      successToast: {
        title: t("toastScheduled"),
        description,
        source: toastPayload.source,
        intent: "schedule",
      },
      errorToastTitle: t("toastScheduleFailed"),
      onRollback: () => {
        if (previousInput !== undefined) {
          setScheduleInputs((current) =>
            groupKey in current
              ? current
              : {
                  ...current,
                  [groupKey]: previousInput,
                },
          );
        }
      },
    });
  };

  const handleBatchAction = (group: MediaGroup, action: BatchAction) => {
    const paths = group.items.map((item) => item.path);
    const toastPayload = formatMediaGroupToastPayload(group, paths, {
      photo: t("photo"),
      video: t("video"),
      album: t("album"),
    });
    void runOptimisticGroupRemoval({
      queryClient,
      scope: "batch",
      paths,
      dashboardDeltas: getModerationDashboardDeltas("batch", action),
      request: () =>
        api.postAction({
          action,
          origin: "batch",
          paths,
        }),
      successToast: {
        title: t(getModerationActionToastKey(action)),
        description: toastPayload.description,
        source: toastPayload.source,
        intent: getModerationActionToastIntent(action),
      },
      errorToastTitle: t("toastActionFailed"),
    });
  };

  const handleSaveCaption = useCallback(
    async (group: MediaGroup, payload: CaptionSavePayload) => {
      const paths = group.items.map((item) => item.path);
      await runOptimisticCaptionUpdate({
        queryClient,
        paths,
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
      to: "/batch",
      search: { page: nextPage },
    });
  };

  if (query.isLoading) {
    return (
      <div>
        <PageHeader title={t("itemsInBatch")} />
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
        <PageHeader title={t("itemsInBatch")} />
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

  const isGlobalBusy = sendMutation.isPending || scheduleAllMutation.isPending;
  const hasItems = visible.totalItems > 0 && visible.items.length > 0;
  const isWaitingForRefill =
    visible.items.length === 0 &&
    visible.totalItems > 0 &&
    (query.isFetching || optimistic.scopeCounts.batch > 0);
  const headerDescription =
    query.data.total_pages > 1
      ? `${formatItemCount(visible.totalItems, language)} · ${t("pageOf", {
          page: query.data.page,
          total: query.data.total_pages,
        })}`
      : formatItemCount(visible.totalItems, language);

  return (
    <div>
      <PageHeader
        title={t("itemsInBatch")}
        count={visible.totalItems}
        description={headerDescription}
        actions={
          <>
            <AlertDialog>
              <AlertDialogTrigger
                disabled={isGlobalBusy || !hasItems}
                className={buttonClasses({ variant: "primary", size: "sm" })}
              >
                <Send className="h-4 w-4" />
                <span>{isGlobalBusy ? t("loading") : t("sendBatchNow")}</span>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>{t("confirmSendBatchTitle")}</AlertDialogTitle>
                  <AlertDialogDescription>
                    {t("confirmSendBatchDescription")}
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
                  <AlertDialogAction
                    variant="primary"
                    disabled={isGlobalBusy}
                    onClick={() => sendMutation.mutate()}
                  >
                    {t("sendBatchNow")}
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>

            <AlertDialog>
              <AlertDialogTrigger
                disabled={isGlobalBusy || !hasItems}
                className={buttonClasses({ variant: "secondary", size: "sm" })}
              >
                <CalendarClock className="h-4 w-4" aria-hidden="true" />
                <span>
                  {scheduleAllMutation.isPending
                    ? t("loading")
                    : t("scheduleAllBatch")}
                </span>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>
                    {t("confirmScheduleAllBatchTitle")}
                  </AlertDialogTitle>
                  <AlertDialogDescription>
                    {t("confirmScheduleAllBatchDescription")}
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
                  <AlertDialogAction
                    variant="primary"
                    disabled={isGlobalBusy}
                    onClick={() => scheduleAllMutation.mutate()}
                  >
                    {t("scheduleAllBatch")}
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>

            <Button
              variant="secondary"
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
          </>
        }
      />

      <div className="mx-auto w-full max-w-[680px] space-y-4 pt-3.5 sm:pt-4">
        {isWaitingForRefill ? (
          <LoadingState
            label={t("loading")}
            className="weba-glass-island rounded-[24px] border-transparent bg-surface/72"
          />
        ) : visible.items.length === 0 ? (
          <EmptyState
            title={t("noBatch")}
            icon={<Layers3 className="h-5 w-5" />}
            className="weba-glass-island rounded-[24px] border-transparent bg-surface/72"
          />
        ) : (
          <div className="flex flex-col gap-4">
            {visible.items.map((group) => {
              const paths = group.items.map((item) => item.path);
              const groupKey = getGroupKey(paths);
              const scheduleValue = scheduleInputs[groupKey] ?? "";
              const normalizedScheduledAt = normalizeScheduledAtForApi(scheduleValue);

              return (
                <MediaGroupCard
                  key={groupKey}
                  group={group}
                  onSaveCaption={(payload) => handleSaveCaption(group, payload)}
                  scheduleInput={
                    <div className="min-w-0 space-y-1.5 rounded-[12px] bg-black/[0.04] p-2.5 dark:bg-white/[0.06]">
                      <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-text-secondary">
                        <CalendarClock className="h-3.5 w-3.5 shrink-0 text-tg-link" aria-hidden="true" />
                        <span>{t("manualSchedule")}</span>
                      </div>
                      <DateTimePicker
                        value={scheduleValue}
                        onChange={(nextIso) =>
                          setScheduleInputs((current) => ({
                            ...current,
                            [groupKey]: nextIso,
                          }))
                        }
                        disabled={isGlobalBusy}
                        className="rounded-full border-transparent bg-surface/90 shadow-[0_1px_2px_rgba(0,0,0,0.06)] dark:bg-surface/85"
                      />
                    </div>
                  }
                  actionsColumns={1}
                  actions={
                    <>
                      <TelegramInlineRow columns={1}>
                        <TelegramInlineButton
                          tone="scheduled"
                          disabled={!normalizedScheduledAt || isGlobalBusy}
                          onClick={() => {
                            if (!normalizedScheduledAt) {
                              return;
                            }
                            handleManualSchedule(
                              group,
                              groupKey,
                              normalizedScheduledAt,
                            );
                          }}
                        >
                          <CalendarClock />
                          <span className="truncate">{t("schedule")}</span>
                        </TelegramInlineButton>
                      </TelegramInlineRow>
                      <TelegramInlineRow columns={2}>
                        <TelegramInlineButton
                          tone="accent"
                          externalGlyph
                          disabled={isGlobalBusy}
                          onClick={() => handleBatchAction(group, "push")}
                        >
                          <Send />
                          <span className="truncate">{t("pushNow")}</span>
                        </TelegramInlineButton>
                        <TelegramInlineButton
                          tone="danger"
                          disabled={isGlobalBusy}
                          onClick={() => handleBatchAction(group, "remove_batch")}
                        >
                          <Trash2 />
                          <span className="truncate">{t("remove")}</span>
                        </TelegramInlineButton>
                      </TelegramInlineRow>
                    </>
                  }
                />
              );
            })}
          </div>
        )}

        <Pagination
          page={query.data.page}
          totalPages={query.data.total_pages}
          onPageChange={handlePageChange}
          className="weba-glass rounded-[22px] px-4 py-2.5"
        />
      </div>
    </div>
  );
}

export default BatchPage;
