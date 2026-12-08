import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { RefreshCw, Search, Trash2, X } from "lucide-react";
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
import { Button } from "@/components/ui/Button";
import { buttonClasses } from "@/components/ui/button-styles";
import { PageHeader } from "@/components/ui/PageHeader";
import { ErrorState, LoadingState } from "@/components/ui/PageState";
import { Pagination } from "@/components/ui/Pagination";
import { Select } from "@/components/ui/Select";
import { api } from "@/lib/api";
import { formatItemCount } from "@/lib/i18n";
import { tgToast } from "@/lib/telegram-toast";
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
      tgToast.success(t("resetDone"));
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
    onError: (error: Error) => tgToast.error(error.message),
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
    return (
      <div>
        <PageHeader title={t("recentEvents")} />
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
        <PageHeader title={t("recentEvents")} />
        <div className="mx-auto w-full max-w-[680px] pt-5">
          <ErrorState
            message={t("errorPrefix", {
              message: query.error?.message ?? t("unknown"),
            })}
            retryLabel={t("retry")}
            onRetry={() => void query.refetch()}
            className="weba-glass-island rounded-[24px] border-transparent bg-surface/72"
          />
        </div>
      </div>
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
    <div>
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
                aria-hidden="true"
              />
              <span>{t("refresh")}</span>
            </Button>

            <AlertDialog>
              <AlertDialogTrigger
                disabled={resetMutation.isPending}
                className={buttonClasses({
                  variant: "ghost",
                  size: "sm",
                  className:
                    "bg-danger-soft/80 text-danger-ink hover:bg-danger-soft hover:text-danger-ink",
                })}
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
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

      {/* Floating Telegram Web A Liquid Glass search & origin filter island */}
      <section
        aria-label={t("search")}
        className="weba-glass mx-auto mt-2.5 flex w-full max-w-[680px] min-w-0 flex-col gap-2 rounded-[22px] p-2.5 sm:p-3"
      >
        <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_188px]">
          <div className="relative flex min-w-0 items-center rounded-full border border-transparent bg-black/[0.05] px-3 transition-colors duration-150 focus-within:border-accent focus-within:bg-surface dark:bg-white/[0.07] dark:focus-within:bg-surface">
            <label htmlFor="events-search-input" className="sr-only">
              {t("search")}
            </label>
            <Search
              className="h-4 w-4 shrink-0 text-text-secondary"
              aria-hidden="true"
            />
            <input
              id="events-search-input"
              type="search"
              value={searchInput}
              onChange={(event) => handleSearchChange(event.target.value)}
              placeholder={t("searchLogsPlaceholder")}
              className="h-9 min-w-0 flex-1 bg-transparent px-2.5 text-[13.5px] text-text placeholder:text-text-secondary focus:outline-none"
            />
            {searchInput ? (
              <button
                type="button"
                aria-label={t("clear")}
                onClick={() => handleSearchChange("")}
                className="tap-pressable inline-flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-full text-text-secondary hover:bg-black/[0.06] hover:text-text dark:hover:bg-white/[0.1]"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            ) : null}
          </div>

          <div>
            <label htmlFor="events-origin-select" className="sr-only">
              {t("origin")}
            </label>
            <Select
              id="events-origin-select"
              aria-label={t("origin")}
              value={origin}
              options={originOptions}
              onValueChange={handleOriginChange}
              className="h-9 rounded-full border-transparent bg-black/[0.05] px-3.5 text-[13px] hover:bg-black/[0.08] dark:bg-white/[0.07] dark:hover:bg-white/[0.11]"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-1 text-[12px] text-text-secondary tabular-nums">
          <span>
            {t("loggedActions")}:{" "}
            <span className="font-semibold text-text">
              {query.data.total_items}
            </span>
          </span>
          <span>
            {t("affectedItems")}:{" "}
            <span className="font-semibold text-text">{affectedItems}</span>
          </span>
          <span>
            {t("uniqueActors")}:{" "}
            <span className="font-semibold text-text">{uniqueActors}</span>
          </span>
        </div>
      </section>

      {/* Chat history stream over fixed Web A wallpaper */}
      <div className="mx-auto max-w-[680px] space-y-4 py-3.5 sm:py-4">
        <EventFeed events={visibleEvents} emptyMessage={t("noEventsYet")} />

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

export default EventsPage;
