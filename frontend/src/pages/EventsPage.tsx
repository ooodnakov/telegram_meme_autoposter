import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { RefreshCw, Search, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { EventFeed } from "@/components/events/EventFeed";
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
import { Card } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { PageHeader } from "@/components/ui/PageHeader";
import { ErrorState, LoadingState } from "@/components/ui/PageState";
import { Pagination } from "@/components/ui/Pagination";
import { Select } from "@/components/ui/Select";
import { api } from "@/lib/api";
import { formatItemCount } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { useSession } from "@/providers/SessionProvider";
import { eventsRoute } from "@/router";

export function EventsPage() {
  const { page, q, origin } = eventsRoute.useSearch();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { language, t } = useSession();

  const [searchInput, setSearchInput] = useState(q);
  const lastCommittedQueryRef = useRef(q);

  useEffect(() => {
    if (lastCommittedQueryRef.current !== q) {
      lastCommittedQueryRef.current = q;
      setSearchInput(q);
    }
  }, [q]);

  const deferredQuery = useDeferredValue(q.trim());

  const query = useQuery({
    queryKey: ["events", page, deferredQuery, origin],
    queryFn: () =>
      api.getEvents(page, {
        q: deferredQuery,
        origin,
      }),
    placeholderData: (previousData) => previousData,
  });

  useEffect(() => {
    if (query.data && !query.isPlaceholderData && query.data.page !== page) {
      void navigate({
        to: "/events",
        search: { page: query.data.page, q, origin },
        replace: true,
      });
    }
  }, [navigate, origin, page, q, query.data, query.isPlaceholderData]);

  const resetMutation = useMutation({
    mutationFn: () => api.resetEvents(),
    onSuccess: async () => {
      toast.success(t("resetDone"));
      if (page !== 1 || q !== "" || origin !== "all") {
        lastCommittedQueryRef.current = "";
        setSearchInput("");
        void navigate({
          to: "/events",
          search: { page: 1, q: "", origin: "all" },
          replace: true,
        });
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["events"] }),
        queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
      ]);
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const events = query.data?.items;
  const serverOrigins = query.data?.origins;

  const originOptions = useMemo(() => {
    const baseOrigins =
      serverOrigins && serverOrigins.length > 0
        ? serverOrigins
        : (events ?? [])
            .map((event) => event.origin)
            .filter((value): value is string => Boolean(value));

    const uniqueOrigins = new Set(baseOrigins);
    if (origin !== "all") {
      uniqueOrigins.add(origin);
    }

    return [
      { value: "all", label: t("allOrigins") },
      ...Array.from(uniqueOrigins)
        .sort((left, right) => left.localeCompare(right))
        .map((value) => ({ value, label: value })),
    ];
  }, [events, origin, serverOrigins, t]);

  const handleSearchChange = (nextValue: string) => {
    setSearchInput(nextValue);
    lastCommittedQueryRef.current = nextValue;
    void navigate({
      to: "/events",
      search: { page: 1, q: nextValue, origin },
      replace: true,
    });
  };

  const handleOriginChange = (nextOrigin: string) => {
    void navigate({
      to: "/events",
      search: { page: 1, q, origin: nextOrigin },
      replace: true,
    });
  };

  const handleClearFilters = () => {
    setSearchInput("");
    lastCommittedQueryRef.current = "";
    void navigate({
      to: "/events",
      search: { page: 1, q: "", origin: "all" },
      replace: true,
    });
  };

  const handlePageChange = (nextPage: number) => {
    void navigate({
      to: "/events",
      search: { page: nextPage, q, origin },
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

  const visibleEvents = events ?? [];
  const activeFilters = deferredQuery.length > 0 || origin !== "all";
  const affectedItems = visibleEvents.reduce(
    (total, event) => total + event.items.length,
    0,
  );
  const uniqueActors = new Set(
    visibleEvents
      .map((event) => event.actor)
      .filter((actor): actor is string | number => actor != null && actor !== ""),
  ).size;

  const headerDescription = activeFilters
    ? t("matchingEvents", { count: query.data.total_items })
    : formatItemCount(query.data.total_items, language);

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("recentEvents")}
        count={query.data.total_items}
        description={headerDescription}
        actions={
          <>
            {activeFilters ? (
              <Button variant="ghost" size="sm" onClick={handleClearFilters}>
                {t("clearFilters")}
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

            <AlertDialog>
              <AlertDialogTrigger
                disabled={resetMutation.isPending}
                className={buttonClasses({
                  variant: "outline",
                  size: "sm",
                  className:
                    "text-danger-ink hover:bg-danger-soft hover:border-transparent",
                })}
              >
                <Trash2 className="h-4 w-4" />
                <span>
                  {resetMutation.isPending ? t("resetting") : t("clearHistory")}
                </span>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>{t("eventsResetTitle")}</AlertDialogTitle>
                  <AlertDialogDescription>
                    {t("eventsResetDescription")}
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
                  <AlertDialogAction
                    variant="danger"
                    disabled={resetMutation.isPending}
                    onClick={() => resetMutation.mutate()}
                  >
                    {t("clearHistory")}
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </>
        }
      />

      {/* Compact filter bar & inline telemetry strip */}
      <Card className="p-4">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-[minmax(0,1fr)_220px]">
          <div className="space-y-1.5">
            <label
              htmlFor="events-search-input"
              className="block text-xs font-medium text-text-secondary"
            >
              {t("search")}
            </label>
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-text-muted" />
              <Input
                id="events-search-input"
                type="search"
                value={searchInput}
                onChange={(event) => handleSearchChange(event.target.value)}
                placeholder={t("searchLogsPlaceholder")}
                className="pl-9 pr-9"
              />
              {searchInput ? (
                <button
                  type="button"
                  aria-label={t("clear")}
                  onClick={() => handleSearchChange("")}
                  className="tap-pressable absolute top-1/2 right-2 inline-flex h-6 w-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded-[6px] text-text-secondary hover:bg-hover hover:text-text"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              ) : null}
            </div>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="events-origin-select"
              className="block text-xs font-medium text-text-secondary"
            >
              {t("origin")}
            </label>
            <Select
              id="events-origin-select"
              aria-label={t("origin")}
              value={origin}
              options={originOptions}
              onValueChange={handleOriginChange}
            />
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-1.5 border-t border-border pt-3 text-xs text-text-secondary tabular-nums">
          <span>
            {t("loggedActions")}:{" "}
            <span className="font-medium text-text">{query.data.total_items}</span>
          </span>
          <span>
            {t("affectedItems")}:{" "}
            <span className="font-medium text-text">{affectedItems}</span>
          </span>
          <span>
            {t("uniqueActors")}:{" "}
            <span className="font-medium text-text">{uniqueActors}</span>
          </span>
        </div>
      </Card>

      <EventFeed events={visibleEvents} emptyMessage={t("noEventsYet")} />

      <Pagination
        page={query.data.page}
        totalPages={query.data.total_pages}
        onPageChange={handlePageChange}
      />
    </div>
  );
}

export default EventsPage;
