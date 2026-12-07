import { useCallback, useEffect, useMemo, useRef } from "react";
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
  const search = suggestionsRoute.useSearch();
  const navigate = suggestionsRoute.useNavigate();
  const lastRefillKeyRef = useRef<string>("");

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

  if (query.isLoading && !query.data) {
    return (
      <div>
        <PageHeader title={t("suggestions")} />
        <div className="mx-auto w-full max-w-[680px] pt-5">
          <LoadingState
            label={t("loading")}
            className="shadow-[var(--tg-bubble-shadow)]"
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
            className="shadow-[var(--tg-bubble-shadow)]"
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
              variant={multiSelect.selectionMode ? "primary" : "outline"}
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
                variant="outline"
                size="sm"
                data-testid="header-select-all-button"
                onClick={multiSelect.toggleSelectAll}
                className="text-tg-link hover:bg-accent-soft hover:text-tg-link"
              >
                <CheckCheck className="h-4 w-4" aria-hidden="true" />
                <span>
                  {multiSelect.allSelected ? t("deselectAll") : t("selectAll")}
                </span>
              </Button>
            ) : null}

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
                variant="outline"
                size="sm"
                onClick={() => handleBulkAction("ok")}
                className="text-success-ink hover:bg-success-soft hover:text-success-ink"
              >
                <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t("sendToBatch")}</span>
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => handleBulkAction("schedule")}
                className="text-scheduled-ink hover:bg-scheduled-soft hover:text-scheduled-ink"
              >
                <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t("schedule")}</span>
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => handleBulkAction("notok")}
                className="text-danger-ink hover:bg-danger-soft hover:text-danger-ink"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t("moveToTrash")}</span>
              </Button>
            </>
          }
        />
      ) : (
        /* Full-bleed Telegram Web A floating-glass pinned sort bar */
        <section
          aria-label={t("sortOrder")}
          className="-mx-4 border-b border-border/80 bg-surface/90 px-4 py-2.5 backdrop-blur-md lg:-mx-6 lg:px-6"
        >
          <div className="mx-auto flex w-full max-w-[680px] flex-wrap items-center justify-between gap-2">
            <Tabs value={search.sort} onValueChange={handleSortChange}>
              <TabsList
                aria-label={t("sortOrder")}
                className="rounded-full bg-surface-2 p-1"
              >
                <TabsTrigger value="newest" className="rounded-full">
                  {t("newestFirst")}
                </TabsTrigger>
                <TabsTrigger value="oldest" className="rounded-full">
                  {t("oldestFirst")}
                </TabsTrigger>
              </TabsList>
            </Tabs>

            <span className="text-xs font-medium text-text-secondary tabular-nums">
              {t("messagesCount", { count: visible.totalItems })}
            </span>
          </div>
        </section>
      )}

      {/* Suggestion bubbles over Telegram wallpaper */}
      <div className="mx-auto w-full max-w-[680px] space-y-4 pt-4 sm:pt-5">
        {isWaitingForRefill ? (
          <LoadingState
            label={t("loading")}
            className="shadow-[var(--tg-bubble-shadow)]"
          />
        ) : visible.items.length === 0 ? (
          <EmptyState
            title={t("noSuggestions")}
            icon={<Lightbulb className="h-5 w-5" />}
            className="shadow-[var(--tg-bubble-shadow)]"
            action={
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
        ) : (
          <div
            className={cn(
              "flex flex-col gap-3.5 transition-opacity duration-150",
              query.isPlaceholderData && query.isFetching
                ? "opacity-65"
                : "opacity-100",
            )}
          >
            {visible.items.map((group) => {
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
                  onSaveCaption={(payload) => handleSaveCaption(group, payload)}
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
                          onClick={() => handleModerationAction(group, "schedule")}
                        >
                          <Clock />
                          <span className="truncate">{t("schedule")}</span>
                        </TelegramInlineButton>
                      </TelegramInlineRow>
                      <TelegramInlineRow columns={2}>
                        <TelegramInlineButton
                          tone="accent"
                          externalGlyph
                          onClick={() => handleModerationAction(group, "push")}
                        >
                          <Send />
                          <span className="truncate">{t("pushNow")}</span>
                        </TelegramInlineButton>
                        <TelegramInlineButton
                          tone="danger"
                          onClick={() => handleModerationAction(group, "notok")}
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
        )}

        <Pagination
          page={data.page}
          totalPages={data.total_pages}
          onPageChange={handlePageChange}
          className="rounded-[16px] border border-border bg-surface/90 px-4 py-2.5 shadow-[var(--tg-bubble-shadow)] backdrop-blur-md"
        />
      </div>
    </div>
  );
}

export default SuggestionsPage;
