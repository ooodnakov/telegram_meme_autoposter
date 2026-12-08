import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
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
  PauseCircle,
  Play,
  RefreshCw,
  RotateCcw,
  Send,
  Settings2,
  Trash2,
  Upload,
  User,
  Workflow,
  XCircle,
  type LucideIcon,
} from "lucide-react";
import { UploadMediaDialog } from "@/components/media/UploadMediaDialog";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { buttonClasses } from "@/components/ui/button-styles";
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
import { api, type DashboardSummary, type EventEntry } from "@/lib/api";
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
import { getDeterministicPeerColor } from "@/lib/telegram-peer";
import { tgToast } from "@/lib/telegram-toast";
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
  age: "all" as const,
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

function getMetricRowSubtitle(
  tile: MetricTileConfig,
  data: DashboardSummary,
  t: (key: TranslationKey, params?: Record<string, string | number>) => string,
): string {
  switch (tile.to) {
    case "/suggestions":
      return data.suggestions_count > 0
        ? t("navPreviewSuggestionsCount", { count: data.suggestions_count })
        : t("noSuggestions");
    case "/posts":
      return data.posts_count > 0
        ? t("navPreviewPostsCount", { count: data.posts_count })
        : t("allReviewed");
    case "/batch":
      return data.batch_count > 0
        ? t("navPreviewBatchCount", { count: data.batch_count })
        : t("noBatch");
    case "/queue": {
      const nextTime = data.next_scheduled_at
        ? formatShortTime(data.next_scheduled_at)
        : null;
      return nextTime
        ? t("navPreviewQueueNext", { time: nextTime })
        : t("scheduledMessages");
    }
    case "/trash":
      return data.trash_count > 0
        ? t("navPreviewTrashCount", { count: data.trash_count })
        : t("noTrash");
  }
}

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
      <PageHeader title={title} className="max-w-[1360px]" />

      <div className="mx-auto w-full max-w-[1360px] space-y-5 pt-4 sm:pt-5">
        <div className="weba-glass-island grid grid-cols-1 divide-y divide-border/50 overflow-hidden rounded-[24px] lg:grid-cols-12 lg:divide-x lg:divide-y-0">
          <div className="space-y-4 p-4 sm:p-5 lg:col-span-5">
            <div className="flex items-center gap-3.5">
              <Skeleton className="h-14 w-14 shrink-0 rounded-full" />
              <div className="min-w-0 flex-1 space-y-2">
                <Skeleton className="h-5 w-40" />
                <Skeleton className="h-3.5 w-28" />
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Skeleton className="h-8 w-28 rounded-full" />
              <Skeleton className="h-8 w-20 rounded-full" />
              <Skeleton className="h-8 w-20 rounded-full" />
              <Skeleton className="h-8 w-24 rounded-full" />
            </div>
          </div>

          <div className="divide-y divide-border/50 p-2 lg:col-span-7">
            {METRIC_TILES.map((tile) => (
              <div key={tile.to} className="flex items-center gap-3 px-3 py-2.5">
                <Skeleton className="h-10 w-10 shrink-0 rounded-full" />
                <div className="min-w-0 flex-1 space-y-1.5">
                  <Skeleton className="h-4 w-36" />
                  <Skeleton className="h-3 w-28" />
                </div>
                <Skeleton className="h-6 w-10 rounded-full" />
              </div>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-5">
            <div className="tg-bubble space-y-3 rounded-[15px] p-4">
              <Skeleton className="h-5 w-32" />
              <Skeleton className="h-14 w-full" />
            </div>
            <div className="weba-glass-island space-y-3 rounded-[24px] p-4 sm:p-5">
              <Skeleton className="h-5 w-36" />
              <Skeleton className="h-36 w-full rounded-[14px]" />
            </div>
          </div>
          <div className="weba-glass-island space-y-3 rounded-[24px] p-4 sm:p-5 lg:col-span-7">
            <Skeleton className="h-5 w-36" />
            <Skeleton className="h-14 w-full rounded-[14px]" />
            <Skeleton className="h-14 w-full rounded-[14px]" />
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

function RecentEventRow({ event }: { event: EventEntry }) {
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

  return (
    <li className="py-0.5 first:pt-0 last:pb-0">
      <div
        data-testid="dashboard-recent-event-row"
        className="flex min-w-0 items-start gap-3 rounded-[14px] px-3 py-2.5 transition-colors duration-150 hover:bg-hover/65 dark:hover:bg-white/[0.06]"
      >
        <TelegramAvatar
          icon={avatarIcon}
          color={EVENT_INTENT_AVATAR_COLOR[intent]}
          size="md"
          className="mt-0.5 h-10 w-10"
        />

        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              <span className="truncate text-[15px] leading-[1.35] font-medium text-text">
                {humanizeEventAction(event.action, language)}
              </span>
              {event.origin ? (
                <Badge variant="muted" className="text-[11.5px]">
                  {humanizeEventAction(event.origin, language)}
                </Badge>
              ) : null}
              {event.items.length > 0 ? (
                <span className="text-[11.5px] leading-4 text-text-secondary tabular-nums">
                  {formatItemCount(event.items.length, language)}
                </span>
              ) : null}
            </div>

            <time
              dateTime={event.timestamp ?? undefined}
              title={formatDisplayDate(event.timestamp)}
              className="mt-0.5 shrink-0 text-[11.5px] leading-4 text-text-secondary tabular-nums"
            >
              {formatShortTime(event.timestamp)}
            </time>
          </div>

          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] leading-[1.35] text-text-secondary">
            <span className="inline-flex min-w-0 items-center gap-1 font-medium text-tg-link">
              <User className="h-3.5 w-3.5 shrink-0 opacity-80" aria-hidden="true" />
              <span className="truncate">{actor}</span>
            </span>
            {source ? (
              <span className="max-w-[min(220px,100%)] truncate">
                {t("submittedVia", { source })}
              </span>
            ) : null}
            {firstItemName ? (
              <code className="max-w-[min(220px,100%)] truncate rounded-[6px] bg-surface-2/80 px-1.5 py-0.5 font-mono text-[11.5px] text-text dark:bg-white/[0.07]">
                {firstItemName}
              </code>
            ) : null}
          </div>

          {extraEntries.length > 0 ? (
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              {extraEntries.map(([key, value]) => (
                <span
                  key={key}
                  className="inline-flex max-w-full min-w-0 items-baseline gap-1 rounded-[8px] border border-border/50 bg-surface-2/50 px-2 py-0.5 text-[11.5px] leading-4 tabular-nums dark:bg-white/[0.05]"
                >
                  <span className="shrink-0 text-text-secondary">
                    {humanizeEventKey(key, language)}:
                  </span>
                  <span className="truncate font-medium text-text">
                    {formatExtraValue(value)}
                  </span>
                </span>
              ))}
            </div>
          ) : null}
        </div>
      </div>
    </li>
  );
}

export function DashboardPage() {
  const { session, language, t } = useSession();
  const queryClient = useQueryClient();
  const [uploadOpen, setUploadOpen] = useState(false);

  const query = useQuery({
    queryKey: ["dashboard"],
    queryFn: api.getDashboard,
  });

  const pauseQuery = useQuery({
    queryKey: ["queue-pause"],
    queryFn: api.getQueuePause,
    retry: false,
  });

  const resumeMutation = useMutation({
    mutationFn: () => api.setQueuePause({ paused: false }),
    onSuccess: async (nextState) => {
      queryClient.setQueryData(["queue-pause"], {
        paused: nextState.paused,
        paused_until: nextState.paused_until,
        indefinite: nextState.indefinite,
      });
      tgToast.success(t("toastPostingResumed"));
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["queue-pause"] }),
        queryClient.invalidateQueries({ queryKey: ["events"] }),
      ]);
    },
    onError: (error: Error) => {
      tgToast.error(t("toastActionFailed"), { description: error.message });
    },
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
        <PageHeader title={t("dashboard")} className="max-w-[1360px]" />
        <div className="mx-auto w-full max-w-[1360px] pt-5">
          <ErrorState
            message={t("errorPrefix", {
              message: query.error?.message ?? t("unexpectedError"),
            })}
            retryLabel={t("retry")}
            onRetry={() => void query.refetch()}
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

  const botTitle = session?.bot_username?.trim()
    ? `@${session.bot_username.trim().replace(/^@+/, "")}`
    : t("channelFeed");
  const adminLabel = session?.username?.trim()
    ? `@${session.username.trim().replace(/^@+/, "")}`
    : t("moderationBot");
  const channelPeerColor = getDeterministicPeerColor(
    session?.bot_username?.trim() || "channel",
  );
  const isAutoPostingPaused = Boolean(pauseQuery.data?.paused);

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
        className="max-w-[1360px]"
        actions={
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
        }
      />

      <div className="mx-auto w-full max-w-[1360px] space-y-5 pt-4 sm:pt-5">
        {isAutoPostingPaused && pauseQuery.data ? (
          <div
            role="status"
            data-testid="dashboard-pause-banner"
            className="weba-glass-island flex flex-wrap items-center justify-between gap-3 rounded-[24px] border border-warning/30 px-4 py-3 sm:px-5"
          >
            <div className="flex min-w-0 items-center gap-3">
              <TelegramAvatar
                icon={PauseCircle}
                color="amber"
                size="md"
                className="h-10 w-10 shrink-0"
              />
              <div className="min-w-0">
                <p className="text-[15px] leading-[1.35] font-semibold text-text">
                  {t("autoPostingStatus")}
                </p>
                <p className="truncate text-[13px] leading-[1.35] text-warning-ink">
                  {pauseQuery.data.indefinite || !pauseQuery.data.paused_until
                    ? t("autoPostingPausedIndefinite")
                    : t("autoPostingPausedUntil", {
                        time: formatDisplayDate(
                          new Date(
                            pauseQuery.data.paused_until * 1000,
                          ).toISOString(),
                        ),
                      })}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Link
                to="/queue"
                search={DEFAULT_PAGINATED_SEARCH}
                className={buttonClasses({ variant: "outline", size: "sm" })}
              >
                <span>{t("queue")}</span>
              </Link>
              <Button
                type="button"
                variant="primary"
                size="sm"
                disabled={resumeMutation.isPending}
                onClick={() => resumeMutation.mutate()}
              >
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t("resumePosting")}</span>
              </Button>
            </div>
          </div>
        ) : null}

        {/* Telegram Channel Profile / Overview Island */}
        <div className="weba-glass-island grid grid-cols-1 divide-y divide-border/50 overflow-hidden rounded-[24px] lg:grid-cols-12 lg:divide-x lg:divide-y-0">
          {/* Channel Identity + Quick Action Pills */}
          <div className="flex min-w-0 flex-col justify-between gap-4 p-4 sm:p-5 lg:col-span-5">
            <div className="flex min-w-0 items-center gap-3.5">
              <TelegramAvatar
                icon={Send}
                color={channelPeerColor}
                size="lg"
                activeRing
                className="h-14 w-14 shadow-[0_8px_20px_-8px_rgba(0,0,0,0.28),inset_0_1px_0_rgba(255,255,255,0.28)]"
              />
              <div className="min-w-0 flex-1 space-y-0.5">
                <h2 className="truncate text-[18px] leading-snug font-semibold tracking-[-0.015em] text-text">
                  {botTitle}
                </h2>
                <p className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[13px] leading-[1.35] text-text-secondary">
                  <span className="truncate font-medium text-tg-link">
                    {adminLabel}
                  </span>
                  <span aria-hidden="true" className="opacity-45">
                    ·
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span
                      aria-hidden="true"
                      className={cn(
                        "h-1.5 w-1.5 rounded-full",
                        isAutoPostingPaused ? "bg-warning" : "bg-success",
                      )}
                    />
                    <span>
                      {isAutoPostingPaused
                        ? t("jobPausedStatus")
                        : t("autoPostingActive")}
                    </span>
                  </span>
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-[11.5px] leading-4 text-text-secondary tabular-nums">
              <span className="inline-flex items-center rounded-full bg-surface-2/75 px-2.5 py-1 font-medium dark:bg-white/[0.07]">
                {t("mediaReceived")}: {formatNumber(mediaReceivedToday)}
              </span>
              <span className="inline-flex items-center rounded-full bg-accent-soft px-2.5 py-1 font-semibold text-tg-link">
                {t("published")}: {formatNumber(publishedToday)}
              </span>
              {approvedToday > 0 ? (
                <span className="inline-flex items-center rounded-full bg-success-soft px-2.5 py-1 font-medium text-success-ink">
                  {t("approved")}: {formatNumber(approvedToday)}
                </span>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              <Link
                to="/swipe-review"
                className={buttonClasses({
                  variant: "primary",
                  size: "sm",
                  className: "rounded-full",
                })}
              >
                <Hand className="h-4 w-4" aria-hidden="true" />
                <span>{t("swipeReview")}</span>
                {totalPendingModeration > 0 ? (
                  <span className="ml-0.5 rounded-full bg-black/15 px-1.5 py-0.5 text-[11.5px] leading-none tabular-nums dark:bg-white/20">
                    {totalPendingModeration > 999 ? "999+" : totalPendingModeration}
                  </span>
                ) : null}
              </Link>
              <Link
                to="/posts"
                search={DEFAULT_POSTS_SEARCH}
                className={buttonClasses({
                  variant: "outline",
                  size: "sm",
                  className: "rounded-full",
                })}
              >
                <FileText className="h-4 w-4" aria-hidden="true" />
                <span>{t("posts")}</span>
              </Link>
              <Link
                to="/queue"
                search={DEFAULT_PAGINATED_SEARCH}
                className={buttonClasses({
                  variant: "outline",
                  size: "sm",
                  className: "rounded-full",
                })}
              >
                <Clock className="h-4 w-4" aria-hidden="true" />
                <span>{t("queue")}</span>
              </Link>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="rounded-full"
                onClick={() => setUploadOpen(true)}
              >
                <Upload className="h-4 w-4" aria-hidden="true" />
                <span>{t("uploadMedia")}</span>
              </Button>
            </div>
          </div>

          {/* Compact Telegram-style stat rows with 40px peer avatars */}
          <section
            aria-label={t("operationalKpis")}
            className="min-w-0 p-2 lg:col-span-7"
          >
            <div className="divide-y divide-border/50">
              {METRIC_TILES.map((tile) => {
                const count = data[tile.countKey];
                const subtitle = getMetricRowSubtitle(tile, data, t);
                const rowClassName =
                  "tap-pressable group flex min-w-0 items-center gap-3 rounded-[14px] px-3 py-2.5 transition-colors duration-150 hover:bg-hover/65 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent dark:hover:bg-white/[0.06]";
                const rowContent = (
                  <>
                    <TelegramAvatar
                      icon={tile.icon}
                      color={tile.peerColor}
                      size="md"
                      className="h-10 w-10"
                    />
                    <div className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] leading-[1.35] font-medium text-text">
                        {t(tile.labelKey)}
                      </span>
                      <span className="block truncate text-[13px] leading-[1.35] text-text-secondary">
                        {subtitle}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <span
                        className={cn(
                          "inline-flex h-6 min-w-6 items-center justify-center rounded-full px-2 text-[11.5px] leading-none font-semibold tabular-nums",
                          count > 0
                            ? "bg-accent-soft text-tg-link"
                            : "bg-surface-2/80 text-text-secondary dark:bg-white/[0.07]",
                        )}
                      >
                        {formatNumber(count)}
                      </span>
                      <ChevronRight
                        aria-hidden="true"
                        className="h-4 w-4 shrink-0 text-text-secondary/75 transition-transform duration-150 group-hover:translate-x-0.5"
                      />
                    </div>
                  </>
                );

                return (
                  <div key={tile.to} className="py-0.5 first:pt-0 last:pb-0">
                    {tile.to === "/suggestions" ? (
                      <Link
                        to={tile.to}
                        search={tile.search}
                        className={rowClassName}
                      >
                        {rowContent}
                      </Link>
                    ) : tile.to === "/posts" ? (
                      <Link
                        to={tile.to}
                        search={tile.search}
                        className={rowClassName}
                      >
                        {rowContent}
                      </Link>
                    ) : (
                      <Link
                        to={tile.to}
                        search={tile.search}
                        className={rowClassName}
                      >
                        {rowContent}
                      </Link>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        </div>

        {/* Main asymmetric Telegram overview grid */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Left column: Next Scheduled Post outgoing bubble + 24h Activity Pulse */}
          <div className="flex min-w-0 flex-col gap-5 lg:col-span-5">
            {/* Next Scheduled Post outgoing Web A bubble with 9x20 tail + inline keyboard */}
            <div className={cn("min-w-0", hasScheduledNext ? "pr-2.5" : "pl-2.5")}>
              <div className="relative">
                <TelegramBubbleTail isOwn={hasScheduledNext} />
                <div
                  className={cn(
                    "relative z-[2] space-y-3 px-4 py-3.5",
                    hasScheduledNext
                      ? "tg-bubble-out tg-bubble-with-tail rounded-[15px] rounded-bl-[15px] rounded-br-none"
                      : "tg-bubble tg-bubble-with-tail rounded-[15px] rounded-bl-none",
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <TelegramAvatar icon={Clock} color="violet" size="xs" />
                      <h2
                        className={cn(
                          "truncate text-[15px] leading-[1.35] font-semibold",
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
                        "text-[13px] leading-[1.35] font-medium",
                        hasScheduledNext
                          ? "text-[#2d5830] dark:text-white/90"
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
                        ? "text-[#2d5830] dark:text-white/90"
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
                  <span className="font-mono text-[11.5px] tabular-nums opacity-80">
                    {formatNumber(data.batch_count)}
                  </span>
                </Link>
              </TelegramInlineKeyboard>
            </div>

            {/* 24h Activity Pulse floating Web A Liquid Glass Island */}
            <section className="weba-glass-island flex-1 overflow-hidden rounded-[24px]">
              <div className="flex items-center justify-between gap-3 border-b border-border/50 px-4 py-3 sm:px-5">
                <div className="flex min-w-0 items-center gap-3">
                  <TelegramAvatar
                    icon={BarChart3}
                    color="violet"
                    size="sm"
                    className="h-9 w-9"
                  />
                  <h2 className="truncate text-[15px] leading-[1.35] font-semibold text-text">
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
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </div>

              <ul className="divide-y divide-border/50 px-2 py-1">
                {activityRows.map((row) => (
                  <li key={row.key} className="py-0.5 first:pt-0 last:pb-0">
                    <div className="flex items-center justify-between gap-3 rounded-[14px] px-3 py-2.5 transition-colors duration-150 hover:bg-hover/65 dark:hover:bg-white/[0.06]">
                      <div className="min-w-0">
                        <p className="text-[15px] leading-[1.35] font-medium text-text">
                          {row.label}
                        </p>
                        {row.detail ? (
                          <p className="truncate text-[13px] leading-[1.35] text-text-secondary tabular-nums">
                            {row.detail}
                          </p>
                        ) : null}
                      </div>
                      <Badge variant={row.variant} className="shrink-0 tabular-nums">
                        {formatNumber(row.value)}
                      </Badge>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          </div>

          {/* Right column: Recent Events as clean Web A chat-list rows */}
          <section className="weba-glass-island flex min-w-0 flex-col overflow-hidden rounded-[24px] lg:col-span-7">
            <div className="flex items-center justify-between gap-3 border-b border-border/50 px-4 py-3 sm:px-5">
              <div className="flex min-w-0 items-center gap-3">
                <TelegramAvatar
                  icon={Activity}
                  color="blue"
                  size="sm"
                  className="h-9 w-9"
                />
                <h2 className="truncate text-[15px] leading-[1.35] font-semibold text-text">
                  {t("recentEvents")}
                </h2>
                <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-accent-soft px-1.5 text-[11.5px] leading-none font-semibold text-tg-link tabular-nums">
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
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </div>

            {data.recent_events.length === 0 ? (
              <EmptyState
                embedded
                title={t("noEventsYet")}
                icon={<Activity className="h-5 w-5" />}
                className="flex-1"
              />
            ) : (
              <div className="divide-y divide-border/50">
                {eventDayGroups.map((dayGroup) => (
                  <div key={dayGroup.dayKey} className="py-2">
                    <div className="flex justify-center px-3 pt-0.5 pb-2">
                      <TelegramDatePill inline>{dayGroup.label}</TelegramDatePill>
                    </div>
                    <ol className="divide-y divide-border/50 px-2">
                      {dayGroup.events.map((event, index) => (
                        <RecentEventRow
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

      <UploadMediaDialog
        open={uploadOpen}
        onOpenChange={setUploadOpen}
        defaultDestination="posts"
      />
    </div>
  );
}

export default DashboardPage;
