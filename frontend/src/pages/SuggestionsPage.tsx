import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  keepPreviousData,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  CheckCheck,
  CheckSquare,
  Clock,
  Layers,
  Lightbulb,
  RefreshCw,
  Send,
  Trash2,
  X,
} from "lucide-react";
import type { CaptionSavePayload } from "@/components/media/CaptionEditor";
import {
  extractMediaGroupDate,
  groupFeedItemsByDay,
} from "@/components/media/feed-dates";
import { FeedScrollFab } from "@/components/media/FeedScrollFab";
import {
  MediaGroupCard,
  TelegramInlineButton,
  TelegramInlineRow,
} from "@/components/media/MediaGroupCard";
import { SelectionActionBar } from "@/components/media/SelectionActionBar";
import { Button } from "@/components/ui/Button";
import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/PageState";
import { Pagination } from "@/components/ui/Pagination";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/Tabs";
import { TelegramDatePill } from "@/components/ui/TelegramInlineKeyboard";
import { useLiveStreamState } from "@/hooks/useLiveStream";
import { useMultiSelect } from "@/hooks/useMultiSelect";
import { api, type BulkActionResponse, type MediaGroup } from "@/lib/api";
import { formatItemCount } from "@/lib/i18n";
import {
  formatMediaGroupToastPayload,
  getModerationActionToastIntent,
  getModerationActionToastKey,
  getModerationDashboardDeltas,
  getVisibleMediaGroups,
  runOptimisticCaptionUpdate,
  runOptimisticGroupRemoval,
  scaleDashboardDeltas,
  useOptimisticModeration,
} from "@/lib/optimistic-moderation";
import { cn } from "@/lib/utils";
import { useSession } from "@/providers/SessionProvider";
import { suggestionsRoute } from "@/router";

type ModerationAction = "ok" | "schedule" | "push" | "notok";
type BulkAction = "ok" | "schedule" | "notok";

function getSuggestionGroupKey(group: MediaGroup): string {
  return group.group_id || group.items.map((item) => item.path).join("|");
}

export function SuggestionsPage() {
  const { language, t } = useSession();
  const queryClient = useQueryClient();
  const optimistic = useOptimisticModeration();
  const { lastSnapshot } = useLiveStreamState();
  const search = suggestionsRoute.useSearch();
  const navigate = suggestionsRoute.useNavigate();
  const lastRefillKeyRef = useRef<string>("");
  const baselineSuggestionsCountRef = useRef<number | null>(null);
  const [newSuggestionsCount, setNewSuggestionsCount] = useState(0);

  useEffect(() => {
    const count = lastSnapshot?.suggestions_count;
    if (typeof count !== "number") {
      return;
    }
    if (baselineSuggestionsCountRef.current === null) {
      baselineSuggestionsCountRef.current = count;
      return;
    }
    if (count > baselineSuggestionsCountRef.current) {
      setNewSuggestionsCount(
        (prev) => prev + (count - baselineSuggestionsCountRef.current!),
      );
    }
    baselineSuggestionsCountRef.current = count;
  }, [lastSnapshot]);

  const query = useQuery({
    queryKey: ["suggestions", search.page, search.sort],
    queryFn: () => api.getSuggestions(search.page, search.sort),
    placeholderData: keepPreviousData,
  });

  // Sync URL when server clamps page number after items are moderated
  useEffect(() => {
    if (
      query.data &&
      !query.isPlaceholderData &&
      query.data.page !== search.page
    ) {
      void navigate({
        search: (prev) => ({ ...prev, page: query.data.page }),
        replace: true,
      });
    }
  }, [navigate, query.data, query.isPlaceholderData, search.page]);

  const visible = useMemo(
    () => getVisibleMediaGroups(query.data, optimistic, "suggestions"),
    [query.data, optimistic],
  );

  const dayGroups = useMemo(
    () =>
      groupFeedItemsByDay(
        visible.items,
        extractMediaGroupDate,
        language,
        {
          today: t("today"),
          yesterday: t("yesterday"),
        },
      ),
    [language, t, visible.items],
  );

  const multiSelect = useMultiSelect(visible.items, getSuggestionGroupKey);

  const settledHiddenCount = optimistic.settledHiddenByScope.suggestions.size;

  // If the current page empties while more items exist on subsequent pages and nothing is in flight,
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
      const refillKey = `${search.page}:${visible.totalItems}`;
      if (lastRefillKeyRef.current !== refillKey) {
        lastRefillKeyRef.current = refillKey;
        void query.refetch();
      }
    }
  }, [
    optimistic.inFlightCount,
    query,
    search.page,
    settledHiddenCount,
    visible.items.length,
    visible.totalItems,
  ]);

  const handleModerationAction = (
    group: MediaGroup,
    action: ModerationAction,
  ) => {
    const paths = group.items.map((item) => item.path);
    const toastPayload = formatMediaGroupToastPayload(group, paths, {
      photo: t("photo"),
      video: t("video"),
      album: t("album"),
    });
    void runOptimisticGroupRemoval({
      queryClient,
      scope: "suggestions",
      paths,
      dashboardDeltas: getModerationDashboardDeltas("suggestions", action),
      request: () =>
        api.postAction({
          action,
          origin: "suggestions",
          paths,
        }),
      successToast: {
        title: t(getModerationActionToastKey(action)),
        description: toastPayload.description,
        source: toastPayload.source,
        intent: getModerationActionToastIntent(action),
      },
      undo:
        action === "ok" || action === "schedule" || action === "notok"
          ? {
              action,
              label: t("undo"),
              successTitle: t("toastUndone"),
              errorTitle: t("toastUndoFailed"),
              description: toastPayload.description,
              source: toastPayload.source,
            }
          : undefined,
      errorToastTitle: t("toastActionFailed"),
    });
  };

  const handleBulkAction = useCallback(
    (action: BulkAction) => {
      const selectedGroups = multiSelect.selectedItems;
      if (selectedGroups.length === 0) {
        return;
      }
      const groupsPayload = selectedGroups.map((group) =>
        group.items.map((item) => item.path),
      );
      const allPaths = groupsPayload.flat();
      const count = selectedGroups.length;
      multiSelect.clearSelection();

      void runOptimisticGroupRemoval({
        queryClient,
        scope: "suggestions",
        paths: allPaths,
        dashboardDeltas: scaleDashboardDeltas(
          getModerationDashboardDeltas("suggestions", action),
          count,
        ),
        request: () =>
          api.bulkAction({
            action,
            origin: "suggestions",
            groups: groupsPayload,
          }),
        successToast: {
          title: t(getModerationActionToastKey(action)),
          description: formatItemCount(count, language),
          intent: getModerationActionToastIntent(action),
        },
        resolveSuccessToast: (result) => {
          const bulk = result as BulkActionResponse | undefined;
          if (bulk && typeof bulk.processed === "number") {
            const failed = typeof bulk.failed === "number" ? bulk.failed : 0;
            return {
              description:
                failed > 0
                  ? t("toastBulkPartial", { processed: bulk.processed, failed })
                  : t("toastBulkSuccess", { count: bulk.processed }),
            };
          }
          return undefined;
        },
        undo: {
          action,
          label: t("undo"),
          successTitle: t("toastUndone"),
          errorTitle: t("toastUndoFailed"),
          description: formatItemCount(count, language),
        },
        errorToastTitle: t("toastActionFailed"),
      });
    },
    [language, multiSelect, queryClient, t],
  );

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

  const handleSortChange = (nextSort: string) => {
    if (nextSort !== "newest" && nextSort !== "oldest") {
      return;
    }
    if (nextSort === search.sort) {
      return;
    }
    void navigate({
      search: (prev) => ({ ...prev, sort: nextSort, page: 1 }),
    });
  };

  const handlePageChange = (nextPage: number) => {
    multiSelect.clearSelection();
    void navigate({
      search: (prev) => ({ ...prev, page: nextPage }),
    });
    window.scrollTo({ top: 0, behavior: "auto" });
  };

  const handleRefresh = () => {
    setNewSuggestionsCount(0);
    void query.refetch();
  };

  const handleLoadNewSuggestions = () => {
    setNewSuggestionsCount(0);
    void query.refetch();
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  if (query.isLoading && !query.data) {
    return (
      <div>
        <PageHeader title={t("suggestions")} />
        <div className="mx-auto w-full max-w-[680px] pt-5">
          <LoadingState
            label={t("loading")}
            className="weba-glass-island rounded-[24px] border-transparent bg-surface/72"
          />
        </div>
      </div>
    );
  }

  if (query.isError && !query.data) {
    return (
      <div>
        <PageHeader title={t("suggestions")} />
        <div className="mx-auto w-full max-w-[680px] pt-5">
          <ErrorState
            message={t("errorPrefix", {
              message: query.error?.message ?? t("unexpectedError"),
            })}
            retryLabel={t("retry")}
            onRetry={() => void query.refetch()}
            className="weba-glass-island rounded-[24px] border-transparent bg-surface/72"
          />
        </div>
      </div>
    );
  }

  const data = query.data!;
  const isWaitingForRefill =
    visible.items.length === 0 &&
    visible.totalItems > 0 &&
    (query.isFetching || optimistic.scopeCounts.suggestions > 0);

  return (
    <div>
      <PageHeader
        title={t("suggestions")}
        count={visible.totalItems}
        description={formatItemCount(visible.totalItems, language)}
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
              onClick={handleRefresh}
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
                onClick={() => handleBulkAction("ok")}
                className="rounded-full bg-success-soft/80 text-success-ink hover:bg-success-soft hover:text-success-ink"
              >
                <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t("sendToBatch")}</span>
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => handleBulkAction("schedule")}
                className="rounded-full bg-scheduled-soft/80 text-scheduled-ink hover:bg-scheduled-soft hover:text-scheduled-ink"
              >
                <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t("schedule")}</span>
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => handleBulkAction("notok")}
                className="rounded-full bg-danger-soft/80 text-danger-ink hover:bg-danger-soft hover:text-danger-ink"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t("moveToTrash")}</span>
              </Button>
            </>
          }
        />
      ) : (
        /* Floating Telegram Web A Liquid Glass sort bar */
        <section
          aria-label={t("sortOrder")}
          className="mx-auto mt-2.5 flex w-full max-w-[680px] min-w-0 flex-wrap items-center justify-between gap-2"
        >
          <Tabs
            value={search.sort}
            onValueChange={handleSortChange}
            className="max-w-full"
          >
            <TabsList glass aria-label={t("sortOrder")} className="max-w-full p-1">
              <TabsTrigger value="newest" className="rounded-full">
                {t("newestFirst")}
              </TabsTrigger>
              <TabsTrigger value="oldest" className="rounded-full">
                {t("oldestFirst")}
              </TabsTrigger>
            </TabsList>
          </Tabs>

          <span className="weba-glass-pill inline-flex h-9 items-center px-3.5 text-xs font-medium text-text-secondary tabular-nums">
            {t("messagesCount", { count: visible.totalItems })}
          </span>
        </section>
      )}

      {/* Suggestion bubbles over Telegram wallpaper */}
      <div className="mx-auto w-full max-w-[680px] space-y-4 pt-3.5 sm:pt-4">
        {isWaitingForRefill ? (
          <LoadingState
            label={t("loading")}
            className="weba-glass-island rounded-[24px] border-transparent bg-surface/72"
          />
        ) : visible.items.length === 0 ? (
          <EmptyState
            title={t("noSuggestions")}
            icon={<Lightbulb className="h-5 w-5" />}
            className="weba-glass-island rounded-[24px] border-transparent bg-surface/72"
            action={
              <Button
                variant="secondary"
                size="sm"
                disabled={query.isFetching}
                onClick={handleRefresh}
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
        ) : (
          <div
            className={cn(
              "flex flex-col gap-3.5 transition-opacity duration-150",
              query.isPlaceholderData && query.isFetching
                ? "opacity-65"
                : "opacity-100",
            )}
          >
            {dayGroups.map((dayGroup) => (
              <div key={dayGroup.key} className="flex flex-col gap-3.5">
                {dayGroup.label ? (
                  <TelegramDatePill
                    sticky
                    data-testid="suggestions-day-divider"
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
                  const groupKey = getSuggestionGroupKey(group);
                  return (
                    <MediaGroupCard
                      key={groupKey}
                      group={group}
                      selectable
                      selected={multiSelect.isSelected(groupKey)}
                      selectionMode={multiSelect.selectionMode}
                      onToggleSelect={(shiftKey) =>
                        multiSelect.toggleSelect(groupKey, shiftKey)
                      }
                      onSaveCaption={(payload) =>
                        handleSaveCaption(group, payload)
                      }
                      actionsColumns={1}
                      actions={
                        <>
                          <TelegramInlineRow columns={2}>
                            <TelegramInlineButton
                              tone="success"
                              onClick={() => handleModerationAction(group, "ok")}
                            >
                              <Layers />
                              <span className="truncate">{t("sendToBatch")}</span>
                            </TelegramInlineButton>
                            <TelegramInlineButton
                              tone="scheduled"
                              onClick={() =>
                                handleModerationAction(group, "schedule")
                              }
                            >
                              <Clock />
                              <span className="truncate">{t("schedule")}</span>
                            </TelegramInlineButton>
                          </TelegramInlineRow>
                          <TelegramInlineRow columns={2}>
                            <TelegramInlineButton
                              tone="accent"
                              externalGlyph
                              onClick={() =>
                                handleModerationAction(group, "push")
                              }
                            >
                              <Send />
                              <span className="truncate">{t("pushNow")}</span>
                            </TelegramInlineButton>
                            <TelegramInlineButton
                              tone="danger"
                              onClick={() =>
                                handleModerationAction(group, "notok")
                              }
                            >
                              <X />
                              <span className="truncate">{t("reject")}</span>
                            </TelegramInlineButton>
                          </TelegramInlineRow>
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
          page={data.page}
          totalPages={data.total_pages}
          onPageChange={handlePageChange}
          className="weba-glass rounded-[22px] px-4 py-2.5"
        />
      </div>

      <FeedScrollFab
        newCount={newSuggestionsCount}
        onAction={
          newSuggestionsCount > 0 ? handleLoadNewSuggestions : undefined
        }
      />
    </div>
  );
}

export default SuggestionsPage;
