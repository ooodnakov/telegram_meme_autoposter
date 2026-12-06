import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { CalendarClock, Layers3, RefreshCw, Send, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { MediaGroupCard } from "@/components/media/MediaGroupCard";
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
import { Button, buttonClasses } from "@/components/ui/Button";
import { DateTimePicker } from "@/components/ui/DateTimePicker";
import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/PageState";
import { Pagination } from "@/components/ui/Pagination";
import { api } from "@/lib/api";
import { normalizeScheduledAtForApi } from "@/lib/datetime";
import { formatItemCount } from "@/lib/i18n";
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
  const { language, t } = useSession();
  const [scheduleInputs, setScheduleInputs] = useState<Record<string, string>>({});

  const invalidateBatchCaches = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["batch"] }),
      queryClient.invalidateQueries({ queryKey: ["queue"] }),
      queryClient.invalidateQueries({ queryKey: ["posts"] }),
      queryClient.invalidateQueries({ queryKey: ["swipe-review"] }),
      queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
      queryClient.invalidateQueries({ queryKey: ["stats"] }),
      queryClient.invalidateQueries({ queryKey: ["events"] }),
    ]);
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

  const sendMutation = useMutation({
    mutationFn: () => api.sendBatch(),
    onSuccess: async () => {
      toast.success(t("batchSent"));
      if (page !== 1) {
        void navigate({ to: "/batch", search: { page: 1 }, replace: true });
      }
      await invalidateBatchCaches();
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const scheduleMutation = useMutation({
    mutationFn: (payload: { groupKey: string; paths: string[]; scheduled_at: string }) =>
      api.manualSchedule({
        origin: "batch",
        paths: payload.paths,
        scheduled_at: payload.scheduled_at,
      }),
    onSuccess: async (_data, variables) => {
      setScheduleInputs((current) => {
        if (!(variables.groupKey in current)) {
          return current;
        }
        const next = { ...current };
        delete next[variables.groupKey];
        return next;
      });
      await invalidateBatchCaches();
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const actionMutation = useMutation({
    mutationFn: (payload: { action: BatchAction; paths: string[]; groupKey: string }) =>
      api.postAction({
        action: payload.action,
        origin: "batch",
        paths: payload.paths,
      }),
    onSuccess: async () => {
      await invalidateBatchCaches();
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const handlePageChange = (nextPage: number) => {
    void navigate({
      to: "/batch",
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

  const isGlobalBusy = sendMutation.isPending;
  const hasItems = query.data.total_items > 0 && query.data.items.length > 0;
  const headerDescription =
    query.data.total_pages > 1
      ? `${formatItemCount(query.data.total_items, language)} · ${t("pageOf", {
          page: query.data.page,
          total: query.data.total_pages,
        })}`
      : formatItemCount(query.data.total_items, language);

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("itemsInBatch")}
        count={query.data.total_items}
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
          </>
        }
      />

      {query.data.items.length === 0 ? (
        <EmptyState
          title={t("noBatch")}
          icon={<Layers3 className="h-5 w-5" />}
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          {query.data.items.map((group) => {
            const paths = group.items.map((item) => item.path);
            const groupKey = getGroupKey(paths);
            const scheduleValue = scheduleInputs[groupKey] ?? "";
            const normalizedScheduledAt = normalizeScheduledAtForApi(scheduleValue);

            const isSchedulingGroup =
              scheduleMutation.isPending && scheduleMutation.variables?.groupKey === groupKey;
            const activeAction =
              actionMutation.isPending && actionMutation.variables?.groupKey === groupKey
                ? actionMutation.variables.action
                : null;
            const isCardBusy =
              isGlobalBusy || scheduleMutation.isPending || actionMutation.isPending;

            return (
              <MediaGroupCard
                key={groupKey}
                group={group}
                scheduleInput={
                  <div className="space-y-1.5 rounded-[10px] bg-surface-2 p-3">
                    <div className="text-xs font-medium text-text-secondary">
                      {t("manualSchedule")}
                    </div>
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                      <DateTimePicker
                        value={scheduleValue}
                        onChange={(nextIso) =>
                          setScheduleInputs((current) => ({
                            ...current,
                            [groupKey]: nextIso,
                          }))
                        }
                        disabled={isCardBusy}
                        className="bg-surface sm:flex-1"
                      />
                      <Button
                        variant="outline"
                        size="md"
                        className="shrink-0"
                        disabled={!normalizedScheduledAt || isCardBusy}
                        onClick={() => {
                          if (!normalizedScheduledAt) {
                            return;
                          }
                          scheduleMutation.mutate({
                            groupKey,
                            paths,
                            scheduled_at: normalizedScheduledAt,
                          });
                        }}
                      >
                        <CalendarClock className="h-4 w-4" />
                        <span>{isSchedulingGroup ? t("loading") : t("schedule")}</span>
                      </Button>
                    </div>
                  </div>
                }
                actions={
                  <>
                    <Button
                      variant="success"
                      size="sm"
                      disabled={isCardBusy}
                      onClick={() =>
                        actionMutation.mutate({
                          action: "push",
                          groupKey,
                          paths,
                        })
                      }
                    >
                      <Send className="h-4 w-4" />
                      <span>{activeAction === "push" ? t("loading") : t("pushNow")}</span>
                    </Button>

                    <Button
                      variant="outline"
                      size="sm"
                      className="text-danger-ink hover:bg-danger-soft hover:border-transparent"
                      disabled={isCardBusy}
                      onClick={() =>
                        actionMutation.mutate({
                          action: "remove_batch",
                          groupKey,
                          paths,
                        })
                      }
                    >
                      <Trash2 className="h-4 w-4" />
                      <span>
                        {activeAction === "remove_batch" ? t("loading") : t("remove")}
                      </span>
                    </Button>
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
      />
    </div>
  );
}

export default BatchPage;
