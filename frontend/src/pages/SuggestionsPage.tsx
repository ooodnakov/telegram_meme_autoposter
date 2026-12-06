import { useEffect } from "react";
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Clock, Layers, Lightbulb, RefreshCw, Send, X } from "lucide-react";
import { toast } from "sonner";
import { MediaGroupCard } from "@/components/media/MediaGroupCard";
import { Button } from "@/components/ui/Button";
import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/PageState";
import { Pagination } from "@/components/ui/Pagination";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/Tabs";
import { api } from "@/lib/api";
import type { TranslationKey } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { useSession } from "@/providers/SessionProvider";
import { suggestionsRoute } from "@/router";

type ModerationAction = "ok" | "schedule" | "push" | "notok";

const MODERATION_INVALIDATION_KEYS = [
  "suggestions",
  "posts",
  "batch",
  "queue",
  "trash",
  "swipe-review",
  "dashboard",
  "stats",
  "events",
] as const;

const ACTION_LABEL_KEYS: Record<ModerationAction, TranslationKey> = {
  ok: "sendToBatch",
  schedule: "schedule",
  push: "pushNow",
  notok: "reject",
};

export function SuggestionsPage() {
  const { t } = useSession();
  const queryClient = useQueryClient();
  const search = suggestionsRoute.useSearch();
  const navigate = suggestionsRoute.useNavigate();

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

  const mutation = useMutation({
    mutationFn: (payload: { action: ModerationAction; paths: string[] }) =>
      api.postAction({
        action: payload.action,
        origin: "suggestions",
        paths: payload.paths,
      }),
    onSuccess: async (_result, variables) => {
      toast.success(t(ACTION_LABEL_KEYS[variables.action]));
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

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("suggestions")}
        count={data.total_items}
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

      {data.items.length === 0 ? (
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
          {data.items.map((group) => {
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
                      disabled={mutation.isPending}
                      onClick={() => mutation.mutate({ action: "ok", paths })}
                    >
                      <Layers className="h-3.5 w-3.5" />
                      <span>{t("sendToBatch")}</span>
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={mutation.isPending}
                      onClick={() =>
                        mutation.mutate({ action: "schedule", paths })
                      }
                    >
                      <Clock className="h-3.5 w-3.5" />
                      <span>{t("schedule")}</span>
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={mutation.isPending}
                      onClick={() => mutation.mutate({ action: "push", paths })}
                    >
                      <Send className="h-3.5 w-3.5" />
                      <span>{t("pushNow")}</span>
                    </Button>
                    <Button
                      size="sm"
                      variant="danger"
                      disabled={mutation.isPending}
                      onClick={() => mutation.mutate({ action: "notok", paths })}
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
