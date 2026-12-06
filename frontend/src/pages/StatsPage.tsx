import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  ExternalLink,
  RefreshCw,
  RotateCcw,
} from "lucide-react";
import { toast } from "sonner";
import { EChart } from "@/components/charts/EChart";
import {
  buildActivityTrendOption,
  buildHourlyRhythmOption,
  buildProcessingHistogramOption,
  buildScheduleDelayOption,
  buildSourceAcceptanceOption,
  buildTelegramGraphOption,
  clampPercent,
  computeApprovalWindowRate,
  computeSuccessWindowRate,
  formatHourLabel,
  formatHours,
  formatMetricValue,
  formatMinutes,
  formatNumber,
  formatPercent,
  formatSeconds,
  percentDelta,
  sumMetric,
  type SourceAcceptanceItem,
  type TelegramChannelItem,
} from "@/components/charts/statsCharts";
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
import { Badge, type BadgeVariant } from "@/components/ui/Badge";
import { Button, buttonClasses } from "@/components/ui/Button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card";
import { PageHeader } from "@/components/ui/PageHeader";
import { ErrorState, LoadingState } from "@/components/ui/PageState";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/Tabs";
import { api } from "@/lib/api";
import { formatDisplayDate } from "@/lib/datetime";
import { translations, type SupportedLanguage, type TranslationKey } from "@/lib/i18n";
import type { ResolvedTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";
import { useSession } from "@/providers/SessionProvider";
import { useTheme } from "@/providers/ThemeProvider";

const TELEGRAM_CHANNEL_KIND_KEYS: Record<string, TranslationKey> = {
  broadcast: "telegramChannelBroadcast",
  megagroup: "telegramChannelMegagroup",
  group: "telegramChannelGroup",
};

const TELEGRAM_METRIC_KEYS: Record<string, TranslationKey> = {
  followers: "followers",
  viewsPerPost: "viewsPerPost",
  views_per_post: "viewsPerPost",
  sharesPerPost: "sharesPerPost",
  shares_per_post: "sharesPerPost",
  reactionsPerPost: "reactionsPerPost",
  reactions_per_post: "reactionsPerPost",
  enabledNotifications: "enabledNotifications",
  enabled_notifications: "enabledNotifications",
  members: "members",
  messages: "messagesMetric",
  messagesMetric: "messagesMetric",
  viewers: "viewers",
  posters: "posters",
};

const TELEGRAM_GRAPH_KEYS: Record<string, TranslationKey> = {
  followers: "followersGraph",
  followersGraph: "followersGraph",
  growth: "growthGraph",
  growthGraph: "growthGraph",
  interactions: "interactionsGraph",
  interactionsGraph: "interactionsGraph",
  top_hours: "topHoursGraph",
  topHours: "topHoursGraph",
  topHoursGraph: "topHoursGraph",
  views_by_source: "viewsBySourceGraph",
  viewsBySource: "viewsBySourceGraph",
  viewsBySourceGraph: "viewsBySourceGraph",
  members: "membersGraph",
  membersGraph: "membersGraph",
  messages: "messagesGraph",
  messagesGraph: "messagesGraph",
  weekdays: "weekdaysGraph",
  weekdaysGraph: "weekdaysGraph",
  languages: "languagesGraph",
  languagesGraph: "languagesGraph",
  mute: "muteGraph",
  muteGraph: "muteGraph",
  reactions_by_emotion: "reactionsByEmotionGraph",
  reactionsByEmotion: "reactionsByEmotionGraph",
  reactionsByEmotionGraph: "reactionsByEmotionGraph",
  new_followers_by_source: "newFollowersBySourceGraph",
  newFollowersBySource: "newFollowersBySourceGraph",
  newFollowersBySourceGraph: "newFollowersBySourceGraph",
  story_interactions: "storyInteractionsGraph",
  storyInteractions: "storyInteractionsGraph",
  storyInteractionsGraph: "storyInteractionsGraph",
  iv_interactions: "ivInteractionsGraph",
  ivInteractions: "ivInteractionsGraph",
  ivInteractionsGraph: "ivInteractionsGraph",
};

function isTranslationKey(key: string): key is TranslationKey {
  return key in translations.en;
}

function humanizeFallbackKey(rawKey: string): string {
  const normalized = rawKey
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim();
  if (!normalized) {
    return rawKey;
  }
  return normalized.charAt(0).toUpperCase() + normalized.slice(1).toLowerCase();
}

function resolveTelegramChannelKind(
  kind: string,
  t: (key: TranslationKey, params?: Record<string, string | number>) => string,
): string {
  const mapped = TELEGRAM_CHANNEL_KIND_KEYS[kind.toLowerCase()];
  if (mapped) {
    return t(mapped);
  }
  return humanizeFallbackKey(kind);
}

function resolveTelegramMetricLabel(
  key: string,
  t: (key: TranslationKey, params?: Record<string, string | number>) => string,
): string {
  const mapped = TELEGRAM_METRIC_KEYS[key];
  if (mapped) {
    return t(mapped);
  }
  if (isTranslationKey(key)) {
    return t(key);
  }
  return humanizeFallbackKey(key);
}

function resolveTelegramGraphTitle(
  titleKey: string | undefined,
  key: string,
  t: (key: TranslationKey, params?: Record<string, string | number>) => string,
): string {
  if (titleKey) {
    const mappedTitle = TELEGRAM_GRAPH_KEYS[titleKey];
    if (mappedTitle) {
      return t(mappedTitle);
    }
    if (isTranslationKey(titleKey)) {
      return t(titleKey);
    }
  }
  const mappedKey = TELEGRAM_GRAPH_KEYS[key];
  if (mappedKey) {
    return t(mappedKey);
  }
  if (isTranslationKey(key)) {
    return t(key);
  }
  return humanizeFallbackKey(titleKey || key);
}

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return false;
    }
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  });

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const handleChange = (event: MediaQueryListEvent) => {
      setReduced(event.matches);
    };
    query.addEventListener("change", handleChange);
    return () => {
      query.removeEventListener("change", handleChange);
    };
  }, []);

  return reduced;
}

function formatSignedDelta(value: number, suffix = "%"): string {
  if (!Number.isFinite(value) || Math.abs(value) < 0.05) {
    return `0.0${suffix}`;
  }
  const sign = value > 0 ? "+" : "";
  return `${sign}${value.toFixed(1)}${suffix}`;
}

function getDeltaVariant(value: number): BadgeVariant {
  if (!Number.isFinite(value) || Math.abs(value) < 0.05) {
    return "muted";
  }
  return value > 0 ? "success" : "danger";
}

function KpiTile({
  label,
  value,
  subtext,
  delta,
  deltaSuffix = "%",
  deltaPeriodLabel,
}: {
  label: string;
  value: string;
  subtext: string;
  delta?: number;
  deltaSuffix?: string;
  deltaPeriodLabel?: string;
}) {
  return (
    <Card className="p-4">
      <div className="flex items-start justify-between gap-2">
        <p className="text-xs font-medium text-text-secondary">{label}</p>
        {delta !== undefined ? (
          <Badge variant={getDeltaVariant(delta)} className="shrink-0">
            {formatSignedDelta(delta, deltaSuffix)}
          </Badge>
        ) : null}
      </div>
      <p className="mt-2 text-2xl font-semibold tracking-[-0.02em] text-text tabular-nums">
        {value}
      </p>
      <div className="mt-1.5 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 text-xs text-text-secondary">
        <span className="min-w-0 tabular-nums">{subtext}</span>
        {delta !== undefined && deltaPeriodLabel ? (
          <span className="shrink-0 text-text-secondary">{deltaPeriodLabel}</span>
        ) : null}
      </div>
    </Card>
  );
}

function RecessedMetricCell({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-[10px] bg-surface-2 px-3 py-2.5">
      <span className="text-xs text-text-secondary">{label}</span>
      <span className="text-sm font-medium text-text tabular-nums">{value}</span>
    </div>
  );
}

function OperationalKpiRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-4 py-2.5 text-sm">
      <dt className="text-text-secondary">{label}</dt>
      <dd className="font-medium text-text tabular-nums">{value}</dd>
    </div>
  );
}

function TelegramChannelPanel({
  channel,
  resolvedTheme,
  locale,
  reducedMotion,
  language,
  t,
}: {
  channel: TelegramChannelItem;
  resolvedTheme: ResolvedTheme;
  locale: string;
  reducedMotion: boolean;
  language: SupportedLanguage;
  t: (key: TranslationKey, params?: Record<string, string | number>) => string;
}) {
  const postColumnLabels = useMemo(
    () =>
      language === "ru"
        ? {
            post: "Пост",
            views: "Просмотры",
            forwards: "Репосты",
            reactions: "Реакции",
          }
        : {
            post: "Post",
            views: "Views",
            forwards: "Forwards",
            reactions: "Reactions",
          },
    [language],
  );

  return (
    <Card>
      <CardHeader className="border-b border-border pb-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <CardTitle className="truncate">{channel.title}</CardTitle>
              <Badge variant="muted">
                {resolveTelegramChannelKind(channel.kind, t)}
              </Badge>
            </div>
            <p className="font-mono text-xs text-text-secondary">
              {channel.username ? `@${channel.username}` : channel.peer}
            </p>
          </div>
          {channel.period?.start || channel.period?.end ? (
            <p className="text-xs text-text-secondary tabular-nums">
              {t("telegramPeriod")}: {formatDisplayDate(channel.period?.start)} –{" "}
              {formatDisplayDate(channel.period?.end)}
            </p>
          ) : null}
        </div>
      </CardHeader>

      <CardContent className="space-y-6">
        {channel.error ? (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-[10px] border border-danger/30 bg-danger-soft px-4 py-3 text-sm text-danger-ink"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              {t("telegramFetchError")}: {channel.error}
            </span>
          </div>
        ) : (
          <>
            {channel.summary_metrics.length > 0 ? (
              <div
                className={cn(
                  "grid gap-3",
                  channel.summary_metrics.length === 1
                    ? "grid-cols-1"
                    : channel.summary_metrics.length === 2
                      ? "grid-cols-1 sm:grid-cols-2"
                      : "grid-cols-1 sm:grid-cols-2 lg:grid-cols-4",
                )}
              >
                {channel.summary_metrics.map((metric) => {
                  const label = resolveTelegramMetricLabel(metric.key, t);
                  const deltaVariant = getDeltaVariant(metric.delta);
                  const signedCount =
                    metric.delta > 0
                      ? `+${formatMetricValue(metric.delta, locale)}`
                      : formatMetricValue(metric.delta, locale);

                  return (
                    <div
                      key={metric.key}
                      className="rounded-[10px] bg-surface-2 p-3.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <p className="text-xs font-medium text-text-secondary">
                          {label}
                        </p>
                        <Badge variant={deltaVariant} className="shrink-0">
                          {formatSignedDelta(metric.delta_pct)}
                        </Badge>
                      </div>
                      <p className="mt-2 text-xl font-semibold tracking-[-0.02em] text-text tabular-nums">
                        {formatMetricValue(metric.current, locale)}
                      </p>
                      <p className="mt-1 text-xs text-text-secondary tabular-nums">
                        {t("previous")}: {formatMetricValue(metric.previous, locale)} ·{" "}
                        {signedCount}
                      </p>
                    </div>
                  );
                })}
              </div>
            ) : null}

            {channel.ratio_metrics.length > 0 ? (
              <div
                className={cn(
                  "grid gap-3",
                  channel.ratio_metrics.length === 1
                    ? "grid-cols-1"
                    : channel.ratio_metrics.length === 2
                      ? "grid-cols-1 sm:grid-cols-2"
                      : "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3",
                )}
              >
                {channel.ratio_metrics.map((metric) => {
                  const label = resolveTelegramMetricLabel(metric.key, t);
                  const pct = clampPercent(metric.percentage);

                  return (
                    <div
                      key={metric.key}
                      className="rounded-[10px] bg-surface-2 p-3.5"
                    >
                      <div className="flex items-baseline justify-between gap-2">
                        <p className="text-xs font-medium text-text-secondary">
                          {label}
                        </p>
                        <span className="text-sm font-semibold text-text tabular-nums">
                          {formatPercent(pct)}
                        </span>
                      </div>
                      <div
                        className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-border-strong"
                        role="progressbar"
                        aria-label={label}
                        aria-valuenow={Math.round(pct)}
                        aria-valuemin={0}
                        aria-valuemax={100}
                      >
                        <div
                          className="h-full w-full origin-left rounded-full bg-accent transition-transform duration-200 motion-reduce:transition-none"
                          style={{ transform: `scaleX(${pct / 100})` }}
                        />
                      </div>
                      <p className="mt-1.5 text-xs text-text-secondary tabular-nums">
                        {formatMetricValue(metric.part, locale)} /{" "}
                        {formatMetricValue(metric.total, locale)}
                      </p>
                    </div>
                  );
                })}
              </div>
            ) : null}

            {channel.graphs.length > 0 ? (
              <div
                className={cn(
                  "grid gap-4",
                  channel.graphs.length === 1
                    ? "grid-cols-1"
                    : "grid-cols-1 lg:grid-cols-2",
                )}
              >
                {channel.graphs.map((graph) => {
                  const title = resolveTelegramGraphTitle(
                    graph.title_key,
                    graph.key,
                    t,
                  );
                  const hasData =
                    (graph.points?.length ?? 0) > 0 &&
                    (graph.series?.length ?? 0) > 0;
                  const option = hasData
                    ? buildTelegramGraphOption(graph, resolvedTheme, {
                        locale,
                        reducedMotion,
                      })
                    : null;

                  return (
                    <div
                      key={graph.key}
                      className="rounded-[10px] border border-border bg-surface p-4"
                    >
                      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                        <h4 className="text-sm font-semibold text-text">{title}</h4>
                        {graph.percentage ? (
                          <Badge variant="muted">%</Badge>
                        ) : null}
                      </div>

                      {graph.error ? (
                        <div
                          role="status"
                          className="mb-3 flex items-start gap-2 rounded-[8px] border border-warning/30 bg-warning-soft px-3 py-2 text-xs text-warning-ink"
                        >
                          <AlertCircle
                            className="mt-0.5 h-3.5 w-3.5 shrink-0"
                            aria-hidden="true"
                          />
                          <span>{graph.error}</span>
                        </div>
                      ) : null}

                      {option ? (
                        <EChart option={option} height={250} ariaLabel={title} />
                      ) : (
                        <p className="py-10 text-center text-xs text-text-secondary">
                          {graph.error ?? t("noResultsFound")}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : null}

            <div className="border-t border-border pt-5">
              <div className="mb-3 flex items-center justify-between gap-2">
                <h4 className="text-sm font-semibold text-text">
                  {t("recentTopPosts")}
                </h4>
                <Badge variant="muted">{channel.recent_posts.length}</Badge>
              </div>

              {channel.recent_posts.length === 0 ? (
                <p className="text-sm text-text-secondary">
                  {t("noRecentTopPosts")}
                </p>
              ) : (
                <div className="overflow-x-auto rounded-[10px] border border-border">
                  <table className="w-full border-collapse text-left text-sm">
                    <thead>
                      <tr className="border-b border-border bg-surface-2/70 text-xs font-medium text-text-secondary">
                        <th scope="col" className="px-3.5 py-2.5 font-medium">
                          {postColumnLabels.post}
                        </th>
                        <th
                          scope="col"
                          className="px-3.5 py-2.5 text-right font-medium"
                        >
                          {postColumnLabels.views}
                        </th>
                        <th
                          scope="col"
                          className="px-3.5 py-2.5 text-right font-medium"
                        >
                          {postColumnLabels.forwards}
                        </th>
                        <th
                          scope="col"
                          className="px-3.5 py-2.5 text-right font-medium"
                        >
                          {postColumnLabels.reactions}
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {channel.recent_posts.map((post) => (
                        <tr key={post.message_id} className="tap-hover-surface">
                          <td className="px-3.5 py-2.5 font-mono text-xs text-text">
                            {post.link ? (
                              <a
                                href={post.link}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1.5 font-medium text-accent hover:underline"
                              >
                                <span>#{post.message_id}</span>
                                <ExternalLink
                                  className="h-3.5 w-3.5 shrink-0"
                                  aria-hidden="true"
                                />
                              </a>
                            ) : (
                              <span>#{post.message_id}</span>
                            )}
                          </td>
                          <td className="px-3.5 py-2.5 text-right font-medium text-text tabular-nums">
                            {formatNumber(post.views, locale)}
                          </td>
                          <td className="px-3.5 py-2.5 text-right text-text-secondary tabular-nums">
                            {formatNumber(post.forwards, locale)}
                          </td>
                          <td className="px-3.5 py-2.5 text-right text-text-secondary tabular-nums">
                            {formatNumber(post.reactions, locale)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

export function StatsPage() {
  const queryClient = useQueryClient();
  const { language, t } = useSession();
  const { resolvedTheme } = useTheme();
  const reducedMotion = usePrefersReducedMotion();
  const [selectedChannelPeer, setSelectedChannelPeer] = useState<string | null>(null);

  const locale = language === "ru" ? "ru-RU" : "en-US";

  const query = useQuery({
    queryKey: ["stats"],
    queryFn: api.getStats,
  });

  const resetMutation = useMutation({
    mutationFn: api.resetStats,
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["stats"] }),
        queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
        queryClient.invalidateQueries({ queryKey: ["events"] }),
      ]);
      toast.success(t("resetDone"));
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const data = query.data;

  const sourceAcceptance = useMemo<SourceAcceptanceItem[]>(
    () =>
      (data?.source_acceptance ?? []).map((entry) => ({
        source: String(entry.source ?? t("unknown")),
        acceptance_rate: Number(entry.acceptance_rate ?? 0),
        submissions: Number(entry.submissions ?? 0),
        approved: Number(entry.approved ?? 0),
        rejected: Number(entry.rejected ?? 0),
      })),
    [data?.source_acceptance, t],
  );

  const activityTrendOption = useMemo(
    () =>
      data
        ? buildActivityTrendOption(
            data.activity_series,
            {
              received: t("mediaReceived"),
              approved: t("approved"),
              rejected: t("rejected"),
              published: t("publications"),
              errors: t("errors"),
            },
            resolvedTheme,
            { locale, reducedMotion },
          )
        : null,
    [data, locale, reducedMotion, resolvedTheme, t],
  );

  const hourlyRhythmOption = useMemo(
    () =>
      data
        ? buildHourlyRhythmOption(
            data.hourly_activity,
            {
              approved: t("approvals"),
              rejected: t("rejected"),
              published: t("publications"),
            },
            resolvedTheme,
            { locale, reducedMotion },
          )
        : null,
    [data, locale, reducedMotion, resolvedTheme, t],
  );

  const processingHistogramOption = useMemo(
    () =>
      data
        ? buildProcessingHistogramOption(
            data.processing_histogram,
            resolvedTheme,
            {
              locale,
              reducedMotion,
              kindLabels: {
                photo: t("imageOnly"),
                video: t("videoOnly"),
              },
            },
          )
        : null,
    [data, locale, reducedMotion, resolvedTheme, t],
  );

  const scheduleDelayOption = useMemo(
    () =>
      data
        ? buildScheduleDelayOption(
            data.schedule_delay_distribution,
            t("trackedScheduledPublishes"),
            resolvedTheme,
            { locale, reducedMotion },
          )
        : null,
    [data, locale, reducedMotion, resolvedTheme, t],
  );

  const sourceAcceptanceOption = useMemo(
    () =>
      sourceAcceptance.length > 0
        ? buildSourceAcceptanceOption(
            sourceAcceptance,
            {
              acceptanceRate: t("acceptanceRate"),
              approved: t("approved"),
              rejected: t("rejected"),
              submissions: t("submissions"),
            },
            resolvedTheme,
            { locale, reducedMotion },
          )
        : null,
    [locale, reducedMotion, resolvedTheme, sourceAcceptance, t],
  );

  if (query.isLoading) {
    return <LoadingState label={t("loading")} />;
  }

  if (query.isError || !data) {
    return (
      <ErrorState
        message={t("errorPrefix", {
          message: query.error?.message ?? t("unknown"),
        })}
        retryLabel={t("retry")}
        onRetry={() => void query.refetch()}
      />
    );
  }

  const {
    activity_series: activitySeries,
    approval_24h: approval24h,
    approval_total: approvalTotal,
    busiest_count: busiestCount,
    busiest_hour: busiestHour,
    current_batch_count: currentBatchCount,
    current_scheduled_count: currentScheduledCount,
    daily,
    daily_errors: dailyErrors,
    daily_post_counts: dailyPostCounts,
    decision_total_24h: decisionTotal24h,
    deliveries_per_post_24h: deliveriesPerPost,
    error_rate_24h: errorRate24h,
    hourly_activity: hourlyActivity,
    performance,
    processing_histogram: processingHistogram,
    publish_per_approval_24h: publishPerApproval,
    rejection_rate_24h: rejectionRate24h,
    schedule_delay_distribution: scheduleDelayDistribution,
    schedule_health: scheduleHealth,
    success_24h: success24h,
    telegram_channel_analytics: telegramAnalytics,
    total_errors: totalErrors,
  } = data;

  const currentWindow = activitySeries.slice(-7);
  const previousWindow = activitySeries.slice(-14, -7);

  const receivedTrend = percentDelta(
    sumMetric(currentWindow, "received"),
    sumMetric(previousWindow, "received"),
  );
  const approvedTrend = percentDelta(
    sumMetric(currentWindow, "approved"),
    sumMetric(previousWindow, "approved"),
  );
  const publishedTrend = percentDelta(
    sumMetric(currentWindow, "published"),
    sumMetric(previousWindow, "published"),
  );

  const currentApprovalWindow = computeApprovalWindowRate(
    sumMetric(currentWindow, "approved"),
    sumMetric(currentWindow, "processed"),
  );
  const previousApprovalWindow = computeApprovalWindowRate(
    sumMetric(previousWindow, "approved"),
    sumMetric(previousWindow, "processed"),
  );
  const approvalRateDelta = currentApprovalWindow - previousApprovalWindow;

  const currentSuccessWindow = computeSuccessWindowRate(
    sumMetric(currentWindow, "received"),
    sumMetric(currentWindow, "errors"),
  );
  const previousSuccessWindow = computeSuccessWindowRate(
    sumMetric(previousWindow, "received"),
    sumMetric(previousWindow, "errors"),
  );
  const successRateDelta = currentSuccessWindow - previousSuccessWindow;

  const dailyApproved =
    Number(daily.photos_approved ?? 0) + Number(daily.videos_approved ?? 0);
  const dailyRejected =
    Number(daily.photos_rejected ?? 0) + Number(daily.videos_rejected ?? 0);
  const queuePressure = currentBatchCount + currentScheduledCount;
  const published14d = dailyPostCounts.reduce((total, item) => total + item.count, 0);
  const busiestHourLabel =
    busiestHour === null ? "—" : formatHourLabel(busiestHour);
  const hasHistogramData = Object.values(processingHistogram).some(
    (buckets) => buckets.length > 0,
  );
  const telegramChannels = telegramAnalytics?.channels ?? [];
  const activeChannelPeer =
    selectedChannelPeer &&
    telegramChannels.some((channel) => channel.peer === selectedChannelPeer)
      ? selectedChannelPeer
      : (telegramChannels[0]?.peer ?? "");

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("analytics")}
        description={t("operationalKpis")}
        actions={
          <>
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
                aria-hidden="true"
              />
              {t("refresh")}
            </Button>

            <AlertDialog>
              <AlertDialogTrigger
                disabled={resetMutation.isPending}
                className={buttonClasses({ variant: "outline", size: "sm" })}
              >
                <RotateCcw className="h-4 w-4" aria-hidden="true" />
                {resetMutation.isPending ? t("resetting") : t("resetStats")}
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>{t("statsResetTitle")}</AlertDialogTitle>
                  <AlertDialogDescription>
                    {t("statsResetDescription")}
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel disabled={resetMutation.isPending}>
                    {t("cancel")}
                  </AlertDialogCancel>
                  <AlertDialogAction
                    variant="danger"
                    disabled={resetMutation.isPending}
                    onClick={() => resetMutation.mutate()}
                  >
                    {t("resetStats")}
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </>
        }
      />

      <section aria-label={t("operationalKpis")}>
        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
          <KpiTile
            label={t("mediaReceived")}
            value={formatNumber(Number(daily.media_received ?? 0), locale)}
            subtext={`${t("decisions")}: ${formatNumber(decisionTotal24h, locale)}`}
            delta={receivedTrend}
            deltaPeriodLabel={t("trendVsPrev7d")}
          />
          <KpiTile
            label={t("approved")}
            value={formatNumber(dailyApproved, locale)}
            subtext={`${t("rejected")}: ${formatNumber(dailyRejected, locale)}`}
            delta={approvedTrend}
            deltaPeriodLabel={t("trendVsPrev7d")}
          />
          <KpiTile
            label={t("publishEvents")}
            value={formatNumber(Number(daily.publish_events ?? 0), locale)}
            subtext={`${t("channelDeliveries")}: ${formatNumber(Number(daily.channel_deliveries ?? 0), locale)}`}
            delta={publishedTrend}
            deltaPeriodLabel={t("trendVsPrev7d")}
          />
          <KpiTile
            label={t("approvalRate24h")}
            value={formatPercent(approval24h)}
            subtext={`${t("allTimeShort")}: ${formatPercent(approvalTotal)}`}
            delta={approvalRateDelta}
            deltaPeriodLabel={t("trendVsPrev7d")}
          />
          <KpiTile
            label={t("successRate24h")}
            value={formatPercent(success24h)}
            subtext={`${t("errors")}: ${formatPercent(errorRate24h)}`}
            delta={successRateDelta}
            deltaPeriodLabel={t("trendVsPrev7d")}
          />
          <KpiTile
            label={t("queuePressure")}
            value={formatNumber(queuePressure, locale)}
            subtext={`${t("batchQueue")}: ${formatNumber(currentBatchCount, locale)} · ${t("scheduledQueue")}: ${formatNumber(currentScheduledCount, locale)}`}
          />
          <KpiTile
            label={t("busiestHour")}
            value={busiestHourLabel}
            subtext={`${t("decisions")}: ${formatNumber(busiestCount, locale)}`}
          />
          <KpiTile
            label={t("onTimePublishRate")}
            value={formatPercent(scheduleHealth.on_time_publish_rate)}
            subtext={`${t("avgScheduleDelay")}: ${formatMinutes(scheduleHealth.avg_schedule_delay_minutes)}`}
          />
        </div>
      </section>

      <section
        aria-label={t("activityTrend")}
        className="grid gap-4 xl:grid-cols-3"
      >
        <Card className="xl:col-span-2">
          <CardHeader className="flex-row items-start justify-between gap-4">
            <div className="space-y-1">
              <CardTitle>{t("activityTrend")}</CardTitle>
              <CardDescription>
                {t("mediaReceived")} · {t("approved")} · {t("rejected")} ·{" "}
                {t("publications")}
              </CardDescription>
            </div>
            <Badge variant="muted">
              {t("posts14d")}: {formatNumber(published14d, locale)}
            </Badge>
          </CardHeader>
          <CardContent className="pt-3">
            {activitySeries.length > 0 && activityTrendOption ? (
              <EChart
                option={activityTrendOption}
                height={310}
                ariaLabel={t("activityTrend")}
              />
            ) : (
              <p className="py-12 text-center text-sm text-text-secondary">
                {t("noResultsFound")}
              </p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex-row items-start justify-between gap-4">
            <div className="space-y-1">
              <CardTitle>{t("hourlyRhythm")}</CardTitle>
              <CardDescription>
                {t("busiestHour")}: {busiestHourLabel}
              </CardDescription>
            </div>
            <Badge variant="primary">{busiestHourLabel}</Badge>
          </CardHeader>
          <CardContent className="pt-3">
            {hourlyActivity.length > 0 && hourlyRhythmOption ? (
              <EChart
                option={hourlyRhythmOption}
                height={310}
                ariaLabel={t("hourlyRhythm")}
              />
            ) : (
              <p className="py-12 text-center text-sm text-text-secondary">
                {t("noResultsFound")}
              </p>
            )}
          </CardContent>
        </Card>
      </section>

      <section
        aria-label={t("processingSpeed")}
        className="grid gap-4 lg:grid-cols-2"
      >
        <Card>
          <CardHeader>
            <CardTitle>{t("processingSpeed")}</CardTitle>
            <CardDescription>
              {t("photosProcessed")} / {t("videosProcessed")}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 pt-3">
            {hasHistogramData && processingHistogramOption ? (
              <EChart
                option={processingHistogramOption}
                height={220}
                ariaLabel={t("processingSpeed")}
              />
            ) : (
              <p className="py-8 text-center text-sm text-text-secondary">
                {t("noResultsFound")}
              </p>
            )}
            <div className="grid gap-2.5 border-t border-border pt-4 sm:grid-cols-2">
              <RecessedMetricCell
                label={t("avgPhotoProcessing")}
                value={formatSeconds(performance.avg_photo_processing_time ?? 0)}
              />
              <RecessedMetricCell
                label={t("avgVideoProcessing")}
                value={formatSeconds(performance.avg_video_processing_time ?? 0)}
              />
              <RecessedMetricCell
                label={t("avgUploadTime")}
                value={formatSeconds(performance.avg_upload_time ?? 0)}
              />
              <RecessedMetricCell
                label={t("avgDownloadTime")}
                value={formatSeconds(performance.avg_download_time ?? 0)}
              />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex-row items-start justify-between gap-4">
            <div className="space-y-1">
              <CardTitle>{t("scheduleHealth")}</CardTitle>
              <CardDescription>
                {t("trackedScheduledPublishes")}:{" "}
                {formatNumber(scheduleHealth.scheduled_publish_count, locale)}
              </CardDescription>
            </div>
            <Badge variant="success">
              {formatPercent(scheduleHealth.on_time_publish_rate)}
            </Badge>
          </CardHeader>
          <CardContent className="space-y-4 pt-3">
            {scheduleDelayDistribution.length > 0 && scheduleDelayOption ? (
              <EChart
                option={scheduleDelayOption}
                height={220}
                ariaLabel={t("scheduleHealth")}
              />
            ) : (
              <p className="py-8 text-center text-sm text-text-secondary">
                {t("noResultsFound")}
              </p>
            )}
            <div className="grid gap-2.5 border-t border-border pt-4 sm:grid-cols-2">
              <RecessedMetricCell
                label={t("avgScheduleLead")}
                value={formatHours(scheduleHealth.avg_schedule_lead_hours)}
              />
              <RecessedMetricCell
                label={t("avgScheduleDelay")}
                value={formatMinutes(scheduleHealth.avg_schedule_delay_minutes)}
              />
              <RecessedMetricCell
                label={t("onTimePublishRate")}
                value={formatPercent(scheduleHealth.on_time_publish_rate)}
              />
              <RecessedMetricCell
                label={t("trackedScheduledPublishes")}
                value={formatNumber(scheduleHealth.scheduled_publish_count, locale)}
              />
              <RecessedMetricCell
                label={t("scheduledToday")}
                value={formatNumber(Number(daily.scheduled_posts ?? 0), locale)}
              />
              <RecessedMetricCell
                label={t("rescheduledToday")}
                value={formatNumber(Number(daily.rescheduled_posts ?? 0), locale)}
              />
              <RecessedMetricCell
                label={t("unscheduledToday")}
                value={formatNumber(Number(daily.unscheduled_posts ?? 0), locale)}
              />
              <RecessedMetricCell
                label={t("scheduledQueue")}
                value={formatNumber(currentScheduledCount, locale)}
              />
            </div>
          </CardContent>
        </Card>
      </section>

      <section
        aria-label={t("sourceQuality")}
        className="grid gap-4 lg:grid-cols-12"
      >
        <Card className="lg:col-span-7">
          <CardHeader>
            <CardTitle>{t("sourceQuality")}</CardTitle>
            <CardDescription>{t("topSourcesByAcceptance")}</CardDescription>
          </CardHeader>
          <CardContent className="pt-3">
            {sourceAcceptanceOption ? (
              <EChart
                option={sourceAcceptanceOption}
                height={Math.max(260, Math.min(440, sourceAcceptance.length * 36 + 56))}
                ariaLabel={t("sourceQuality")}
              />
            ) : (
              <p className="py-10 text-center text-sm text-text-secondary">
                {t("noSourceData")}
              </p>
            )}
          </CardContent>
        </Card>

        <Card className="lg:col-span-5">
          <CardHeader>
            <CardTitle>{t("operationalKpis")}</CardTitle>
            <CardDescription>{t("dashboard")}</CardDescription>
          </CardHeader>
          <CardContent className="pt-2">
            <dl className="divide-y divide-border">
              <OperationalKpiRow
                label={t("approvalRate24h")}
                value={formatPercent(approval24h)}
              />
              <OperationalKpiRow
                label={t("approvalTotal")}
                value={formatPercent(approvalTotal)}
              />
              <OperationalKpiRow
                label={t("rejectionRate24h")}
                value={formatPercent(rejectionRate24h)}
              />
              <OperationalKpiRow
                label={t("errorRate24h")}
                value={formatPercent(errorRate24h)}
              />
              <OperationalKpiRow
                label={t("publishPerApproval")}
                value={formatPercent(publishPerApproval)}
              />
              <OperationalKpiRow
                label={t("deliveriesPerPost")}
                value={deliveriesPerPost.toFixed(2)}
              />
              <OperationalKpiRow
                label={t("channelDeliveries")}
                value={formatNumber(Number(daily.channel_deliveries ?? 0), locale)}
              />
              <OperationalKpiRow
                label={t("publishEvents")}
                value={formatNumber(Number(daily.publish_events ?? 0), locale)}
              />
              <OperationalKpiRow
                label={`${t("photosProcessed")} / ${t("videosProcessed")}`}
                value={`${formatNumber(Number(daily.photos_processed ?? 0), locale)} / ${formatNumber(Number(daily.videos_processed ?? 0), locale)}`}
              />
              <OperationalKpiRow
                label={t("errors")}
                value={`${formatNumber(dailyErrors, locale)} (${t("errorsTotal")}: ${formatNumber(totalErrors, locale)})`}
              />
              <OperationalKpiRow
                label={t("posts14d")}
                value={formatNumber(published14d, locale)}
              />
            </dl>
          </CardContent>
        </Card>
      </section>

      <section aria-label={t("telegramAnalytics")} className="space-y-4">
        <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2 className="text-lg font-semibold tracking-[-0.015em] text-text">
              {t("telegramAnalytics")}
            </h2>
            <p className="text-xs text-text-secondary tabular-nums">
              {telegramAnalytics
                ? `${t("telegramAnalyticsCached")} · ${formatDisplayDate(telegramAnalytics.fetched_at)}`
                : t("telegramAnalyticsCached")}
            </p>
          </div>
          {telegramAnalytics?.expires_at ? (
            <p className="text-xs text-text-secondary tabular-nums">
              {t("cacheExpiresAt")}: {formatDisplayDate(telegramAnalytics.expires_at)}
            </p>
          ) : null}
        </div>

        {!telegramAnalytics || telegramChannels.length === 0 ? (
          <Card>
            <CardContent className="py-10 text-center text-sm text-text-secondary">
              {t("telegramAnalyticsUnavailable")}
            </CardContent>
          </Card>
        ) : telegramChannels.length === 1 ? (
          <TelegramChannelPanel
            channel={telegramChannels[0]}
            resolvedTheme={resolvedTheme}
            locale={locale}
            reducedMotion={reducedMotion}
            language={language}
            t={t}
          />
        ) : (
          <Tabs
            value={activeChannelPeer}
            onValueChange={(value) => setSelectedChannelPeer(String(value))}
          >
            <TabsList className="max-w-full overflow-x-auto">
              {telegramChannels.map((channel) => (
                <TabsTrigger key={channel.peer} value={channel.peer}>
                  <span className="truncate max-w-[14rem]">{channel.title}</span>
                  {channel.error ? (
                    <span
                      className="h-2 w-2 rounded-full bg-danger"
                      aria-hidden="true"
                    />
                  ) : null}
                </TabsTrigger>
              ))}
            </TabsList>

            {telegramChannels.map((channel) => (
              <TabsContent key={channel.peer} value={channel.peer}>
                <TelegramChannelPanel
                  channel={channel}
                  resolvedTheme={resolvedTheme}
                  locale={locale}
                  reducedMotion={reducedMotion}
                  language={language}
                  t={t}
                />
              </TabsContent>
            ))}
          </Tabs>
        )}
      </section>
    </div>
  );
}

export default StatsPage;
