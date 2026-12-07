import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Hash, Radio, RefreshCw, RotateCcw, Search, X } from "lucide-react";
import {
  clampPercent,
  formatNumber,
  formatPercent,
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
import { Button } from "@/components/ui/Button";
import { buttonClasses } from "@/components/ui/button-styles";
import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/PageState";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/Tabs";
import {
  TelegramAvatar,
  type TelegramPeerColor,
} from "@/components/ui/TelegramAvatar";
import { api, type LeaderboardEntry, type LeaderboardPayload } from "@/lib/api";
import { tgToast } from "@/lib/telegram-toast";
import { formatItemCount } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { useSession } from "@/providers/SessionProvider";

type LeaderboardCategory = keyof LeaderboardPayload;
type LeaderboardMetric = "submissions" | "approved" | "rejected";

interface RankedEntry {
  entry: LeaderboardEntry;
  rank: number;
}

interface CategoryDescriptor {
  key: LeaderboardCategory;
  metric: LeaderboardMetric;
  label: string;
}

const SOURCE_PEER_COLORS: readonly TelegramPeerColor[] = [
  "blue",
  "green",
  "orange",
  "violet",
  "teal",
  "rose",
  "sky",
  "indigo",
  "amber",
];

function getDeterministicPeerColor(seed: string): TelegramPeerColor {
  let hash = 0;
  for (let index = 0; index < seed.length; index += 1) {
    hash = (hash * 31 + seed.charCodeAt(index)) >>> 0;
  }
  return SOURCE_PEER_COLORS[hash % SOURCE_PEER_COLORS.length];
}

function getSourceInitials(source: string): string | null {
  const cleaned = source.replace(/^@+/, "").trim();
  if (!cleaned || /^-?\d+$/.test(cleaned)) {
    return null;
  }
  const parts = cleaned.split(/[\s_.-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return cleaned.slice(0, 2).toUpperCase();
}

function SourceAvatar({ source }: { source: string }) {
  const isNumericId = /^-?\d+$/.test(source.trim());
  const initials = getSourceInitials(source);
  const color = getDeterministicPeerColor(source);

  if (isNumericId) {
    return <TelegramAvatar icon={Hash} color={color} size="md" className="h-10 w-10" />;
  }
  if (initials) {
    return (
      <TelegramAvatar color={color} size="md" className="h-10 w-10">
        {initials}
      </TelegramAvatar>
    );
  }
  return <TelegramAvatar icon={Radio} color={color} size="md" className="h-10 w-10" />;
}

function sumEntries(
  entries: readonly LeaderboardEntry[],
  key: LeaderboardMetric,
): number {
  return entries.reduce((total, entry) => total + Number(entry[key] ?? 0), 0);
}

function getMetricShare(value: number, total: number): number {
  if (total <= 0) {
    return 0;
  }
  return (value / total) * 100;
}

function dedupeEntries(payload: LeaderboardPayload): LeaderboardEntry[] {
  const bySource = new Map<string, LeaderboardEntry>();
  const lists: LeaderboardEntry[][] = [
    payload.submissions ?? [],
    payload.approved ?? [],
    payload.rejected ?? [],
  ];
  for (const list of lists) {
    for (const entry of list) {
      if (!bySource.has(entry.source)) {
        bySource.set(entry.source, entry);
      }
    }
  }
  return Array.from(bySource.values());
}

function getRankVariant(rank: number): BadgeVariant {
  if (rank === 1) {
    return "primary";
  }
  if (rank === 2) {
    return "success";
  }
  if (rank === 3) {
    return "warning";
  }
  return "muted";
}

function RankPill({ rank }: { rank: number }) {
  const variant = getRankVariant(rank);
  return (
    <Badge
      variant={variant}
      className={cn(
        "min-w-8 justify-center px-2 font-mono text-xs",
        variant === "primary" && "text-tg-link",
      )}
    >
      #{rank}
    </Badge>
  );
}

function RatioBar({
  approvedPct,
  rejectedPct,
  approvedLabel,
  rejectedLabel,
}: {
  approvedPct: number;
  rejectedPct: number;
  approvedLabel: string;
  rejectedLabel: string;
}) {
  const approvedWidth = clampPercent(approvedPct);
  const rejectedWidth = clampPercent(Math.min(rejectedPct, 100 - approvedWidth));

  return (
    <div className="space-y-1.5">
      <div
        className="relative h-1.5 w-full min-w-24 overflow-hidden rounded-full bg-surface-2/80 dark:bg-white/10"
        role="img"
        aria-label={`${approvedLabel} ${formatPercent(approvedPct)}, ${rejectedLabel} ${formatPercent(rejectedPct)}`}
      >
        {approvedWidth > 0 ? (
          <div
            className="absolute inset-y-0 left-0 w-full origin-left bg-success transition-transform duration-200 motion-reduce:transition-none"
            style={{ transform: `scaleX(${approvedWidth / 100})` }}
          />
        ) : null}
        {rejectedWidth > 0 ? (
          <div
            className="absolute inset-y-0 right-0 w-full origin-right bg-danger transition-transform duration-200 motion-reduce:transition-none"
            style={{ transform: `scaleX(${rejectedWidth / 100})` }}
          />
        ) : null}
      </div>
      <div className="flex items-center justify-between gap-2 text-xs tabular-nums">
        <span className="font-medium text-success-ink">
          {formatPercent(approvedPct)}
        </span>
        <span className="text-danger-ink">{formatPercent(rejectedPct)}</span>
      </div>
    </div>
  );
}

function SummaryStatCell({
  label,
  value,
  subtext,
}: {
  label: string;
  value: string;
  subtext?: string;
}) {
  return (
    <div className="border-t border-l border-border/60 p-4 sm:px-5">
      <p className="text-[12.5px] font-medium text-text-secondary">{label}</p>
      <p className="mt-2 text-2xl font-semibold tracking-[-0.02em] text-text tabular-nums">
        {value}
      </p>
      {subtext ? (
        <p className="mt-1.5 truncate text-[12px] text-text-secondary tabular-nums">
          {subtext}
        </p>
      ) : null}
    </div>
  );
}

function SpotlightCell({
  label,
  badgeText,
  badgeVariant,
  source,
  value,
  subtext,
  valueClassName,
}: {
  label: string;
  badgeText: string;
  badgeVariant: BadgeVariant;
  source?: string;
  value: string;
  subtext: string;
  valueClassName?: string;
}) {
  return (
    <div className="flex flex-col justify-between gap-3 border-t border-l border-border/60 p-4 sm:px-5">
      <div className="flex items-start justify-between gap-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          {source ? <SourceAvatar source={source} /> : null}
          <div className="min-w-0">
            <p className="text-[12px] font-medium text-text-secondary">
              {label}
            </p>
            <p
              className="mt-0.5 truncate text-[15px] font-semibold tracking-[-0.01em] text-text"
              title={source}
            >
              {source ?? "—"}
            </p>
          </div>
        </div>
        <Badge
          variant={badgeVariant}
          className={cn(
            "shrink-0",
            badgeVariant === "primary" && "text-tg-link",
          )}
        >
          {badgeText}
        </Badge>
      </div>

      <div className="flex items-baseline justify-between gap-3 border-t border-border/60 pt-3">
        <span
          className={cn(
            "text-2xl font-semibold tracking-[-0.02em] text-text tabular-nums",
            valueClassName,
          )}
        >
          {value}
        </span>
        <span className="truncate text-[12px] text-text-secondary tabular-nums">
          {subtext}
        </span>
      </div>
    </div>
  );
}

export function LeaderboardPage() {
  const queryClient = useQueryClient();
  const { language, t } = useSession();
  const [activeCategory, setActiveCategory] =
    useState<LeaderboardCategory>("submissions");
  const [searchQuery, setSearchQuery] = useState("");

  const locale = language === "ru" ? "ru-RU" : "en-US";

  const query = useQuery({
    queryKey: ["leaderboard"],
    queryFn: api.getLeaderboard,
  });

  const resetMutation = useMutation({
    mutationFn: api.resetLeaderboard,
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["leaderboard"] }),
        queryClient.invalidateQueries({ queryKey: ["stats"] }),
        queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
        queryClient.invalidateQueries({ queryKey: ["events"] }),
      ]);
      tgToast.success(t("resetDone"));
    },
    onError: (error: Error) => tgToast.error(error.message),
  });

  const normalizedSearch = searchQuery.trim().toLowerCase();

  const categories = useMemo<CategoryDescriptor[]>(
    () => [
      { key: "submissions", metric: "submissions", label: t("submissions") },
      { key: "approved", metric: "approved", label: t("approved") },
      { key: "rejected", metric: "rejected", label: t("rejected") },
    ],
    [t],
  );

  if (query.isLoading) {
    return (
      <div className="mx-auto w-full max-w-[1360px] py-5">
        <LoadingState
          label={t("loading")}
          className="weba-glass-island rounded-[24px] border-transparent"
        />
      </div>
    );
  }

  if (query.isError || !query.data) {
    return (
      <div className="mx-auto w-full max-w-[1360px] py-5">
        <ErrorState
          message={t("errorPrefix", {
            message: query.error?.message ?? t("unknown"),
          })}
          retryLabel={t("retry")}
          onRetry={() => void query.refetch()}
          className="weba-glass-island rounded-[24px] border-transparent"
        />
      </div>
    );
  }

  const allEntries = dedupeEntries(query.data);
  const totalSources = allEntries.length;
  const totalSubmissions = sumEntries(allEntries, "submissions");
  const totalApproved = sumEntries(allEntries, "approved");
  const totalRejected = sumEntries(allEntries, "rejected");
  const overallApprovalRate = getMetricShare(totalApproved, totalSubmissions);
  const overallRejectionRate = getMetricShare(totalRejected, totalSubmissions);

  const topSource = [...allEntries].sort(
    (left, right) =>
      right.submissions - left.submissions || right.approved - left.approved,
  )[0];
  const bestApprovalSource = [...allEntries]
    .filter((entry) => entry.submissions > 0)
    .sort(
      (left, right) =>
        right.approved_pct - left.approved_pct || right.approved - left.approved,
    )[0];
  const highestRejectionSource = [...allEntries]
    .filter((entry) => entry.submissions > 0)
    .sort(
      (left, right) =>
        right.rejected_pct - left.rejected_pct || right.rejected - left.rejected,
    )[0];

  return (
    <div>
      <PageHeader
        title={t("leaderboard")}
        description={t("leaderboardSubtitle")}
        count={totalSources}
        className="max-w-[1360px]"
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
                {resetMutation.isPending ? t("resetting") : t("resetLeaderboard")}
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>{t("leaderboardResetTitle")}</AlertDialogTitle>
                  <AlertDialogDescription>
                    {t("leaderboardResetDescription")}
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
                    {t("resetLeaderboard")}
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </>
        }
      />

      <div className="mx-auto w-full max-w-[1360px] space-y-5 py-5">
        {/* Telegram Statistics Overview Glass Island */}
        <section
          aria-label={t("trackedSources")}
          className="weba-glass-island overflow-hidden rounded-[24px]"
        >
          <div className="border-b border-border/60 px-4 py-3 sm:px-5">
            <h2 className="text-[13.5px] font-semibold text-tg-link">
              {t("trackedSources")}
            </h2>
          </div>

          <div className="overflow-hidden">
            <div className="-mt-px -ml-px grid grid-cols-2 lg:grid-cols-4">
              <SummaryStatCell
                label={t("trackedSources")}
                value={formatNumber(totalSources, locale)}
                subtext={formatItemCount(totalSubmissions, language)}
              />
              <SummaryStatCell
                label={t("submissions")}
                value={formatNumber(totalSubmissions, locale)}
                subtext={topSource ? `${t("source")}: ${topSource.source}` : "—"}
              />
              <SummaryStatCell
                label={t("overallApprovalRate")}
                value={formatPercent(overallApprovalRate)}
                subtext={`${t("approved")}: ${formatNumber(totalApproved, locale)}`}
              />
              <SummaryStatCell
                label={t("overallRejectionRate")}
                value={formatPercent(overallRejectionRate)}
                subtext={`${t("rejected")}: ${formatNumber(totalRejected, locale)}`}
              />
            </div>
          </div>
        </section>

        {/* Top Source Spotlights Glass Island */}
        {totalSources > 0 ? (
          <section
            aria-label={t("topSource")}
            className="weba-glass-island overflow-hidden rounded-[24px]"
          >
            <div className="overflow-hidden">
              <div className="-mt-px -ml-px grid md:grid-cols-3">
                <SpotlightCell
                  label={t("topSource")}
                  badgeText="#1"
                  badgeVariant="primary"
                  source={topSource?.source}
                  value={
                    topSource ? formatNumber(topSource.submissions, locale) : "—"
                  }
                  subtext={
                    topSource
                      ? `${t("acceptanceRate")}: ${formatPercent(topSource.approved_pct)}`
                      : t("noLeaderboardData")
                  }
                />
                <SpotlightCell
                  label={t("bestApprovalSource")}
                  badgeText={t("approved")}
                  badgeVariant="success"
                  source={bestApprovalSource?.source}
                  value={
                    bestApprovalSource
                      ? formatPercent(bestApprovalSource.approved_pct)
                      : "—"
                  }
                  valueClassName="text-success-ink"
                  subtext={
                    bestApprovalSource
                      ? `${formatNumber(bestApprovalSource.approved, locale)} / ${formatNumber(bestApprovalSource.submissions, locale)}`
                      : t("noLeaderboardData")
                  }
                />
                <SpotlightCell
                  label={t("highestRejectionRate")}
                  badgeText={t("rejected")}
                  badgeVariant="danger"
                  source={highestRejectionSource?.source}
                  value={
                    highestRejectionSource
                      ? formatPercent(highestRejectionSource.rejected_pct)
                      : "—"
                  }
                  valueClassName="text-danger-ink"
                  subtext={
                    highestRejectionSource
                      ? `${formatNumber(highestRejectionSource.rejected, locale)} / ${formatNumber(highestRejectionSource.submissions, locale)}`
                      : t("noLeaderboardData")
                  }
                />
              </div>
            </div>
          </section>
        ) : null}

        {/* Telegram Channel Members / Top Sources Ranked Glass Island */}
        <section className="weba-glass-island overflow-hidden rounded-[24px]">
          <Tabs
            value={activeCategory}
            onValueChange={(value) =>
              setActiveCategory(value as LeaderboardCategory)
            }
          >
            <div className="flex flex-col gap-3 border-b border-border/60 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-5">
              <TabsList className="w-full justify-start overflow-x-auto rounded-full border border-border/60 bg-surface-2/60 dark:bg-white/[0.06] sm:w-auto">
                {categories.map((category) => {
                  const count = query.data[category.key]?.length ?? 0;
                  return (
                    <TabsTrigger key={category.key} value={category.key} className="rounded-full">
                      <span>{category.label}</span>
                      <span className="text-xs text-text-secondary tabular-nums">
                        {formatNumber(count, locale)}
                      </span>
                    </TabsTrigger>
                  );
                })}
              </TabsList>

              <div className="relative flex w-full items-center rounded-full border border-border/60 bg-surface-2/60 px-3 transition-colors duration-150 focus-within:border-accent focus-within:bg-surface/85 dark:bg-white/[0.06] dark:focus-within:bg-white/[0.1] sm:w-72">
                <Search
                  className="h-4 w-4 shrink-0 text-text-secondary"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  placeholder={t("search")}
                  aria-label={t("search")}
                  className="h-9 min-w-0 flex-1 bg-transparent px-2.5 text-[13.5px] text-text placeholder:text-text-secondary focus:outline-none"
                />
                {searchQuery.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => setSearchQuery("")}
                    aria-label={t("clear")}
                    className="tap-pressable inline-flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-full text-text-secondary hover:bg-hover/70 hover:text-text"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                ) : null}
              </div>
            </div>

            {categories.map((category) => {
              const rawRows = query.data[category.key] ?? [];
              const totalMetric = sumEntries(rawRows, category.metric);
              const rankedRows: RankedEntry[] = rawRows
                .map((entry, index) => ({ entry, rank: index + 1 }))
                .filter(({ entry }) =>
                  normalizedSearch
                    ? entry.source.toLowerCase().includes(normalizedSearch)
                    : true,
                );

              return (
                <TabsContent
                  key={category.key}
                  value={category.key}
                  className="mt-0"
                >
                  {rawRows.length === 0 ? (
                    <EmptyState
                      title={t("noLeaderboardData")}
                      className="rounded-none border-0 bg-transparent"
                    />
                  ) : rankedRows.length === 0 ? (
                    <EmptyState
                      title={t("noResultsFound")}
                      className="rounded-none border-0 bg-transparent"
                      action={
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setSearchQuery("")}
                        >
                          {t("clearFilters")}
                        </Button>
                      }
                    />
                  ) : (
                    <>
                      <div className="hidden overflow-x-auto md:block">
                        <table className="w-full border-collapse text-left text-sm">
                          <thead>
                            <tr className="border-b border-border/60 bg-surface-2/40 text-[12px] font-medium text-text-secondary dark:bg-white/[0.04]">
                              <th scope="col" className="w-20 px-4 py-2.5 font-medium">
                                {t("rank")}
                              </th>
                              <th scope="col" className="px-4 py-2.5 font-medium">
                                {t("source")}
                              </th>
                              <th
                                scope="col"
                                className="px-4 py-2.5 text-right font-medium"
                              >
                                {category.label}
                              </th>
                              <th
                                scope="col"
                                className="px-4 py-2.5 text-right font-medium"
                              >
                                {t("share")}
                              </th>
                              <th
                                scope="col"
                                className="px-4 py-2.5 text-right font-medium"
                              >
                                {t("approved")}
                              </th>
                              <th
                                scope="col"
                                className="px-4 py-2.5 text-right font-medium"
                              >
                                {t("rejected")}
                              </th>
                              <th scope="col" className="w-48 px-4 py-2.5 font-medium">
                                {t("acceptanceRate")}
                              </th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-border/60">
                            {rankedRows.map(({ entry, rank }) => {
                              const metricValue = entry[category.metric];
                              const share = getMetricShare(
                                metricValue,
                                totalMetric,
                              );

                              return (
                                <tr
                                  key={`${category.key}-${entry.source}`}
                                  className="transition-colors duration-150 hover:bg-hover/65 dark:hover:bg-white/[0.06]"
                                >
                                  <td className="px-4 py-3">
                                    <RankPill rank={rank} />
                                  </td>
                                  <td className="px-4 py-3">
                                    <div className="flex min-w-0 items-center gap-3">
                                      <SourceAvatar source={entry.source} />
                                      <div className="min-w-0">
                                        <div
                                          className="max-w-[16rem] truncate text-[14px] font-semibold text-text"
                                          title={entry.source}
                                        >
                                          {entry.source}
                                        </div>
                                        <div className="text-[12px] text-text-secondary tabular-nums">
                                          {formatItemCount(
                                            entry.submissions,
                                            language,
                                          )}
                                        </div>
                                      </div>
                                    </div>
                                  </td>
                                  <td className="px-4 py-3 text-right font-semibold text-text tabular-nums">
                                    {formatNumber(metricValue, locale)}
                                  </td>
                                  <td className="px-4 py-3 text-right text-text-secondary tabular-nums">
                                    {formatPercent(share)}
                                  </td>
                                  <td className="px-4 py-3 text-right font-medium text-success-ink tabular-nums">
                                    {formatNumber(entry.approved, locale)}
                                  </td>
                                  <td className="px-4 py-3 text-right font-medium text-danger-ink tabular-nums">
                                    {formatNumber(entry.rejected, locale)}
                                  </td>
                                  <td className="px-4 py-3">
                                    <RatioBar
                                      approvedPct={entry.approved_pct}
                                      rejectedPct={entry.rejected_pct}
                                      approvedLabel={t("approved")}
                                      rejectedLabel={t("rejected")}
                                    />
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>

                      <div className="divide-y divide-border/60 px-2 py-1.5 md:hidden">
                        {rankedRows.map(({ entry, rank }) => {
                          const metricValue = entry[category.metric];
                          const share = getMetricShare(metricValue, totalMetric);

                          return (
                            <div
                              key={`${category.key}-mobile-${entry.source}`}
                              className="py-1 first:pt-0 last:pb-0"
                            >
                              <div className="space-y-3 rounded-[16px] p-3 transition-colors duration-150 hover:bg-hover/65 dark:hover:bg-white/[0.06]">
                                <div className="flex items-center justify-between gap-3">
                                  <div className="flex min-w-0 items-center gap-2.5">
                                    <SourceAvatar source={entry.source} />
                                    <div className="min-w-0">
                                      <div className="flex items-center gap-2">
                                        <RankPill rank={rank} />
                                        <p
                                          className="truncate text-[14px] font-semibold text-text"
                                          title={entry.source}
                                        >
                                          {entry.source}
                                        </p>
                                      </div>
                                      <p className="mt-0.5 text-[12px] text-text-secondary tabular-nums">
                                        {formatItemCount(entry.submissions, language)}
                                      </p>
                                    </div>
                                  </div>
                                  <div className="shrink-0 text-right">
                                    <p className="text-lg leading-tight font-semibold text-text tabular-nums">
                                      {formatNumber(metricValue, locale)}
                                    </p>
                                    <p className="text-xs text-text-secondary tabular-nums">
                                      {t("share")} {formatPercent(share)}
                                    </p>
                                  </div>
                                </div>

                                <RatioBar
                                  approvedPct={entry.approved_pct}
                                  rejectedPct={entry.rejected_pct}
                                  approvedLabel={t("approved")}
                                  rejectedLabel={t("rejected")}
                                />

                                <div className="flex flex-wrap items-center gap-2 text-xs tabular-nums">
                                  <Badge variant="success">
                                    {t("approved")}:{" "}
                                    {formatNumber(entry.approved, locale)}
                                  </Badge>
                                  <Badge variant="danger">
                                    {t("rejected")}:{" "}
                                    {formatNumber(entry.rejected, locale)}
                                  </Badge>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </>
                  )}
                </TabsContent>
              );
            })}
          </Tabs>
        </section>
      </div>
    </div>
  );
}

export default LeaderboardPage;
