import { useEffect, useMemo, useRef } from "react";
import {
  keepPreviousData,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Clock, Layers, Lightbulb, RefreshCw, Send, X } from "lucide-react";
import {
  MediaGroupCard,
  TelegramInlineButton,
  TelegramInlineRow,
} from "@/components/media/MediaGroupCard";
import { Button } from "@/components/ui/Button";
import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/PageState";
import { Pagination } from "@/components/ui/Pagination";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/Tabs";
import { api, type MediaGroup } from "@/lib/api";
import { formatItemCount } from "@/lib/i18n";
import {
  formatMediaGroupToastPayload,
  getModerationActionToastIntent,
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

      {/* Full-bleed Telegram pinned sort bar */}
      <section
        aria-label={t("sortOrder")}
        className="-mx-4 border-b border-border bg-surface/95 px-4 py-2.5 backdrop-blur-sm lg:-mx-6 lg:px-6"
      >
        <div className="mx-auto flex w-full max-w-[680px] flex-wrap items-center justify-between gap-2">
          <Tabs value={search.sort} onValueChange={handleSortChange}>
            <TabsList aria-label={t("sortOrder")}>
              <TabsTrigger value="newest">{t("newestFirst")}</TabsTrigger>
              <TabsTrigger value="oldest">{t("oldestFirst")}</TabsTrigger>
            </TabsList>
          </Tabs>

          <span className="text-xs font-medium text-text-secondary tabular-nums">
            {t("messagesCount", { count: visible.totalItems })}
          </span>
        </div>
      </section>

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
              const paths = group.items.map((item) => item.path);
              const groupKey = group.group_id || paths.join("|");
              return (
                <MediaGroupCard
                  key={groupKey}
                  group={group}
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
          className="rounded-[14px] border border-border bg-surface/95 px-4 py-2.5 shadow-[var(--tg-bubble-shadow)] backdrop-blur-sm"
        />
      </div>
    </div>
  );
}

export default SuggestionsPage;
