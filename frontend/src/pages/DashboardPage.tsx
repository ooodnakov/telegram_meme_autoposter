import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  Activity,
  ArrowRight,
  BarChart3,
  Clock,
  FileText,
  Hand,
  Layers,
  Lightbulb,
  RefreshCw,
  Trash2,
  User,
  type LucideIcon,
} from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button, buttonClasses } from "@/components/ui/Button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card";
import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState, ErrorState } from "@/components/ui/PageState";
import { Skeleton } from "@/components/ui/Skeleton";
import { api, type EventEntry } from "@/lib/api";
import { formatDisplayDate } from "@/lib/datetime";
import {
  getEventIntent,
  getEventPrimarySource,
  humanizeEventAction,
  humanizeEventKey,
} from "@/lib/event-log";
import { formatItemCount, type TranslationKey } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { useSession } from "@/providers/SessionProvider";

const ISO_DATETIME_RE =
  /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:[Zz]|[+-]\d{2}:?\d{2})?$/;

function formatExtraValue(value: unknown): string {
  if (value == null) {
    return "—";
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (ISO_DATETIME_RE.test(trimmed)) {
      return formatDisplayDate(trimmed);
    }
    return value;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function formatNumber(value: number): string {
  return Number.isFinite(value) ? value.toLocaleString() : "0";
}

const DEFAULT_POSTS_SEARCH = {
  page: 1,
  q: "",
  kind: "all" as const,
  layout: "all" as const,
  source: "all",
  sort: "newest" as const,
};

const DEFAULT_SUGGESTIONS_SEARCH = {
  page: 1,
  sort: "newest" as const,
};

const DEFAULT_PAGINATED_SEARCH = {
  page: 1,
};

const DEFAULT_EVENTS_SEARCH = {
  page: 1,
  q: "",
  origin: "all",
};

type MetricTileConfig =
  | {
      to: "/suggestions";
      search: typeof DEFAULT_SUGGESTIONS_SEARCH;
      labelKey: TranslationKey;
      countKey: "suggestions_count";
      icon: LucideIcon;
      iconToneClass: string;
    }
  | {
      to: "/posts";
      search: typeof DEFAULT_POSTS_SEARCH;
      labelKey: TranslationKey;
      countKey: "posts_count";
      icon: LucideIcon;
      iconToneClass: string;
    }
  | {
      to: "/batch" | "/queue" | "/trash";
      search: typeof DEFAULT_PAGINATED_SEARCH;
      labelKey: TranslationKey;
      countKey: "batch_count" | "scheduled_count" | "trash_count";
      icon: LucideIcon;
      iconToneClass: string;
    };

const METRIC_TILES: ReadonlyArray<MetricTileConfig> = [
  {
    to: "/suggestions",
    search: DEFAULT_SUGGESTIONS_SEARCH,
    labelKey: "pendingSuggestions",
    countKey: "suggestions_count",
    icon: Lightbulb,
    iconToneClass: "bg-accent-soft text-accent",
  },
  {
    to: "/posts",
    search: DEFAULT_POSTS_SEARCH,
    labelKey: "pendingPosts",
    countKey: "posts_count",
    icon: FileText,
    iconToneClass: "bg-accent-soft text-accent",
  },
  {
    to: "/batch",
    search: DEFAULT_PAGINATED_SEARCH,
    labelKey: "itemsInBatch",
    countKey: "batch_count",
    icon: Layers,
    iconToneClass: "bg-success-soft text-success-ink",
  },
  {
    to: "/queue",
    search: DEFAULT_PAGINATED_SEARCH,
    labelKey: "scheduledPosts",
    countKey: "scheduled_count",
    icon: Clock,
    iconToneClass: "bg-scheduled-soft text-scheduled-ink",
  },
  {
    to: "/trash",
    search: DEFAULT_PAGINATED_SEARCH,
    labelKey: "trashItems",
    countKey: "trash_count",
    icon: Trash2,
    iconToneClass: "bg-surface-2 text-text-secondary",
  },
];

function DashboardSkeleton({ loadingLabel }: { loadingLabel: string }) {
  return (
    <div role="status" aria-live="polite" className="space-y-6">
      <span className="sr-only">{loadingLabel}</span>
      <div className="flex flex-col gap-3 border-b border-border pb-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-2">
          <Skeleton className="h-7 w-40" />
          <Skeleton className="h-4 w-72" />
        </div>
        <div className="flex gap-2">
          <Skeleton className="h-8 w-28" />
          <Skeleton className="h-8 w-20" />
          <Skeleton className="h-8 w-20" />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {METRIC_TILES.map((tile) => (
          <div
            key={tile.to}
            className="rounded-[14px] border border-border bg-surface p-4 space-y-3"
          >
            <div className="flex items-center justify-between">
              <Skeleton className="h-3.5 w-24" />
              <Skeleton className="h-8 w-8 rounded-[9px]" />
            </div>
            <Skeleton className="h-8 w-16" />
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="rounded-[14px] border border-border bg-surface p-5 space-y-4 lg:col-span-5">
          <Skeleton className="h-5 w-32" />
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-44 w-full" />
        </div>
        <div className="rounded-[14px] border border-border bg-surface p-5 space-y-3 lg:col-span-7">
          <Skeleton className="h-5 w-36" />
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
        </div>
      </div>
    </div>
  );
}

function RecentEventRow({ event }: { event: EventEntry }) {
  const { language, t } = useSession();
  const intent = getEventIntent(event.action);
  const source = getEventPrimarySource(event);
  const actor =
    event.actor != null && String(event.actor).trim() !== ""
      ? String(event.actor)
      : t("system");
  const extraEntries = Object.entries(event.extra ?? {}).filter(
    ([, value]) => value !== null && value !== undefined && value !== "",
  );
  const firstItemName = event.items[0]?.name;

  return (
    <li className="flex flex-col gap-2 py-3.5 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge variant={intent}>
            {humanizeEventAction(event.action, language)}
          </Badge>
          {event.origin ? (
            <Badge variant="muted">
              {humanizeEventAction(event.origin, language)}
            </Badge>
          ) : null}
          {event.items.length > 0 ? (
            <span className="text-xs text-text-secondary tabular-nums">
              {formatItemCount(event.items.length, language)}
            </span>
          ) : null}
        </div>
        <time className="font-mono text-xs text-text-secondary tabular-nums">
          {formatDisplayDate(event.timestamp)}
        </time>
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-text-secondary">
        <span className="inline-flex items-center gap-1">
          <User className="h-3.5 w-3.5 text-text-muted" />
          <span>{actor}</span>
        </span>
        {source ? (
          <span className="truncate max-w-[240px]">
            {t("submittedVia", { source })}
          </span>
        ) : null}
        {firstItemName ? (
          <code className="truncate max-w-[260px] rounded-[6px] bg-surface-2 px-1.5 py-0.5 font-mono text-[11px] text-text">
            {firstItemName}
          </code>
        ) : null}
      </div>

      {extraEntries.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {extraEntries.map(([key, value]) => (
            <span
              key={key}
              className="inline-flex items-baseline gap-1.5 rounded-[8px] bg-surface-2 px-2 py-1 text-xs tabular-nums"
            >
              <span className="text-text-secondary">
                {humanizeEventKey(key, language)}:
              </span>
              <span className="font-medium text-text">{formatExtraValue(value)}</span>
            </span>
          ))}
        </div>
      ) : null}
    </li>
  );
}

export function DashboardPage() {
  const { language, t } = useSession();
  const query = useQuery({
    queryKey: ["dashboard"],
    queryFn: api.getDashboard,
  });

  if (query.isLoading) {
    return <DashboardSkeleton loadingLabel={t("loading")} />;
  }

  if (query.isError || !query.data) {
    return (
      <div className="space-y-6">
        <PageHeader title={t("dashboard")} />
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

  const data = query.data;
  const daily = data.daily ?? {};
  const mediaReceivedToday = Number(daily.media_received ?? 0);
  const photosProcessedToday = Number(daily.photos_processed ?? 0);
  const videosProcessedToday = Number(daily.videos_processed ?? 0);
  const approvedToday =
    Number(daily.photos_approved ?? 0) + Number(daily.videos_approved ?? 0);
  const rejectedToday =
    Number(daily.photos_rejected ?? 0) + Number(daily.videos_rejected ?? 0);
  const publishedToday = Number(daily.publish_events ?? 0);
  const deliveriesToday = Number(daily.channel_deliveries ?? 0);
  const errorsToday =
    Number(daily.processing_errors ?? 0) +
    Number(daily.storage_errors ?? 0) +
    Number(daily.telegram_errors ?? 0);

  const totalPendingModeration = data.suggestions_count + data.posts_count;
  const headerDescription = `${t("pendingSuggestions")}: ${formatNumber(data.suggestions_count)} · ${t("pendingPosts")}: ${formatNumber(data.posts_count)} · ${t("mediaReceived")}: ${formatNumber(mediaReceivedToday)}`;

  const activityRows: Array<{
    key: string;
    label: string;
    value: number;
    detail?: string;
    variant: "primary" | "success" | "destructive" | "scheduled" | "muted";
  }> = [
    {
      key: "received",
      label: t("mediaReceived"),
      value: mediaReceivedToday,
      detail:
        photosProcessedToday > 0 || videosProcessedToday > 0
          ? `${t("photosProcessed")}: ${formatNumber(photosProcessedToday)} · ${t("videosProcessed")}: ${formatNumber(videosProcessedToday)}`
          : undefined,
      variant: "primary",
    },
    {
      key: "approved",
      label: t("approved"),
      value: approvedToday,
      variant: approvedToday > 0 ? "success" : "muted",
    },
    {
      key: "rejected",
      label: t("rejected"),
      value: rejectedToday,
      variant: rejectedToday > 0 ? "destructive" : "muted",
    },
    {
      key: "published",
      label: t("published"),
      value: publishedToday,
      detail:
        deliveriesToday > 0
          ? `${t("channelDeliveries")}: ${formatNumber(deliveriesToday)}`
          : undefined,
      variant: publishedToday > 0 ? "scheduled" : "muted",
    },
    {
      key: "errors",
      label: t("errors"),
      value: errorsToday,
      variant: errorsToday > 0 ? "destructive" : "muted",
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("dashboard")}
        description={headerDescription}
        actions={
          <>
            <Link
              to="/swipe-review"
              className={buttonClasses({ variant: "primary", size: "sm" })}
            >
              <Hand className="h-4 w-4" />
              <span>{t("swipeReview")}</span>
              {totalPendingModeration > 0 ? (
                <span className="ml-0.5 rounded-full bg-black/15 px-1.5 py-0.5 text-[11px] leading-none tabular-nums dark:bg-white/20">
                  {totalPendingModeration > 999 ? "999+" : totalPendingModeration}
                </span>
              ) : null}
            </Link>
            <Link
              to="/posts"
              search={DEFAULT_POSTS_SEARCH}
              className={buttonClasses({ variant: "outline", size: "sm" })}
            >
              <FileText className="h-4 w-4" />
              <span>{t("posts")}</span>
            </Link>
            <Link
              to="/queue"
              search={DEFAULT_PAGINATED_SEARCH}
              className={buttonClasses({ variant: "outline", size: "sm" })}
            >
              <Clock className="h-4 w-4" />
              <span>{t("queue")}</span>
            </Link>
            <Button
              variant="ghost"
              size="sm"
              disabled={query.isFetching}
              onClick={() => void query.refetch()}
              aria-label={t("refresh")}
            >
              <RefreshCw
                className={cn(
                  "h-4 w-4",
                  query.isFetching && "animate-spin motion-reduce:animate-none",
                )}
              />
              <span className="hidden sm:inline">{t("refresh")}</span>
            </Button>
          </>
        }
      />

      {/* Actionable KPI metric tiles */}
      <section aria-label={t("operationalKpis")}>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {METRIC_TILES.map((tile) => {
            const Icon = tile.icon;
            const count = data[tile.countKey];
            const tileClassName =
              "tap-pressable tap-hover-border tap-hover-surface flex flex-col justify-between gap-3 rounded-[14px] border border-border bg-surface p-4 transition-[background-color,border-color] duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";
            const tileContent = (
              <>
                <div className="flex items-start justify-between gap-2">
                  <span className="text-xs font-medium leading-4 text-text-secondary">
                    {t(tile.labelKey)}
                  </span>
                  <span
                    className={cn(
                      "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[9px]",
                      tile.iconToneClass,
                    )}
                  >
                    <Icon className="h-4 w-4" />
                  </span>
                </div>
                <p className="text-2xl font-semibold tracking-[-0.02em] text-text tabular-nums">
                  {formatNumber(count)}
                </p>
              </>
            );
            if (tile.to === "/suggestions") {
              return (
                <Link
                  key={tile.to}
                  to={tile.to}
                  search={tile.search}
                  className={tileClassName}
                >
                  {tileContent}
                </Link>
              );
            }
            if (tile.to === "/posts") {
              return (
                <Link
                  key={tile.to}
                  to={tile.to}
                  search={tile.search}
                  className={tileClassName}
                >
                  {tileContent}
                </Link>
              );
            }
            return (
              <Link
                key={tile.to}
                to={tile.to}
                search={tile.search}
                className={tileClassName}
              >
                {tileContent}
              </Link>
            );
          })}
        </div>
      </section>

      {/* Main asymmetric overview grid */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Left column: Next Scheduled Post highlight + 24h Activity summary */}
        <div className="flex flex-col gap-4 lg:col-span-5">
          <Card>
            <CardHeader className="flex-row items-center justify-between gap-3 pb-3">
              <div className="flex items-center gap-2">
                <span className="inline-flex h-8 w-8 items-center justify-center rounded-[9px] bg-scheduled-soft text-scheduled-ink">
                  <Clock className="h-4 w-4" />
                </span>
                <CardTitle>{t("nextPost")}</CardTitle>
              </div>
              <Badge variant={data.scheduled_count > 0 ? "scheduled" : "muted"}>
                {formatItemCount(data.scheduled_count, language)}
              </Badge>
            </CardHeader>
            <CardContent className="pt-0 space-y-4">
              <div className="rounded-[10px] bg-surface-2 px-3.5 py-3">
                <p className="text-xs text-text-secondary">{t("scheduledAt")}</p>
                <p className="mt-1 font-mono text-base font-semibold tracking-[-0.01em] text-text tabular-nums">
                  {data.next_scheduled_at
                    ? formatDisplayDate(data.next_scheduled_at)
                    : t("noQueue")}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Link
                  to="/queue"
                  search={DEFAULT_PAGINATED_SEARCH}
                  className={buttonClasses({ variant: "secondary", size: "sm" })}
                >
                  <span>{t("queue")}</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
                <Link
                  to="/batch"
                  search={DEFAULT_PAGINATED_SEARCH}
                  className={buttonClasses({ variant: "ghost", size: "sm" })}
                >
                  <span>{t("batch")}</span>
                  <span className="font-mono text-xs tabular-nums text-text-secondary">
                    {formatNumber(data.batch_count)}
                  </span>
                </Link>
              </div>
            </CardContent>
          </Card>

          <Card className="flex-1">
            <CardHeader className="flex-row items-center justify-between gap-3 pb-3">
              <div className="flex items-center gap-2">
                <span className="inline-flex h-8 w-8 items-center justify-center rounded-[9px] bg-accent-soft text-accent">
                  <BarChart3 className="h-4 w-4" />
                </span>
                <CardTitle>{t("activityTrend")}</CardTitle>
              </div>
              <Link
                to="/stats"
                className={buttonClasses({ variant: "ghost", size: "sm" })}
              >
                <span>{t("analytics")}</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </CardHeader>
            <CardContent className="pt-0">
              <ul className="divide-y divide-border">
                {activityRows.map((row) => (
                  <li
                    key={row.key}
                    className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-text">{row.label}</p>
                      {row.detail ? (
                        <p className="truncate text-xs text-text-secondary tabular-nums">
                          {row.detail}
                        </p>
                      ) : null}
                    </div>
                    <Badge variant={row.variant} className="shrink-0 tabular-nums">
                      {formatNumber(row.value)}
                    </Badge>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        </div>

        {/* Right column: Recent Events timeline */}
        <Card className="flex flex-col lg:col-span-7">
          <CardHeader className="flex-row items-center justify-between gap-3 pb-3">
            <div className="flex items-center gap-2">
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-[9px] bg-surface-2 text-text-secondary">
                <Activity className="h-4 w-4" />
              </span>
              <div className="flex items-center gap-2">
                <CardTitle>{t("recentEvents")}</CardTitle>
                <Badge variant="muted" className="tabular-nums">
                  {data.recent_events.length}
                </Badge>
              </div>
            </div>
            <Link
              to="/events"
              search={DEFAULT_EVENTS_SEARCH}
              className={buttonClasses({ variant: "ghost", size: "sm" })}
            >
              <span>{t("events")}</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </CardHeader>

          <CardContent className="flex-1 pt-0">
            {data.recent_events.length === 0 ? (
              <EmptyState
                title={t("noEventsYet")}
                icon={<Activity className="h-5 w-5" />}
                className="border-0 bg-surface-2/50 py-10"
              />
            ) : (
              <ol className="divide-y divide-border">
                {data.recent_events.map((event, index) => (
                  <RecentEventRow
                    key={`${event.timestamp ?? "event"}-${event.action ?? "action"}-${index}`}
                    event={event}
                  />
                ))}
              </ol>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

export default DashboardPage;
