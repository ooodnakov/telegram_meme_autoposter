import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { FileText, Lightbulb, Loader2, RefreshCw } from "lucide-react";
import { SwipeDeck, type SwipeAction } from "@/components/media/SwipeDeck";
import { Button } from "@/components/ui/Button";
import { PageHeader } from "@/components/ui/PageHeader";
import { ErrorState, LoadingState } from "@/components/ui/PageState";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/Tabs";
import { api, type MediaGroup } from "@/lib/api";
import {
  formatMediaGroupToastPayload,
  getModerationActionToastIntent,
  getModerationActionToastKey,
  getModerationDashboardDeltas,
  getVisibleMediaGroups,
  isMediaGroupHidden,
  runOptimisticGroupRemoval,
  useOptimisticModeration,
} from "@/lib/optimistic-moderation";
import { cn } from "@/lib/utils";
import { useSession } from "@/providers/SessionProvider";

type SwipeSourceTab = "posts" | "suggestions";

const PREFETCH_REMAINING_THRESHOLD = 5;
const SWIPE_IMAGE_PRELOAD_COUNT = 3;

function getGroupKey(group: MediaGroup): string {
  return group.group_id || group.items.map((item) => item.path).join("|");
}

export function SwipeReviewPage() {
  const { t } = useSession();
  const queryClient = useQueryClient();
  const optimistic = useOptimisticModeration();
  const [sourceTab, setSourceTab] = useState<SwipeSourceTab>("posts");
  const lastRefillKeyRef = useRef<string>("");
  const preloadedUrlsRef = useRef<Set<string>>(new Set());

  const postsQuery = useQuery({
    queryKey: ["swipe-review", "posts", 1],
    queryFn: () => api.getPosts(1),
  });

  const suggestionsQuery = useQuery({
    queryKey: ["swipe-review", "suggestions", 1],
    queryFn: () => api.getSuggestions(1),
  });

  const postsVisible = useMemo(
    () => getVisibleMediaGroups(postsQuery.data, optimistic, "posts"),
    [postsQuery.data, optimistic],
  );
  const suggestionsVisible = useMemo(
    () => getVisibleMediaGroups(suggestionsQuery.data, optimistic, "suggestions"),
    [suggestionsQuery.data, optimistic],
  );

  const activeQuery = sourceTab === "posts" ? postsQuery : suggestionsQuery;
  const activeData = activeQuery.data;
  const activePrimaryVisible =
    sourceTab === "posts" ? postsVisible : suggestionsVisible;

  const hasMorePages = Boolean(
    activeData &&
      (activeData.total_pages > 1 ||
        activePrimaryVisible.totalItems > activePrimaryVisible.items.length),
  );

  const shouldPrefetchNextPage = Boolean(
    hasMorePages &&
      activePrimaryVisible.items.length <= PREFETCH_REMAINING_THRESHOLD,
  );

  // Seamlessly prefetch page 2 when remaining visible cards drop to <= 5 so rapid swiping never stalls
  const nextPageQuery = useQuery({
    queryKey: ["swipe-review", sourceTab, 2],
    queryFn: () =>
      sourceTab === "posts" ? api.getPosts(2) : api.getSuggestions(2),
    enabled: shouldPrefetchNextPage,
  });

  const { visibleGroups, extraHiddenOnNextPage } = useMemo(() => {
    const merged: MediaGroup[] = [...activePrimaryVisible.items];
    const nextItems = nextPageQuery.data?.items;
    if (!nextItems || nextItems.length === 0) {
      return { visibleGroups: merged, extraHiddenOnNextPage: 0 };
    }

    const primaryKeys = new Set(
      (activeData?.items ?? []).map(getGroupKey),
    );
    const seenKeys = new Set(merged.map(getGroupKey));
    let extraHidden = 0;

    for (const group of nextItems) {
      const key = getGroupKey(group);
      if (isMediaGroupHidden(optimistic, sourceTab, group)) {
        if (!primaryKeys.has(key)) {
          extraHidden += 1;
        }
        continue;
      }
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        merged.push(group);
      }
    }
    return { visibleGroups: merged, extraHiddenOnNextPage: extraHidden };
  }, [
    activeData?.items,
    activePrimaryVisible.items,
    nextPageQuery.data,
    optimistic,
    sourceTab,
  ]);

  const postsCount =
    sourceTab === "posts"
      ? Math.max(0, postsVisible.totalItems - extraHiddenOnNextPage)
      : postsVisible.totalItems;
  const suggestionsCount =
    sourceTab === "suggestions"
      ? Math.max(0, suggestionsVisible.totalItems - extraHiddenOnNextPage)
      : suggestionsVisible.totalItems;
  const activeCount = sourceTab === "posts" ? postsCount : suggestionsCount;
  const pendingCount =
    optimistic.scopeCounts.posts + optimistic.scopeCounts.suggestions;
  const settledHiddenCount = optimistic.settledHiddenByScope[sourceTab].size;

  // If visible deck emptied while more items exist on subsequent pages and nothing is in flight,
  // trigger at most one clean refill without looping on dataUpdatedAt.
  useEffect(() => {
    if (visibleGroups.length > 0) {
      lastRefillKeyRef.current = "";
      return;
    }
    if (
      activeData &&
      activeCount > 0 &&
      !activeQuery.isFetching &&
      !nextPageQuery.isFetching &&
      optimistic.inFlightCount === 0 &&
      settledHiddenCount === 0
    ) {
      const refillKey = `${sourceTab}:${activeCount}`;
      if (lastRefillKeyRef.current !== refillKey) {
        lastRefillKeyRef.current = refillKey;
        void activeQuery.refetch();
      }
    }
  }, [
    activeCount,
    activeData,
    activeQuery,
    nextPageQuery.isFetching,
    optimistic.inFlightCount,
    settledHiddenCount,
    sourceTab,
    visibleGroups.length,
  ]);

  // Preload the next 3 upcoming image URLs so rapid swiping has zero decode flicker.
  useEffect(() => {
    if (typeof Image === "undefined" || visibleGroups.length <= 1) {
      return;
    }
    const urlsToPreload: string[] = [];
    for (let i = 1; i < visibleGroups.length && urlsToPreload.length < SWIPE_IMAGE_PRELOAD_COUNT; i += 1) {
      const candidate = visibleGroups[i]?.items.find(
        (item) => item.kind === "image" && item.url?.trim(),
      );
      if (candidate?.url && !urlsToPreload.includes(candidate.url)) {
        urlsToPreload.push(candidate.url);
      }
    }
    for (const url of urlsToPreload) {
      if (preloadedUrlsRef.current.has(url)) {
        continue;
      }
      preloadedUrlsRef.current.add(url);
      const img = new Image();
      img.decoding = "async";
      img.src = url;
    }
  }, [visibleGroups]);

  const handleAction = useCallback(
    (group: MediaGroup, action: SwipeAction) => {
      const paths = group.items.map((item) => item.path);
      const toastPayload = formatMediaGroupToastPayload(group, paths, {
        photo: t("photo"),
        video: t("video"),
        album: t("album"),
      });
      void runOptimisticGroupRemoval({
        queryClient,
        scope: sourceTab,
        paths,
        dashboardDeltas: getModerationDashboardDeltas(sourceTab, action),
        request: () =>
          api.postAction({
            action,
            origin: sourceTab,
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
    },
    [queryClient, sourceTab, t],
  );

  const handleRefresh = () => {
    void Promise.all([postsQuery.refetch(), suggestionsQuery.refetch()]);
  };

  const isRefreshing = postsQuery.isFetching || suggestionsQuery.isFetching;
  const isWaitingForRefill =
    Boolean(activeData) &&
    visibleGroups.length === 0 &&
    activeCount > 0 &&
    (activeQuery.isFetching || nextPageQuery.isFetching || pendingCount > 0);

  const headerDescription = `${t("swipeLeft")}: ${t("reject")} · ${t("swipeRight")}: ${t("sendToBatch")} · ${t("swipeUp")}: ${t("pushNow")} · ${t("swipeDown")}: ${t("schedule")}`;

  return (
    <div>
      <PageHeader
        title={t("swipeReview")}
        description={headerDescription}
        count={activeData ? activeCount : undefined}
        className="hidden lg:flex"
        actions={
          <Button
            variant="secondary"
            size="sm"
            disabled={isRefreshing}
            onClick={handleRefresh}
          >
            <RefreshCw
              className={cn(
                "h-4 w-4",
                isRefreshing && "animate-spin motion-reduce:animate-none",
              )}
            />
            <span>{t("refresh")}</span>
          </Button>
        }
      />

      {/* Floating Telegram Web A Liquid Glass source switcher row */}
      <section
        aria-label={t("reviewDeck")}
        className="mx-auto mt-2 flex w-full max-w-2xl min-w-0 items-center justify-between gap-2"
      >
        <Tabs
          value={sourceTab}
          onValueChange={(nextValue) => {
            if (nextValue === "posts" || nextValue === "suggestions") {
              setSourceTab(nextValue);
            }
          }}
          className="min-w-0 max-w-full flex-1 sm:flex-initial"
        >
          <TabsList
            glass
            aria-label={t("reviewDeck")}
            className="flex w-full max-w-full p-1 sm:inline-flex sm:w-auto"
          >
            <TabsTrigger
              value="posts"
              className="h-9 min-w-0 flex-1 rounded-full px-3 text-[13.5px] sm:flex-initial"
            >
              <FileText className="h-4 w-4 shrink-0" />
              <span className="truncate">{t("posts")}</span>
              <span className="font-mono text-[11.5px] leading-none opacity-75 tabular-nums">
                {postsCount}
              </span>
            </TabsTrigger>
            <TabsTrigger
              value="suggestions"
              className="h-9 min-w-0 flex-1 rounded-full px-3 text-[13.5px] sm:flex-initial"
            >
              <Lightbulb className="h-4 w-4 shrink-0" />
              <span className="truncate">{t("suggestions")}</span>
              <span className="font-mono text-[11.5px] leading-none opacity-75 tabular-nums">
                {suggestionsCount}
              </span>
            </TabsTrigger>
          </TabsList>
        </Tabs>

        <div className="flex shrink-0 items-center gap-2">
          {pendingCount > 0 ? (
            <span
              data-testid="swipe-sync-pill"
              role="status"
              aria-live="polite"
              className="weba-glass-pill inline-flex h-10 shrink-0 items-center gap-1.5 px-3 text-xs font-semibold text-tg-link tabular-nums"
            >
              <Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" />
              <span>{t("syncingCount", { count: pendingCount })}</span>
            </span>
          ) : null}

          <button
            type="button"
            disabled={isRefreshing}
            onClick={handleRefresh}
            aria-label={t("refresh")}
            className="weba-glass-pill tap-pressable inline-flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center text-text-secondary transition-colors duration-150 hover:bg-hover/70 hover:text-text disabled:pointer-events-none disabled:opacity-45 lg:hidden"
          >
            <RefreshCw
              className={cn(
                "h-4 w-4",
                isRefreshing && "animate-spin motion-reduce:animate-none",
              )}
            />
          </button>
        </div>
      </section>

      {/* Main Telegram swipe bubble viewport over wallpaper */}
      <div className="pt-3 lg:pt-4">
        {activeQuery.isLoading && !activeData ? (
          <div className="mx-auto w-full max-w-2xl">
            <LoadingState
              label={t("loading")}
              className="weba-glass-island rounded-[24px] border-transparent bg-surface/72"
            />
          </div>
        ) : activeQuery.isError && !activeData ? (
          <div className="mx-auto w-full max-w-2xl">
            <ErrorState
              message={t("errorPrefix", {
                message: activeQuery.error?.message ?? t("unexpectedError"),
              })}
              retryLabel={t("retry")}
              onRetry={() => void activeQuery.refetch()}
              className="weba-glass-island rounded-[24px] border-transparent bg-surface/72"
            />
          </div>
        ) : isWaitingForRefill ? (
          <div className="mx-auto w-full max-w-2xl">
            <LoadingState
              label={t("loading")}
              className="weba-glass-island rounded-[24px] border-transparent bg-surface/72"
            />
          </div>
        ) : (
          <SwipeDeck
            key={sourceTab}
            groups={visibleGroups}
            totalItems={activeCount}
            onAction={handleAction}
            isRefreshing={isRefreshing}
            onRefresh={handleRefresh}
            emptyTitle={sourceTab === "posts" ? t("noPosts") : t("noSuggestions")}
            emptyDescription={
              sourceTab === "posts" && suggestionsCount > 0
                ? t("swipeSuggestionsHint", { count: suggestionsCount })
                : sourceTab === "suggestions" && postsCount > 0
                  ? t("swipePostsHint", { count: postsCount })
                  : undefined
            }
            emptyAction={
              sourceTab === "posts" && suggestionsCount > 0 ? (
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => setSourceTab("suggestions")}
                >
                  <Lightbulb className="h-4 w-4" />
                  <span>{t("suggestions")}</span>
                </Button>
              ) : sourceTab === "suggestions" && postsCount > 0 ? (
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => setSourceTab("posts")}
                >
                  <FileText className="h-4 w-4" />
                  <span>{t("posts")}</span>
                </Button>
              ) : undefined
            }
          />
        )}
      </div>
    </div>
  );
}

export default SwipeReviewPage;
