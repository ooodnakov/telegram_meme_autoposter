import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw, RotateCcw, Search, X } from "lucide-react";
import { toast } from "sonner";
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
import { Button, buttonClasses } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/PageState";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/Tabs";
import { api, type LeaderboardEntry, type LeaderboardPayload } from "@/lib/api";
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

function sumEntries(entries: readonly LeaderboardEntry[], key: LeaderboardMetric): number {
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
  return (
    <Badge
      variant={getRankVariant(rank)}
      className="min-w-8 justify-center px-2 font-mono text-xs"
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
        className="flex h-1.5 w-full min-w-24 overflow-hidden rounded-full bg-surface-2"
        role="img"
        aria-label={`${approvedLabel} ${formatPercent(approvedPct)}, ${rejectedLabel} ${formatPercent(rejectedPct)}`}
      >
        {approvedWidth > 0 ? (
          <div
            className="h-full bg-success"
            style={{ width: `${approvedWidth}%` }}
          />
        ) : null}
        {rejectedWidth > 0 ? (
          <div
            className="h-full bg-danger"
            style={{ width: `${rejectedWidth}%` }}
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

function SummaryStatTile({
  label,
  value,
  subtext,
}: {
  label: string;
  value: string;
  subtext?: string;
}) {
  return (
    <Card className="p-4">
      <p className="text-xs font-medium text-text-secondary">{label}</p>
      <p className="mt-2 text-2xl font-semibold tracking-[-0.02em] text-text tabular-nums">
        {value}
      </p>
      {subtext ? (
        <p className="mt-1.5 truncate text-xs text-text-secondary tabular-nums">
          {subtext}
        </p>
      ) : null}
    </Card>
  );
}

function SpotlightTile({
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
    <Card className="flex flex-col justify-between gap-3 p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs font-medium text-text-secondary">{label}</p>
          <p
            className="mt-1 truncate text-base font-semibold tracking-[-0.01em] text-text"
            title={source}
          >
            {source ?? "—"}
          </p>
        </div>
        <Badge variant={badgeVariant} className="shrink-0">
          {badgeText}
        </Badge>
      </div>
      <div className="flex items-baseline justify-between gap-3 border-t border-border pt-3">
        <span
          className={cn(
            "text-2xl font-semibold tracking-[-0.02em] text-text tabular-nums",
            valueClassName,
          )}
        >
          {value}
        </span>
        <span className="truncate text-xs text-text-secondary tabular-nums">
          {subtext}
        </span>
      </div>
    </Card>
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
      toast.success(t("resetDone"));
    },
    onError: (error: Error) => toast.error(error.message),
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
    return <LoadingState label={t("loading")} />;
  }

  if (query.isError || !query.data) {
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
    <div className="space-y-6">
      <PageHeader
        title={t("leaderboard")}
        description={t("leaderboardSubtitle")}
        count={totalSources}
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

      <section aria-label={t("trackedSources")}>
        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
          <SummaryStatTile
            label={t("trackedSources")}
            value={formatNumber(totalSources, locale)}
            subtext={formatItemCount(totalSubmissions, language)}
          />
          <SummaryStatTile
            label={t("submissions")}
            value={formatNumber(totalSubmissions, locale)}
            subtext={topSource ? `${t("source")}: ${topSource.source}` : "—"}
          />
          <SummaryStatTile
            label={t("overallApprovalRate")}
            value={formatPercent(overallApprovalRate)}
            subtext={`${t("approved")}: ${formatNumber(totalApproved, locale)}`}
          />
          <SummaryStatTile
            label={t("overallRejectionRate")}
            value={formatPercent(overallRejectionRate)}
            subtext={`${t("rejected")}: ${formatNumber(totalRejected, locale)}`}
          />
        </div>
      </section>

      {totalSources > 0 ? (
        <section
          aria-label={t("topSource")}
          className="grid gap-3 sm:gap-4 md:grid-cols-3"
        >
          <SpotlightTile
            label={t("topSource")}
            badgeText="#1"
            badgeVariant="primary"
            source={topSource?.source}
            value={topSource ? formatNumber(topSource.submissions, locale) : "—"}
            subtext={
              topSource
                ? `${t("acceptanceRate")}: ${formatPercent(topSource.approved_pct)}`
                : t("noLeaderboardData")
            }
          />
          <SpotlightTile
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
          <SpotlightTile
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
        </section>
      ) : null}

      <Tabs
        value={activeCategory}
        onValueChange={(value) => setActiveCategory(value as LeaderboardCategory)}
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <TabsList className="w-full justify-start overflow-x-auto sm:w-auto">
            {categories.map((category) => {
              const count = query.data[category.key]?.length ?? 0;
              return (
                <TabsTrigger key={category.key} value={category.key}>
                  <span>{category.label}</span>
                  <span className="text-xs text-text-secondary tabular-nums">
                    {formatNumber(count, locale)}
                  </span>
                </TabsTrigger>
              );
            })}
          </TabsList>

          <div className="relative w-full sm:w-72">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-text-secondary"
              aria-hidden="true"
            />
            <Input
              type="search"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder={t("search")}
              aria-label={t("search")}
              className="pl-9 pr-8"
            />
            {searchQuery.length > 0 ? (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                aria-label={t("clear")}
                className="tap-pressable absolute top-1/2 right-2 flex h-6 w-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded-[6px] text-text-secondary hover:bg-hover hover:text-text"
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
            <TabsContent key={category.key} value={category.key}>
              {rawRows.length === 0 ? (
                <EmptyState title={t("noLeaderboardData")} />
              ) : rankedRows.length === 0 ? (
                <EmptyState
                  title={t("noResultsFound")}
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
                  <Card className="hidden overflow-hidden md:block">
                    <div className="overflow-x-auto">
                      <table className="w-full border-collapse text-left text-sm">
                        <thead>
                          <tr className="border-b border-border bg-surface-2/70 text-xs font-medium text-text-secondary">
                            <th scope="col" className="w-20 px-4 py-3 font-medium">
                              {t("rank")}
                            </th>
                            <th scope="col" className="px-4 py-3 font-medium">
                              {t("source")}
                            </th>
                            <th
                              scope="col"
                              className="px-4 py-3 text-right font-medium"
                            >
                              {category.label}
                            </th>
                            <th
                              scope="col"
                              className="px-4 py-3 text-right font-medium"
                            >
                              {t("share")}
                            </th>
                            <th
                              scope="col"
                              className="px-4 py-3 text-right font-medium"
                            >
                              {t("approved")}
                            </th>
                            <th
                              scope="col"
                              className="px-4 py-3 text-right font-medium"
                            >
                              {t("rejected")}
                            </th>
                            <th scope="col" className="w-44 px-4 py-3 font-medium">
                              {t("acceptanceRate")}
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border">
                          {rankedRows.map(({ entry, rank }) => {
                            const metricValue = entry[category.metric];
                            const share = getMetricShare(metricValue, totalMetric);

                            return (
                              <tr
                                key={`${category.key}-${entry.source}`}
                                className="tap-hover-surface"
                              >
                                <td className="px-4 py-3">
                                  <RankPill rank={rank} />
                                </td>
                                <td className="px-4 py-3 font-medium text-text">
                                  <div
                                    className="max-w-[18rem] truncate"
                                    title={entry.source}
                                  >
                                    {entry.source}
                                  </div>
                                </td>
                                <td className="px-4 py-3 text-right font-semibold text-text tabular-nums">
                                  {formatNumber(metricValue, locale)}
                                </td>
                                <td className="px-4 py-3 text-right text-text-secondary tabular-nums">
                                  {formatPercent(share)}
                                </td>
                                <td className="px-4 py-3 text-right text-success-ink tabular-nums">
                                  {formatNumber(entry.approved, locale)}
                                </td>
                                <td className="px-4 py-3 text-right text-danger-ink tabular-nums">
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
                  </Card>

                  <Card className="divide-y divide-border overflow-hidden md:hidden">
                    {rankedRows.map(({ entry, rank }) => {
                      const metricValue = entry[category.metric];
                      const share = getMetricShare(metricValue, totalMetric);

                      return (
                        <div
                          key={`${category.key}-mobile-${entry.source}`}
                          className="space-y-3 p-4"
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="flex min-w-0 items-center gap-2.5">
                              <RankPill rank={rank} />
                              <p
                                className="truncate text-sm font-semibold text-text"
                                title={entry.source}
                              >
                                {entry.source}
                              </p>
                            </div>
                            <div className="shrink-0 text-right">
                              <p className="text-lg font-semibold leading-tight text-text tabular-nums">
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
                              {t("approved")}: {formatNumber(entry.approved, locale)}
                            </Badge>
                            <Badge variant="danger">
                              {t("rejected")}: {formatNumber(entry.rejected, locale)}
                            </Badge>
                          </div>
                        </div>
                      );
                    })}
                  </Card>
                </>
              )}
            </TabsContent>
          );
        })}
      </Tabs>
    </div>
  );
}

export default LeaderboardPage;
