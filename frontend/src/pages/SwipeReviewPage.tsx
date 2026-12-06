import { useCallback, useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FileText, Lightbulb, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { SwipeDeck, type SwipeAction } from "@/components/media/SwipeDeck";
import { Button } from "@/components/ui/Button";
import { PageHeader } from "@/components/ui/PageHeader";
import { ErrorState, LoadingState } from "@/components/ui/PageState";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/Tabs";
import { api, type MediaGroup } from "@/lib/api";
import { cn } from "@/lib/utils";
import { useSession } from "@/providers/SessionProvider";

type SwipeSourceTab = "posts" | "suggestions";

const MODERATION_INVALIDATION_KEYS = [
  "swipe-review",
  "posts",
  "suggestions",
  "batch",
  "queue",
  "trash",
  "dashboard",
  "stats",
  "events",
] as const;

export function SwipeReviewPage() {
  const { t } = useSession();
  const queryClient = useQueryClient();
  const [sourceTab, setSourceTab] = useState<SwipeSourceTab>("posts");

  const postsQuery = useQuery({
    queryKey: ["swipe-review", "posts", 1],
    queryFn: () => api.getPosts(1),
  });

  const suggestionsQuery = useQuery({
    queryKey: ["swipe-review", "suggestions", 1],
    queryFn: () => api.getSuggestions(1),
  });

  const activeQuery = sourceTab === "posts" ? postsQuery : suggestionsQuery;
  const activeData = activeQuery.data;

  // Prefetch page 2 when the active deck runs low so pagination stays seamless
  useEffect(() => {
    if (
      activeData &&
      activeData.total_pages > 1 &&
      activeData.items.length > 0 &&
      activeData.items.length <= 4
    ) {
      void queryClient.prefetchQuery({
        queryKey: ["swipe-review", sourceTab, 2],
        queryFn: () =>
          sourceTab === "posts" ? api.getPosts(2) : api.getSuggestions(2),
      });
    }
  }, [activeData, queryClient, sourceTab]);

  const mutation = useMutation({
    mutationFn: (payload: {
      action: SwipeAction;
      origin: SwipeSourceTab;
      paths: string[];
    }) => api.postAction(payload),
    onSuccess: async () => {
      await Promise.all(
        MODERATION_INVALIDATION_KEYS.map((key) =>
          queryClient.invalidateQueries({ queryKey: [key] }),
        ),
      );
    },
    onError: (error: Error) => {
      toast.error(error.message);
    },
  });

  const { mutateAsync } = mutation;

  const handleAction = useCallback(
    async (group: MediaGroup, action: SwipeAction) => {
      await mutateAsync({
        action,
        origin: sourceTab,
        paths: group.items.map((item) => item.path),
      });
    },
    [mutateAsync, sourceTab],
  );

  const handleRefresh = () => {
    void Promise.all([postsQuery.refetch(), suggestionsQuery.refetch()]);
  };

  const postsCount = postsQuery.data?.total_items ?? 0;
  const suggestionsCount = suggestionsQuery.data?.total_items ?? 0;
  const activeCount = sourceTab === "posts" ? postsCount : suggestionsCount;
  const isRefreshing = postsQuery.isFetching || suggestionsQuery.isFetching;

  const headerDescription = `${t("swipeLeft")}: ${t("reject")} · ${t("swipeRight")}: ${t("sendToBatch")} · ${t("swipeUp")}: ${t("pushNow")} · ${t("swipeDown")}: ${t("schedule")}`;

  return (
    <div className="space-y-2.5 lg:space-y-5">
      <PageHeader
        title={t("swipeReview")}
        description={headerDescription}
        count={activeData ? activeCount : undefined}
        className="hidden lg:flex"
        actions={
          <Button
            variant="outline"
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

      {/* Source switcher tabs (+ compact mobile refresh) */}
      <div className="flex items-center justify-between gap-2">
        <Tabs
          value={sourceTab}
          onValueChange={(nextValue) => {
            if (nextValue === "posts" || nextValue === "suggestions") {
              setSourceTab(nextValue);
            }
          }}
        >
          <TabsList aria-label={t("reviewDeck")}>
            <TabsTrigger value="posts">
              <FileText className="h-4 w-4" />
              <span>{t("posts")}</span>
              <span className="rounded-full bg-surface-2 px-1.5 py-0.5 font-mono text-[11px] leading-none text-text-secondary tabular-nums">
                {postsCount}
              </span>
            </TabsTrigger>
            <TabsTrigger value="suggestions">
              <Lightbulb className="h-4 w-4" />
              <span>{t("suggestions")}</span>
              <span className="rounded-full bg-surface-2 px-1.5 py-0.5 font-mono text-[11px] leading-none text-text-secondary tabular-nums">
                {suggestionsCount}
              </span>
            </TabsTrigger>
          </TabsList>
        </Tabs>

        <Button
          variant="outline"
          size="icon"
          disabled={isRefreshing}
          onClick={handleRefresh}
          aria-label={t("refresh")}
          className="h-9 w-9 shrink-0 lg:hidden"
        >
          <RefreshCw
            className={cn(
              "h-4 w-4",
              isRefreshing && "animate-spin motion-reduce:animate-none",
            )}
          />
        </Button>
      </div>

      {/* Main deck viewport */}
      {activeQuery.isLoading && !activeData ? (
        <LoadingState label={t("loading")} />
      ) : activeQuery.isError && !activeData ? (
        <ErrorState
          message={t("errorPrefix", {
            message: activeQuery.error?.message ?? t("unexpectedError"),
          })}
          retryLabel={t("retry")}
          onRetry={() => void activeQuery.refetch()}
        />
      ) : (
        <SwipeDeck
          key={sourceTab}
          groups={activeData?.items ?? []}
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
  );
}

export default SwipeReviewPage;
