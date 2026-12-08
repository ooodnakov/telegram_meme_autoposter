import { useCallback, useEffect, useMemo, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import {
  CheckCheck,
  CheckSquare,
  Clock3,
  RefreshCw,
  RotateCcw,
  Trash2,
} from "lucide-react";
import {
  extractMediaGroupDate,
  groupFeedItemsByDay,
} from "@/components/media/feed-dates";
import {
  MediaGroupCard,
  TelegramInlineButton,
} from "@/components/media/MediaGroupCard";
import { SelectionActionBar } from "@/components/media/SelectionActionBar";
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
import { Button } from "@/components/ui/Button";
import { buttonClasses } from "@/components/ui/button-styles";
import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/PageState";
import { Pagination } from "@/components/ui/Pagination";
import { TelegramDatePill } from "@/components/ui/TelegramInlineKeyboard";
import { telegramInlineButtonClasses } from "@/components/ui/telegram-inline-styles";
import { useMultiSelect } from "@/hooks/useMultiSelect";
import { api, type MediaGroup } from "@/lib/api";
import { formatDisplayDate } from "@/lib/datetime";
import { formatItemCount } from "@/lib/i18n";
import {
  formatMediaGroupToastPayload,
  getVisibleMediaGroups,
  runOptimisticGroupRemoval,
  useOptimisticModeration,
  type DashboardCountDeltas,
} from "@/lib/optimistic-moderation";
import { cn } from "@/lib/utils";
import { useSession } from "@/providers/SessionProvider";
import { trashRoute } from "@/router";

function getTrashGroupKey(group: MediaGroup): string {
  return group.group_id || group.items.map((item) => item.path).join("|");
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
  const optimistic = useOptimisticModeration();
  const { language, t } = useSession();
  const lastRefillKeyRef = useRef<string>("");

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

  const visible = useMemo(
    () => getVisibleMediaGroups(query.data, optimistic, "trash"),
    [query.data, optimistic],
  );

  const dayGroups = useMemo(
    () =>
      groupFeedItemsByDay(
        visible.items,
        (group) =>
          extractMediaGroupDate(group, [
            "trashed_at",
            "timestamp",
            "created_at",
            "last_modified",
          ]),
        language,
        {
          today: t("today"),
          yesterday: t("yesterday"),
        },
      ),
    [language, t, visible.items],
  );

  const multiSelect = useMultiSelect(visible.items, getTrashGroupKey);

  const settledHiddenCount = optimistic.settledHiddenByScope.trash.size;

  // If the current trash page empties while more items exist and nothing is in flight,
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

  const handleRestore = (group: MediaGroup) => {
    const paths = group.items.map((item) => item.path);
    const toastPayload = formatMediaGroupToastPayload(group, paths, {
      photo: t("photo"),
      video: t("video"),
      album: t("album"),
    });
    const dashboardDeltas = group.submitter?.is_suggestion
      ? { trash_count: -1, suggestions_count: 1 }
      : { trash_count: -1, posts_count: 1 };

    void runOptimisticGroupRemoval({
      queryClient,
      scope: "trash",
      paths,
      dashboardDeltas,
      request: () => api.restoreTrash(paths),
      successToast: {
        title: t("toastRestored"),
        description: toastPayload.description,
        source: toastPayload.source,
        intent: "restore",
      },
      errorToastTitle: t("toastRestoreFailed"),
    });
  };

  const handleDeleteForever = (group: MediaGroup) => {
    const paths = group.items.map((item) => item.path);
    const toastPayload = formatMediaGroupToastPayload(group, paths, {
      photo: t("photo"),
      video: t("video"),
      album: t("album"),
    });
    void runOptimisticGroupRemoval({
      queryClient,
      scope: "trash",
      paths,
      dashboardDeltas: { trash_count: -1 },
      request: () => api.deleteTrash(paths),
      successToast: {
        title: t("toastDeletedForever"),
        description: toastPayload.description,
        source: toastPayload.source,
        intent: "delete",
      },
      errorToastTitle: t("toastDeleteFailed"),
    });
  };

  const handleBulkRestore = useCallback(() => {
    const selectedGroups = multiSelect.selectedItems;
    if (selectedGroups.length === 0) {
      return;
    }
    const allPaths = selectedGroups.flatMap((group) =>
      group.items.map((item) => item.path),
    );
    const count = selectedGroups.length;
    const suggestionsRestored = selectedGroups.filter(
      (g) => g.submitter?.is_suggestion,
    ).length;
    const postsRestored = count - suggestionsRestored;
    const dashboardDeltas: DashboardCountDeltas = {
      trash_count: -count,
      ...(suggestionsRestored > 0
        ? { suggestions_count: suggestionsRestored }
        : {}),
      ...(postsRestored > 0 ? { posts_count: postsRestored } : {}),
    };

    multiSelect.clearSelection();

    void runOptimisticGroupRemoval({
      queryClient,
      scope: "trash",
      paths: allPaths,
      dashboardDeltas,
      request: () => api.restoreTrash(allPaths),
      successToast: {
        title: t("toastRestored"),
        description: formatItemCount(count, language),
        intent: "restore",
      },
      errorToastTitle: t("toastRestoreFailed"),
    });
  }, [language, multiSelect, queryClient, t]);

  const handleBulkDeleteForever = useCallback(() => {
    const selectedGroups = multiSelect.selectedItems;
    if (selectedGroups.length === 0) {
      return;
    }
    const allPaths = selectedGroups.flatMap((group) =>
      group.items.map((item) => item.path),
    );
    const count = selectedGroups.length;
    multiSelect.clearSelection();

    void runOptimisticGroupRemoval({
      queryClient,
      scope: "trash",
      paths: allPaths,
      dashboardDeltas: { trash_count: -count },
      request: () => api.deleteTrash(allPaths),
      successToast: {
        title: t("toastDeletedForever"),
        description: formatItemCount(count, language),
        intent: "delete",
      },
      errorToastTitle: t("toastDeleteFailed"),
    });
  }, [language, multiSelect, queryClient, t]);

  const handlePageChange = (nextPage: number) => {
    multiSelect.clearSelection();
    void navigate({
      to: "/trash",
      search: { page: nextPage },
    });
  };

  if (query.isLoading) {
    return (
      <div>
        <PageHeader title={t("trashItems")} />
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
        <PageHeader title={t("trashItems")} />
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
    (query.isFetching || optimistic.scopeCounts.trash > 0);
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
        title={t("trashItems")}
        count={visible.totalItems}
        description={headerDescription}
        actions={
          <>
            <Button
              type="button"
              variant={multiSelect.selectionMode ? "primary" : "secondary"}
              size="sm"
              disabled={visible.items.length === 0 && !multiSelect.selectionMode}
              onClick={multiSelect.toggleSelectionMode}
              aria-pressed={multiSelect.selectionMode}
            >
              <CheckSquare className="h-4 w-4" aria-hidden="true" />
              <span>{t("select")}</span>
            </Button>

            {multiSelect.selectionMode && visible.items.length > 0 ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                data-testid="header-select-all-button"
                onClick={multiSelect.toggleSelectAll}
                className="bg-accent-soft/80 text-tg-link hover:bg-accent-soft hover:text-tg-link"
              >
                <CheckCheck className="h-4 w-4" aria-hidden="true" />
                <span>
                  {multiSelect.allSelected ? t("deselectAll") : t("selectAll")}
                </span>
              </Button>
            ) : null}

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

      {multiSelect.selectedCount > 0 ? (
        <SelectionActionBar
          selectedCount={multiSelect.selectedCount}
          allSelected={multiSelect.allSelected}
          onClear={multiSelect.clearSelection}
          onToggleSelectAll={multiSelect.toggleSelectAll}
          maxWidthClassName="max-w-[680px]"
          actions={
            <>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={handleBulkRestore}
                className="rounded-full bg-accent-soft/80 text-tg-link hover:bg-accent-soft hover:text-tg-link"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t("restore")}</span>
              </Button>

              <AlertDialog>
                <AlertDialogTrigger
                  className={cn(
                    buttonClasses({ variant: "ghost", size: "sm" }),
                    "rounded-full bg-danger-soft/80 text-danger-ink hover:bg-danger-soft hover:text-danger-ink",
                  )}
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{t("deleteForever")}</span>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>
                      {t("bulkDeleteForeverTitle", {
                        count: multiSelect.selectedCount,
                      })}
                    </AlertDialogTitle>
                    <AlertDialogDescription>
                      {t("bulkDeleteForeverDescription")}
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
                    <AlertDialogAction
                      variant="danger"
                      onClick={handleBulkDeleteForever}
                    >
                      {t("deleteForever")}
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </>
          }
        />
      ) : null}

      <div className="mx-auto w-full max-w-[680px] space-y-4 pt-3.5 sm:pt-4">
        {isWaitingForRefill ? (
          <LoadingState
            label={t("loading")}
            className="weba-glass-island rounded-[24px] border-transparent bg-surface/72"
          />
        ) : visible.items.length === 0 ? (
          <EmptyState
            title={t("noTrash")}
            icon={<Trash2 className="h-5 w-5" />}
            className="weba-glass-island rounded-[24px] border-transparent bg-surface/72"
          />
        ) : (
          <div className="flex flex-col gap-4">
            {dayGroups.map((dayGroup) => (
              <div key={dayGroup.key} className="flex flex-col gap-4">
                {dayGroup.label ? (
                  <TelegramDatePill
                    sticky
                    data-testid="trash-day-divider"
                    stickyOffsetClassName={
                      multiSelect.selectedCount > 0
                        ? "top-[8rem] lg:top-[8.5rem]"
                        : undefined
                    }
                  >
                    {dayGroup.label}
                  </TelegramDatePill>
                ) : null}

                {dayGroup.items.map(({ item: group }) => {
                  const groupKey = getTrashGroupKey(group);
                  const trashedAt =
                    group.trashed_at ?? group.items[0]?.trashed_at ?? null;
                  const expiresAt =
                    group.expires_at ?? group.items[0]?.expires_at ?? null;

                  return (
                    <MediaGroupCard
                      key={groupKey}
                      group={stripTrashTimestamps(group)}
                      selectable
                      selected={multiSelect.isSelected(groupKey)}
                      selectionMode={multiSelect.selectionMode}
                      onToggleSelect={(shiftKey) =>
                        multiSelect.toggleSelect(groupKey, shiftKey)
                      }
                      scheduleInput={
                        trashedAt || expiresAt ? (
                          <div className="flex flex-wrap items-center gap-1.5">
                            {trashedAt ? (
                              <Badge variant="muted" className="tabular-nums">
                                <Clock3 className="h-3.5 w-3.5" />
                                <span>
                                  {t("trashedAt", {
                                    time: formatDisplayDate(trashedAt),
                                  })}
                                </span>
                              </Badge>
                            ) : null}
                            {expiresAt ? (
                              <Badge variant="warning" className="tabular-nums">
                                <Clock3 className="h-3.5 w-3.5" />
                                <span>
                                  {t("expiresAt", {
                                    time: formatDisplayDate(expiresAt),
                                  })}
                                </span>
                              </Badge>
                            ) : null}
                          </div>
                        ) : null
                      }
                      actionsColumns={2}
                      actions={
                        <>
                          <TelegramInlineButton
                            tone="accent"
                            onClick={() => handleRestore(group)}
                          >
                            <RotateCcw />
                            <span className="truncate">{t("restore")}</span>
                          </TelegramInlineButton>

                          <AlertDialog>
                            <AlertDialogTrigger
                              data-tone="danger"
                              className={telegramInlineButtonClasses({
                                tone: "danger",
                              })}
                            >
                              <Trash2 />
                              <span className="truncate">
                                {t("deleteForever")}
                              </span>
                            </AlertDialogTrigger>
                            <AlertDialogContent>
                              <AlertDialogHeader>
                                <AlertDialogTitle>
                                  {t("deleteForeverTitle")}
                                </AlertDialogTitle>
                                <AlertDialogDescription>
                                  {t("deleteForeverDescription")}
                                </AlertDialogDescription>
                              </AlertDialogHeader>
                              <AlertDialogFooter>
                                <AlertDialogCancel>
                                  {t("cancel")}
                                </AlertDialogCancel>
                                <AlertDialogAction
                                  variant="danger"
                                  onClick={() => handleDeleteForever(group)}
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
            ))}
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

export default TrashPage;
