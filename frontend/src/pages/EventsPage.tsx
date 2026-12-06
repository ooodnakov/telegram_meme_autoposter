import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Activity, Files, SlidersHorizontal, Users } from "lucide-react";
import { toast } from "sonner";
import EventFeed from "@/components/EventFeed";
import PagePagination from "@/components/PagePagination";
import { ErrorState, LoadingState } from "@/components/PageState";
import SectionHeader from "@/components/SectionHeader";
import StatCard from "@/components/StatCard";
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
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useSession } from "@/components/SessionProvider";
import { api } from "@/lib/api";

const EventsPage = () => {
  const [page, setPage] = useState(1);
  const [filters, setFilters] = useState({
    q: "",
    origin: "all",
  });
  const queryClient = useQueryClient();
  const { t } = useSession();
  const deferredQuery = useDeferredValue(filters.q.trim());

  useEffect(() => {
    setPage(1);
  }, [deferredQuery, filters.origin]);

  const query = useQuery({
    queryKey: ["events", page, deferredQuery, filters.origin],
    queryFn: () =>
      api.getEvents(page, {
        q: deferredQuery,
        origin: filters.origin,
      }),
    placeholderData: (previousData) => previousData,
  });

  useEffect(() => {
    if (query.data && !query.isPlaceholderData && query.data.page !== page) {
      setPage(query.data.page);
    }
  }, [page, query.data, query.isPlaceholderData]);

  const events = query.data?.items;
  const serverOrigins = query.data?.origins;

  const resetMutation = useMutation({
    mutationFn: api.resetEvents,
    onSuccess: async () => {
      await queryClient.invalidateQueries();
      toast.success(t("resetDone"));
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const origins = useMemo(() => {
    const baseOrigins =
      serverOrigins && serverOrigins.length > 0
        ? serverOrigins
        : (events ?? [])
            .map((event) => event.origin)
            .filter((origin): origin is string => Boolean(origin));
    const uniqueOrigins = new Set(baseOrigins);
    if (filters.origin !== "all") {
      uniqueOrigins.add(filters.origin);
    }
    return Array.from(uniqueOrigins).sort((left, right) => left.localeCompare(right));
  }, [events, filters.origin, serverOrigins]);

  const visibleEvents = events ?? [];
  const activeFilters = deferredQuery.length > 0 || filters.origin !== "all";
  const affectedItems = visibleEvents.reduce((total, event) => total + event.items.length, 0);
  const uniqueActors = new Set(
    visibleEvents
      .map((event) => event.actor)
      .filter((actor): actor is string | number => actor != null && actor !== ""),
  ).size;

  if (query.isLoading) {
    return <LoadingState label={t("loading")} />;
  }

  if (query.isError || !query.data) {
    return (
      <ErrorState
        message={t("errorPrefix", { message: query.error?.message ?? "Unknown error" })}
        retryLabel={t("retry")}
        onRetry={() => void query.refetch()}
      />
    );
  }

  return (
    <div className="space-y-6">
      <SectionHeader
        badge={t("events")}
        title={t("recentEvents")}
        description={
          activeFilters
            ? `${t("matchingEvents", { count: query.data.total_items })} · ${t("pageOf", {
                page: query.data.page,
                total: query.data.total_pages,
              })}`
            : `${t("totalItems", { count: query.data.total_items })} · ${t("pageOf", {
                page: query.data.page,
                total: query.data.total_pages,
              })}`
        }
        icon={Activity}
        actions={
          <>
            <Button
              variant="ghost"
              size="sm"
              onClick={() =>
                setFilters({
                  q: "",
                  origin: "all",
                })
              }
              disabled={!activeFilters}
            >
              {t("clearFilters")}
            </Button>
            <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
              {t("refresh")}
            </Button>
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button variant="outline" size="sm" disabled={resetMutation.isPending}>
                  {resetMutation.isPending ? t("resetting") : t("clearHistory")}
                </Button>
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
                    className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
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

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
        <StatCard
          title={t("loggedActions")}
          value={query.data.total_items}
          icon={Activity}
          description={
            activeFilters
              ? t("matchingEvents", { count: query.data.total_items })
              : t("totalItems", { count: query.data.total_items })
          }
        />
        <StatCard
          title={t("affectedItems")}
          value={affectedItems}
          icon={Files}
          description={t("pageOf", { page: query.data.page, total: query.data.total_pages })}
        />
        <StatCard
          title={t("uniqueActors")}
          value={uniqueActors}
          icon={Users}
          description={t("count") + `: ${visibleEvents.length}`}
        />
      </div>

      <div className="glass-card p-4">
        <SectionHeader
          as="div"
          badge={t("events")}
          title={t("search")}
          description={t("searchLogsPlaceholder")}
          icon={SlidersHorizontal}
          tone="neutral"
          compact
          className="mb-4"
        />

        <div className="grid gap-3 md:grid-cols-2">
          <label className="space-y-2">
            <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              {t("search")}
            </span>
            <Input
              value={filters.q}
              onChange={(event) =>
                setFilters((current) => ({
                  ...current,
                  q: event.target.value,
                }))
              }
              placeholder={t("searchLogsPlaceholder")}
            />
          </label>

          <label className="space-y-2">
            <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              {t("origin")}
            </span>
            <Select
              value={filters.origin}
              onValueChange={(value) =>
                setFilters((current) => ({
                  ...current,
                  origin: value,
                }))
              }
            >
              <SelectTrigger>
                <SelectValue placeholder={t("allOrigins")} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t("allOrigins")}</SelectItem>
                {origins.map((origin) => (
                  <SelectItem key={origin} value={origin}>
                    {origin}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </label>
        </div>
      </div>

      <EventFeed
        events={visibleEvents}
        emptyMessage={t("noEventsYet")}
        denseDesktop
      />

      <PagePagination
        page={query.data.page}
        totalPages={query.data.total_pages}
        onPageChange={setPage}
      />
    </div>
  );
};

export default EventsPage;
