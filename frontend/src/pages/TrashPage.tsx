import { useEffect } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Clock3, RefreshCw, RotateCcw, Trash2 } from "lucide-react";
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
import { Badge } from "@/components/ui/Badge";
import { Button, buttonClasses } from "@/components/ui/Button";
import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/PageState";
import { Pagination } from "@/components/ui/Pagination";
import { api, type MediaGroup } from "@/lib/api";
import { formatDisplayDate } from "@/lib/datetime";
import { formatItemCount } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { useSession } from "@/providers/SessionProvider";
import { trashRoute } from "@/router";

function getGroupKey(paths: string[]): string {
  return paths.join("|");
}

function stripTrashTimestamps(group: MediaGroup): MediaGroup {
  return {
    ...group,
    trashed_at: null,
    expires_at: null,
  };
}

export function TrashPage() {
  const { page } = trashRoute.useSearch();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { language, t } = useSession();

  const invalidateTrashCaches = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["trash"] }),
      queryClient.invalidateQueries({ queryKey: ["posts"] }),
      queryClient.invalidateQueries({ queryKey: ["suggestions"] }),
      queryClient.invalidateQueries({ queryKey: ["batch"] }),
      queryClient.invalidateQueries({ queryKey: ["swipe-review"] }),
      queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
      queryClient.invalidateQueries({ queryKey: ["events"] }),
    ]);
  };

  const query = useQuery({
    queryKey: ["trash", page],
    queryFn: () => api.getTrash(page),
    placeholderData: (previousData) => previousData,
  });

  useEffect(() => {
    if (query.data && !query.isPlaceholderData && query.data.page !== page) {
      void navigate({
        to: "/trash",
        search: { page: query.data.page },
        replace: true,
      });
    }
  }, [navigate, page, query.data, query.isPlaceholderData]);

  const restoreMutation = useMutation({
    mutationFn: (paths: string[]) => api.restoreTrash(paths),
    onSuccess: async () => {
      await invalidateTrashCaches();
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const deleteMutation = useMutation({
    mutationFn: (paths: string[]) => api.deleteTrash(paths),
    onSuccess: async () => {
      await invalidateTrashCaches();
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const handlePageChange = (nextPage: number) => {
    void navigate({
      to: "/trash",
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

  const isMutating = restoreMutation.isPending || deleteMutation.isPending;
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
        title={t("trashItems")}
        count={query.data.total_items}
        description={headerDescription}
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
          title={t("noTrash")}
          icon={<Trash2 className="h-5 w-5" />}
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          {query.data.items.map((group) => {
            const paths = group.items.map((item) => item.path);
            const groupKey = getGroupKey(paths);
            const trashedAt = group.trashed_at ?? group.items[0]?.trashed_at ?? null;
            const expiresAt = group.expires_at ?? group.items[0]?.expires_at ?? null;
            const isRestoringGroup =
              restoreMutation.isPending &&
              getGroupKey(restoreMutation.variables ?? []) === groupKey;
            const isDeletingGroup =
              deleteMutation.isPending &&
              getGroupKey(deleteMutation.variables ?? []) === groupKey;

            return (
              <MediaGroupCard
                key={groupKey}
                group={stripTrashTimestamps(group)}
                scheduleInput={
                  trashedAt || expiresAt ? (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {trashedAt ? (
                        <Badge variant="muted" className="tabular-nums">
                          <Clock3 className="h-3.5 w-3.5" />
                          <span>
                            {t("trashedAt", { time: formatDisplayDate(trashedAt) })}
                          </span>
                        </Badge>
                      ) : null}
                      {expiresAt ? (
                        <Badge variant="warning" className="tabular-nums">
                          <Clock3 className="h-3.5 w-3.5" />
                          <span>
                            {t("expiresAt", { time: formatDisplayDate(expiresAt) })}
                          </span>
                        </Badge>
                      ) : null}
                    </div>
                  ) : null
                }
                actions={
                  <>
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={isMutating}
                      onClick={() => restoreMutation.mutate(paths)}
                    >
                      <RotateCcw className="h-4 w-4" />
                      <span>{isRestoringGroup ? t("loading") : t("restore")}</span>
                    </Button>

                    <AlertDialog>
                      <AlertDialogTrigger
                        disabled={isMutating}
                        className={buttonClasses({ variant: "danger", size: "sm" })}
                      >
                        <Trash2 className="h-4 w-4" />
                        <span>
                          {isDeletingGroup ? t("loading") : t("deleteForever")}
                        </span>
                      </AlertDialogTrigger>
                      <AlertDialogContent>
                        <AlertDialogHeader>
                          <AlertDialogTitle>{t("deleteForeverTitle")}</AlertDialogTitle>
                          <AlertDialogDescription>
                            {t("deleteForeverDescription")}
                          </AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                          <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
                          <AlertDialogAction
                            variant="danger"
                            disabled={isMutating}
                            onClick={() => deleteMutation.mutate(paths)}
                          >
                            {t("deleteForever")}
                          </AlertDialogAction>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>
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

export default TrashPage;
