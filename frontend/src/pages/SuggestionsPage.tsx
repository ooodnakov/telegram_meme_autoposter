import { useEffect, useMemo, useRef } from "react";
import {
  keepPreviousData,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Clock, Layers, Lightbulb, RefreshCw, Send, X } from "lucide-react";
import { MediaGroupCard } from "@/components/media/MediaGroupCard";
import { Button } from "@/components/ui/Button";
import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/PageState";
import { Pagination } from "@/components/ui/Pagination";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/Tabs";
import { api, type MediaGroup } from "@/lib/api";
import {
  formatMediaGroupToastDescription,
  getModerationActionToastKey,
  getModerationDashboardDeltas,
  getVisibleMediaGroups,
  runOptimisticGroupRemoval,
  useOptimisticModeration,
} from "@/lib/optimistic-moderation";
import { cn } from "@/lib/utils";
import { useSession } from "@/providers/SessionProvider";
import { suggestionsRoute } from "@/router";

type ModerationAction = "ok" | "schedule" | "push" | "notok";

export function SuggestionsPage() {
  const { t } = useSession();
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
        description: formatMediaGroupToastDescription(group, paths),
      },
      errorToastTitle: t("toastActionFailed"),
    });
  };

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
    void navigate({
      search: (prev) => ({ ...prev, page: nextPage }),
    });
    window.scrollTo({ top: 0, behavior: "auto" });
  };

  if (query.isLoading && !query.data) {
    return (
      <div className="space-y-6">
        <PageHeader title={t("suggestions")} />
        <LoadingState label={t("loading")} />
      </div>
    );
  }

  if (query.isError && !query.data) {
    return (
      <div className="space-y-6">
        <PageHeader title={t("suggestions")} />
        <ErrorState
          message={t("errorPrefix", {
            message: query.error?.message ?? t("unexpectedError"),
          })}
          retryLabel={t("retry")}
          onRetry={() => void query.refetch()}
        />
      </div>
    );
  }

  const data = query.data!;
  const isWaitingForRefill =
    visible.items.length === 0 &&
    visible.totalItems > 0 &&
    (query.isFetching || optimistic.scopeCounts.suggestions > 0);

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("suggestions")}
        count={visible.totalItems}
        actions={
          <>
            <Tabs value={search.sort} onValueChange={handleSortChange}>
              <TabsList aria-label={t("sortOrder")}>
                <TabsTrigger value="newest">{t("newestFirst")}</TabsTrigger>
                <TabsTrigger value="oldest">{t("oldestFirst")}</TabsTrigger>
              </TabsList>
            </Tabs>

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

      {isWaitingForRefill ? (
        <LoadingState label={t("loading")} />
      ) : visible.items.length === 0 ? (
        <EmptyState
          title={t("noSuggestions")}
          icon={<Lightbulb className="h-5 w-5" />}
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
            "grid grid-cols-1 gap-4 transition-opacity duration-150 xl:grid-cols-2",
            query.isPlaceholderData && query.isFetching ? "opacity-65" : "opacity-100",
          )}
        >
          {visible.items.map((group) => {
            const paths = group.items.map((item) => item.path);
            const groupKey = group.group_id || paths.join("|");
            return (
              <MediaGroupCard
                key={groupKey}
                group={group}
                actions={
                  <>
                    <Button
                      size="sm"
                      variant="success"
                      onClick={() => handleModerationAction(group, "ok")}
                    >
                      <Layers className="h-3.5 w-3.5" />
                      <span>{t("sendToBatch")}</span>
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => handleModerationAction(group, "schedule")}
                    >
                      <Clock className="h-3.5 w-3.5" />
                      <span>{t("schedule")}</span>
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => handleModerationAction(group, "push")}
                    >
                      <Send className="h-3.5 w-3.5" />
                      <span>{t("pushNow")}</span>
                    </Button>
                    <Button
                      size="sm"
                      variant="danger"
                      onClick={() => handleModerationAction(group, "notok")}
                    >
                      <X className="h-3.5 w-3.5" />
                      <span>{t("reject")}</span>
                    </Button>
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
      />
    </div>
  );
}

export default SuggestionsPage;
