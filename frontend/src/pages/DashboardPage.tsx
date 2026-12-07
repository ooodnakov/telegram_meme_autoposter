import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  BarChart3,
  CheckCheck,
  CheckCircle2,
  ChevronRight,
  Clock,
  FileText,
  Hand,
  Layers,
  Lightbulb,
  RefreshCw,
  RotateCcw,
  Send,
  Settings2,
  Trash2,
  User,
  Workflow,
  XCircle,
  type LucideIcon,
} from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button, buttonClasses } from "@/components/ui/Button";
import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState, ErrorState } from "@/components/ui/PageState";
import { Skeleton } from "@/components/ui/Skeleton";
import {
  TelegramAvatar,
  type TelegramPeerColor,
} from "@/components/ui/TelegramAvatar";
import {
  TelegramBubbleTail,
  TelegramDatePill,
  TelegramInlineKeyboard,
} from "@/components/ui/TelegramInlineKeyboard";
import { telegramInlineButtonClasses } from "@/components/ui/telegram-inline-styles";
import { api, type EventEntry } from "@/lib/api";
import { formatDisplayDate, parseDateTimeValue } from "@/lib/datetime";
import {
  getEventIntent,
  getEventPrimarySource,
  humanizeEventAction,
  humanizeEventKey,
  type EventIntent,
} from "@/lib/event-log";
import {
  formatItemCount,
  type SupportedLanguage,
  type TranslationKey,
} from "@/lib/i18n";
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

function toLocalDayKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function formatShortTime(value?: string | null): string {
  const parsed = parseDateTimeValue(value);
  if (!parsed) {
    return formatDisplayDate(value);
  }
  const hours = String(parsed.getHours()).padStart(2, "0");
  const minutes = String(parsed.getMinutes()).padStart(2, "0");
  return `${hours}:${minutes}`;
}

function formatEventDayLabel(
  date: Date,
  language: SupportedLanguage,
  t: (key: TranslationKey) => string,
): string {
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const targetStart = new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate(),
  );
  const diffDays = Math.round(
    (targetStart.getTime() - todayStart.getTime()) / 86_400_000,
  );

  if (diffDays === 0) {
    return t("today");
  }
  if (diffDays === -1) {
    return t("yesterday");
  }

  const locale = language === "ru" ? "ru-RU" : "en-US";
  const sameYear = date.getFullYear() === now.getFullYear();
  return new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "long",
    ...(sameYear ? {} : { year: "numeric" }),
  }).format(date);
}

interface EventDayGroup {
  dayKey: string;
  label: string;
  events: EventEntry[];
}

function groupEventsByDay(
  events: ReadonlyArray<EventEntry>,
  language: SupportedLanguage,
  t: (key: TranslationKey) => string,
): EventDayGroup[] {
  const groups: EventDayGroup[] = [];

  for (const event of events) {
    const parsed = parseDateTimeValue(event.timestamp);
    const dayKey = parsed ? toLocalDayKey(parsed) : "recent";
    const lastGroup = groups[groups.length - 1];
    if (lastGroup && lastGroup.dayKey === dayKey) {
      lastGroup.events.push(event);
    } else {
      groups.push({
        dayKey,
        label: parsed
          ? formatEventDayLabel(parsed, language, t)
          : t("recentEvents"),
        events: [event],
      });
    }
  }

  return groups;
}

type MetricTileConfig =
  | {
      to: "/suggestions";
      search: typeof DEFAULT_SUGGESTIONS_SEARCH;
      labelKey: TranslationKey;
      countKey: "suggestions_count";
      icon: LucideIcon;
      peerColor: TelegramPeerColor;
    }
  | {
      to: "/posts";
      search: typeof DEFAULT_POSTS_SEARCH;
      labelKey: TranslationKey;
      countKey: "posts_count";
      icon: LucideIcon;
      peerColor: TelegramPeerColor;
    }
  | {
      to: "/batch" | "/queue" | "/trash";
      search: typeof DEFAULT_PAGINATED_SEARCH;
      labelKey: TranslationKey;
      countKey: "batch_count" | "scheduled_count" | "trash_count";
      icon: LucideIcon;
      peerColor: TelegramPeerColor;
    };

const METRIC_TILES: ReadonlyArray<MetricTileConfig> = [
  {
    to: "/suggestions",
    search: DEFAULT_SUGGESTIONS_SEARCH,
    labelKey: "pendingSuggestions",
    countKey: "suggestions_count",
    icon: Lightbulb,
    peerColor: "green",
  },
  {
    to: "/posts",
    search: DEFAULT_POSTS_SEARCH,
    labelKey: "pendingPosts",
    countKey: "posts_count",
    icon: FileText,
    peerColor: "blue",
  },
  {
    to: "/batch",
    search: DEFAULT_PAGINATED_SEARCH,
    labelKey: "itemsInBatch",
    countKey: "batch_count",
    icon: Layers,
    peerColor: "teal",
  },
  {
    to: "/queue",
    search: DEFAULT_PAGINATED_SEARCH,
    labelKey: "scheduledPosts",
    countKey: "scheduled_count",
    icon: Clock,
    peerColor: "violet",
  },
  {
    to: "/trash",
    search: DEFAULT_PAGINATED_SEARCH,
    labelKey: "trashItems",
    countKey: "trash_count",
    icon: Trash2,
    peerColor: "rose",
  },
];

function DashboardSkeleton({
  title,
  loadingLabel,
}: {
  title: string;
  loadingLabel: string;
}) {
  return (
    <div role="status" aria-live="polite">
      <span className="sr-only">{loadingLabel}</span>
      <PageHeader title={title} />

      <div className="mx-auto w-full max-w-[1360px] space-y-5 pt-4 sm:pt-5">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {METRIC_TILES.map((tile) => (
            <div
              key={tile.to}
              className="flex items-center gap-3 rounded-[16px] border border-border bg-surface p-3.5 shadow-[var(--tg-bubble-shadow)]"
            >
              <Skeleton className="h-11 w-11 shrink-0 rounded-full" />
              <div className="min-w-0 flex-1 space-y-2">
                <Skeleton className="h-3.5 w-20" />
                <Skeleton className="h-6 w-12" />
              </div>
            </div>
          ))}
        </div>

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-5">
            <div className="tg-bubble space-y-3 rounded-[15px] p-4">
              <Skeleton className="h-5 w-32" />
              <Skeleton className="h-14 w-full" />
            </div>
            <div className="space-y-3 rounded-[16px] border border-border bg-surface p-4 shadow-[var(--tg-bubble-shadow)]">
              <Skeleton className="h-5 w-36" />
              <Skeleton className="h-36 w-full" />
            </div>
          </div>
          <div className="space-y-3 lg:col-span-7">
            <div className="rounded-[16px] border border-border bg-surface p-3.5 shadow-[var(--tg-bubble-shadow)]">
              <Skeleton className="h-5 w-36" />
            </div>
            <div className="tg-bubble rounded-[15px] p-4">
              <Skeleton className="h-14 w-full" />
            </div>
            <div className="tg-bubble rounded-[15px] p-4">
              <Skeleton className="h-14 w-full" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

const EVENT_INTENT_AVATAR_COLOR: Record<EventIntent, TelegramPeerColor> = {
  success: "green",
  warning: "amber",
  destructive: "red",
  primary: "blue",
};

function getRecentEventIcon(
  action: string | null | undefined,
  origin: string | null | undefined,
  intent: EventIntent,
): LucideIcon {
  const normalizedAction = (action ?? "").toLowerCase();
  const normalizedOrigin = (origin ?? "").toLowerCase();
  if (normalizedAction.includes("restore")) {
    return RotateCcw;
  }
  if (
    normalizedAction.includes("delete") ||
    normalizedAction.includes("reset") ||
    normalizedAction.includes("remove")
  ) {
    return Trash2;
  }
  if (
    normalizedAction.includes("reject") ||
    normalizedAction.includes("notok") ||
    normalizedAction.includes("fail")
  ) {
    return XCircle;
  }
  if (
    normalizedAction.includes("push") ||
    normalizedAction.includes("publish") ||
    normalizedAction.includes("send")
  ) {
    return Send;
  }
  if (normalizedAction.includes("schedule") || normalizedAction.includes("queue")) {
    return Clock;
  }
  if (normalizedAction.includes("job") || normalizedOrigin === "jobs") {
    return Workflow;
  }
  if (normalizedAction.includes("setting") || normalizedOrigin === "settings") {
    return Settings2;
  }
  if (intent === "success") {
    return CheckCircle2;
  }
  if (intent === "warning") {
    return Clock;
  }
  if (intent === "destructive") {
    return XCircle;
  }
  return Activity;
}

function RecentEventBubble({ event }: { event: EventEntry }) {
  const { language, t } = useSession();
  const intent = getEventIntent(event.action);
  const avatarIcon = getRecentEventIcon(event.action, event.origin, intent);
  const source = getEventPrimarySource(event);
  const actor =
    event.actor != null && String(event.actor).trim() !== ""
      ? String(event.actor)
      : t("system");
  const extraEntries = Object.entries(event.extra ?? {}).filter(
    ([, value]) => value !== null && value !== undefined && value !== "",
  );
  const firstItemName = event.items[0]?.name;

  const timeStamp = (
    <time
      dateTime={event.timestamp ?? undefined}
      title={formatDisplayDate(event.timestamp)}
      className="ml-auto shrink-0 self-end pl-3 text-[11px] leading-4 text-text-secondary tabular-nums"
    >
      {formatShortTime(event.timestamp)}
    </time>
  );

  return (
    <li className="flex items-end gap-2">
      <TelegramAvatar
        icon={avatarIcon}
        color={EVENT_INTENT_AVATAR_COLOR[intent]}
        size="xs"
        className="h-8 w-8 self-end"
        iconClassName="h-4 w-4"
      />

      <div className="relative min-w-0 flex-1 max-w-[520px]">
        <TelegramBubbleTail />
        <div className="tg-bubble tg-bubble-with-tail relative z-[2] w-fit max-w-full space-y-1.5 rounded-[15px] rounded-bl-none px-3.5 py-2.5">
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

          <div className="flex flex-wrap items-end gap-x-2.5 gap-y-1 text-xs text-text-secondary">
            <span className="inline-flex items-center gap-1 font-medium text-tg-link">
              <User className="h-3.5 w-3.5 shrink-0 opacity-85" />
              <span>{actor}</span>
            </span>
            {source ? (
              <span className="max-w-[220px] truncate">
                {t("submittedVia", { source })}
              </span>
            ) : null}
            {firstItemName ? (
              <code className="max-w-[220px] truncate rounded-[6px] bg-surface-2 px-1.5 py-0.5 font-mono text-[11px] text-text">
                {firstItemName}
              </code>
            ) : null}
            {extraEntries.length === 0 ? timeStamp : null}
          </div>

          {extraEntries.length > 0 ? (
            <div className="flex flex-wrap items-end gap-1.5">
              {extraEntries.map(([key, value]) => (
                <span
                  key={key}
                  className="inline-flex max-w-full min-w-0 items-baseline gap-1.5 rounded-[8px] bg-surface-2 px-2 py-0.5 text-xs tabular-nums"
                >
                  <span className="shrink-0 text-text-secondary">
                    {humanizeEventKey(key, language)}:
                  </span>
                  <span className="truncate font-medium text-text">
                    {formatExtraValue(value)}
                  </span>
                </span>
              ))}
              {timeStamp}
            </div>
          ) : null}
        </div>
      </div>
    </li>
  );
}

export function DashboardPage() {
  const { language, t } = useSession();
  const query = useQuery({
    queryKey: ["dashboard"],
    queryFn: api.getDashboard,
  });

  const eventDayGroups = useMemo(
    () => groupEventsByDay(query.data?.recent_events ?? [], language, t),
    [query.data?.recent_events, language, t],
  );

  if (query.isLoading) {
    return (
      <DashboardSkeleton title={t("dashboard")} loadingLabel={t("loading")} />
    );
  }

  if (query.isError || !query.data) {
    return (
      <div>
        <PageHeader title={t("dashboard")} />
        <div className="mx-auto w-full max-w-[1360px] pt-5">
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

  const hasScheduledNext = Boolean(data.next_scheduled_at);

  return (
    <div>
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

      <div className="mx-auto w-full max-w-[1360px] space-y-5 pt-4 sm:pt-5">
        {/* Telegram Web A chat-folder KPI tiles over wallpaper */}
        <section aria-label={t("operationalKpis")}>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {METRIC_TILES.map((tile) => {
              const count = data[tile.countKey];
              const tileClassName =
                "tap-pressable tap-hover-border group flex min-w-0 items-center gap-3 rounded-[16px] border border-border bg-surface p-3 shadow-[var(--tg-bubble-shadow)] transition-[background-color,border-color] duration-150 hover:bg-[var(--tg-chat-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:gap-3.5 sm:p-3.5";
              const tileContent = (
                <>
                  <TelegramAvatar
                    icon={tile.icon}
                    color={tile.peerColor}
                    size="md"
                    className="h-11 w-11"
                  />
                  <div className="min-w-0 flex-1">
                    <span className="block truncate text-[12.5px] leading-4 font-medium text-text-secondary">
                      {t(tile.labelKey)}
                    </span>
                    <p className="mt-0.5 text-[22px] leading-7 font-semibold tracking-[-0.02em] text-text tabular-nums">
                      {formatNumber(count)}
                    </p>
                  </div>
                  <ChevronRight
                    aria-hidden="true"
                    className="h-4 w-4 shrink-0 text-text-secondary transition-transform duration-150 group-hover:translate-x-0.5"
                  />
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

        {/* Main asymmetric Telegram overview grid */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Left column: Next Scheduled Post bubble + 24h Telegram Channel Pulse */}
          <div className="flex flex-col gap-5 lg:col-span-5">
            {/* Next Scheduled Post outgoing Web A bubble + attached inline keyboard */}
            <div>
              <div
                className={cn(
                  "space-y-3 px-4 py-3.5",
                  hasScheduledNext
                    ? "tg-bubble-out rounded-[15px] rounded-br-[4px]"
                    : "tg-bubble rounded-[15px] rounded-bl-[4px]",
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <TelegramAvatar icon={Clock} color="violet" size="xs" />
                    <h2
                      className={cn(
                        "truncate text-[14.5px] leading-5 font-semibold",
                        hasScheduledNext
                          ? "text-[var(--tg-bubble-out-fg)]"
                          : "text-text",
                      )}
                    >
                      {t("nextPost")}
                    </h2>
                  </div>

                  <span
                    className={cn(
                      "inline-flex h-5 shrink-0 items-center rounded-full px-2 text-[11.5px] leading-none font-semibold tabular-nums",
                      hasScheduledNext
                        ? "bg-[#2f6b34]/12 text-[#1d3b1f] dark:bg-black/25 dark:text-white"
                        : "bg-surface-2 text-text-secondary",
                    )}
                  >
                    {formatItemCount(data.scheduled_count, language)}
                  </span>
                </div>

                <div className="space-y-1">
                  <p
                    className={cn(
                      "text-[12px] leading-4 font-medium",
                      hasScheduledNext
                        ? "text-[#2d5830] dark:text-white"
                        : "text-text-secondary",
                    )}
                  >
                    {t("scheduledAt")}
                  </p>
                  <p
                    className={cn(
                      "font-mono text-[16px] leading-6 font-semibold tracking-[-0.01em] tabular-nums",
                      hasScheduledNext
                        ? "text-[var(--tg-bubble-out-fg)]"
                        : "text-text",
                    )}
                  >
                    {data.next_scheduled_at
                      ? formatDisplayDate(data.next_scheduled_at)
                      : t("noQueue")}
                  </p>
                </div>

                <div
                  className={cn(
                    "flex items-center justify-end gap-1 text-[11.5px] leading-4 font-medium tabular-nums",
                    hasScheduledNext
                      ? "text-[#2d5830] dark:text-white"
                      : "text-text-secondary",
                  )}
                >
                  <span>{t("scheduledMessages")}</span>
                  <CheckCheck
                    aria-hidden="true"
                    className={cn(
                      "h-3.5 w-3.5 shrink-0",
                      hasScheduledNext
                        ? "text-[#2f6b34] dark:text-white"
                        : "text-tg-link/80",
                    )}
                  />
                </div>
              </div>

              <TelegramInlineKeyboard columns={2}>
                <Link
                  to="/queue"
                  search={DEFAULT_PAGINATED_SEARCH}
                  data-tone="accent"
                  className={telegramInlineButtonClasses({ tone: "accent" })}
                >
                  <Clock />
                  <span>{t("queue")}</span>
                  <ArrowUpRight
                    aria-hidden="true"
                    className="pointer-events-none absolute top-1 right-1 !size-3 opacity-75"
                  />
                </Link>
                <Link
                  to="/batch"
                  search={DEFAULT_PAGINATED_SEARCH}
                  data-tone="default"
                  className={telegramInlineButtonClasses({ tone: "default" })}
                >
                  <Layers />
                  <span>{t("batch")}</span>
                  <span className="font-mono text-xs tabular-nums opacity-80">
                    {formatNumber(data.batch_count)}
                  </span>
                </Link>
              </TelegramInlineKeyboard>
            </div>

            {/* Compact 24h Telegram Web A Channel Pulse card */}
            <section className="flex-1 overflow-hidden rounded-[16px] border border-border bg-surface shadow-[var(--tg-bubble-shadow)]">
              <div className="flex items-center justify-between gap-3 border-b border-border/70 px-4 py-3">
                <div className="flex min-w-0 items-center gap-3">
                  <TelegramAvatar
                    icon={BarChart3}
                    color="violet"
                    size="sm"
                    className="h-9 w-9"
                  />
                  <h2 className="truncate text-[13.5px] leading-5 font-semibold text-tg-link">
                    {t("activityTrend")}
                  </h2>
                </div>
                <Link
                  to="/stats"
                  className={buttonClasses({
                    variant: "ghost",
                    size: "sm",
                    className: "text-tg-link hover:bg-accent-soft hover:text-tg-link",
                  })}
                >
                  <span>{t("analytics")}</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>

              <ul className="divide-y divide-border/70">
                {activityRows.map((row) => (
                  <li
                    key={row.key}
                    className="tap-hover-surface flex items-center justify-between gap-3 px-4 py-2.5 transition-colors duration-150"
                  >
                    <div className="min-w-0">
                      <p className="text-[14px] leading-5 font-medium text-text">
                        {row.label}
                      </p>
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
            </section>
          </div>

          {/* Right column: Recent Events as Telegram Web A date pills + message bubbles over wallpaper */}
          <section className="flex flex-col gap-3.5 lg:col-span-7">
            <div className="flex items-center justify-between gap-3 rounded-[16px] border border-border bg-surface/90 px-4 py-2.5 shadow-[var(--tg-bubble-shadow)] backdrop-blur-md">
              <div className="flex min-w-0 items-center gap-3">
                <TelegramAvatar
                  icon={Activity}
                  color="blue"
                  size="sm"
                  className="h-9 w-9"
                />
                <h2 className="truncate text-[14px] leading-5 font-semibold text-text">
                  {t("recentEvents")}
                </h2>
                <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-surface-2 px-1.5 text-[11.5px] leading-none font-semibold text-text-secondary tabular-nums">
                  {data.recent_events.length}
                </span>
              </div>
              <Link
                to="/events"
                search={DEFAULT_EVENTS_SEARCH}
                className={buttonClasses({
                  variant: "ghost",
                  size: "sm",
                  className: "text-tg-link hover:bg-accent-soft hover:text-tg-link",
                })}
              >
                <span>{t("events")}</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>

            {data.recent_events.length === 0 ? (
              <EmptyState
                title={t("noEventsYet")}
                icon={<Activity className="h-5 w-5" />}
                className="shadow-[var(--tg-bubble-shadow)]"
              />
            ) : (
              <div className="space-y-3">
                {eventDayGroups.map((dayGroup) => (
                  <div key={dayGroup.dayKey} className="space-y-1.5">
                    <TelegramDatePill>{dayGroup.label}</TelegramDatePill>
                    <ol className="space-y-1.5">
                      {dayGroup.events.map((event, index) => (
                        <RecentEventBubble
                          key={`${event.timestamp ?? "event"}-${event.action ?? "action"}-${index}`}
                          event={event}
                        />
                      ))}
                    </ol>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

export default DashboardPage;
