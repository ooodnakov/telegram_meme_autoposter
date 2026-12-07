import type { BarSeriesOption, LineSeriesOption } from "echarts/charts";
import {
  getChartPalette,
  type ChartPalette,
  type EChartOption,
} from "@/components/charts/chartPalette";
import type { StatsPayload } from "@/lib/api";
import type { ResolvedTheme } from "@/lib/theme";

export type ActivityPoint = StatsPayload["activity_series"][number];
export type HourlyActivityPoint = StatsPayload["hourly_activity"][number];
export type HistogramBucket = { label: string; count: number };
export type TelegramChannelAnalytics = NonNullable<
  StatsPayload["telegram_channel_analytics"]
>;
export type TelegramChannelItem = TelegramChannelAnalytics["channels"][number];
export type TelegramChannelGraph = TelegramChannelItem["graphs"][number];

export interface SourceAcceptanceItem {
  source: string;
  acceptance_rate: number;
  submissions: number;
  approved: number;
  rejected: number;
}

export interface ActivityTrendLabels {
  received: string;
  approved: string;
  rejected: string;
  published: string;
  errors: string;
}

export interface HourlyRhythmLabels {
  approved: string;
  rejected: string;
  published: string;
}

export interface SourceAcceptanceLabels {
  acceptanceRate: string;
  approved: string;
  rejected: string;
  submissions: string;
}

export interface ChartBuildOptions {
  locale?: string;
  reducedMotion?: boolean;
}

interface TooltipParamItem {
  axisValue?: string | number;
  name?: string;
  seriesName?: string;
  value?: unknown;
  color?: string;
  dataIndex?: number;
}

const CHART_FONT_FAMILY =
  'Roboto, -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif';

export function clampPercent(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.min(100, Math.max(0, value));
}

export function sumMetric<T extends Record<string, number | string>>(
  items: readonly T[],
  key: keyof T,
): number {
  return items.reduce((total, item) => total + Number(item[key] ?? 0), 0);
}

export function percentDelta(current: number, previous: number): number {
  if (!Number.isFinite(current) || !Number.isFinite(previous)) {
    return 0;
  }
  if (previous <= 0) {
    return current <= 0 ? 0 : 100;
  }
  return ((current - previous) / previous) * 100;
}

/**
 * Matches backend zero-received semantics (FE-17):
 * - received <= 0 and errors <= 0 -> 100%
 * - received <= 0 and errors > 0 -> 0%
 * - otherwise clamped to [0, 100]
 */
export function computeSuccessWindowRate(received: number, errors: number): number {
  if (received <= 0) {
    return errors > 0 ? 0 : 100;
  }
  return clampPercent(((received - errors) / received) * 100);
}

export function computeApprovalWindowRate(approved: number, processed: number): number {
  if (processed <= 0) {
    return 0;
  }
  return clampPercent((approved / processed) * 100);
}

/**
 * UTC-safe short date formatter (FE-11).
 * Prevents local-timezone "-1 day" shifts for YYYY-MM-DD and ISO dates,
 * validates calendar rollovers (e.g. 2026-02-30), and preserves non-date labels.
 */
export function formatShortDateUtc(value: string, locale?: string): string {
  const trimmed = value.trim();
  if (!trimmed) {
    return value;
  }

  const dateOnlyMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (dateOnlyMatch) {
    const year = Number(dateOnlyMatch[1]);
    const month = Number(dateOnlyMatch[2]);
    const day = Number(dateOnlyMatch[3]);
    const parsed = new Date(Date.UTC(year, month - 1, day));
    if (
      Number.isNaN(parsed.getTime()) ||
      parsed.getUTCFullYear() !== year ||
      parsed.getUTCMonth() !== month - 1 ||
      parsed.getUTCDate() !== day
    ) {
      return value;
    }
    return new Intl.DateTimeFormat(locale, {
      month: "short",
      day: "numeric",
      timeZone: "UTC",
    }).format(parsed);
  }

  if (/^\d{4}-\d{2}-\d{2}[T\s]/.test(trimmed)) {
    const normalized = trimmed.replace(
      /^(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})/,
      "$1T$2",
    );
    const parsed = new Date(normalized);
    if (Number.isNaN(parsed.getTime())) {
      return value;
    }
    return new Intl.DateTimeFormat(locale, {
      month: "short",
      day: "numeric",
      timeZone: "UTC",
    }).format(parsed);
  }

  return value;
}

/**
 * Formats integer hours 0..23 (numeric or string) as "00:00".."23:00" (FE-6).
 */
export function formatHourLabel(value: number | string): string {
  const numeric =
    typeof value === "number"
      ? value
      : typeof value === "string" && /^\d{1,2}$/.test(value.trim())
        ? Number(value.trim())
        : Number.NaN;
  if (!Number.isInteger(numeric) || numeric < 0 || numeric > 23) {
    return String(value);
  }
  return `${String(numeric).padStart(2, "0")}:00`;
}

export function formatNumber(value: number, locale?: string): string {
  if (!Number.isFinite(value)) {
    return "0";
  }
  return new Intl.NumberFormat(locale).format(value);
}

export function formatPercent(value: number, digits = 1): string {
  if (!Number.isFinite(value)) {
    return `${(0).toFixed(digits)}%`;
  }
  return `${value.toFixed(digits)}%`;
}

export function formatSeconds(value: number): string {
  if (!Number.isFinite(value)) {
    return "0.00s";
  }
  return `${value.toFixed(2)}s`;
}

export function formatHours(value: number): string {
  if (!Number.isFinite(value)) {
    return "0.0h";
  }
  return `${value.toFixed(1)}h`;
}

export function formatMinutes(value: number): string {
  if (!Number.isFinite(value)) {
    return "0.0m";
  }
  return `${value.toFixed(1)}m`;
}

export function formatMetricValue(value: number, locale?: string): string {
  if (!Number.isFinite(value)) {
    return "0";
  }
  if (Number.isInteger(value)) {
    return formatNumber(value, locale);
  }
  return value >= 100 ? formatNumber(Math.round(value), locale) : value.toFixed(1);
}

export function truncateLabel(value: string, maxLength = 18): string {
  if (value.length <= maxLength) {
    return value;
  }
  return `${value.slice(0, Math.max(1, maxLength - 1))}…`;
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function normalizeTelegramColor(
  color?: string | null,
  theme?: ResolvedTheme,
): string | null {
  if (!color) {
    return null;
  }
  const compact = color.replace(/\s+/g, "");
  const hexMatch = compact.match(/#(?:[0-9a-fA-F]{3,8})/);
  const candidate = hexMatch ? hexMatch[0] : compact;
  const normalized = candidate.toLowerCase();

  if (
    !normalized ||
    normalized === "#000" ||
    normalized === "#000000" ||
    normalized === "black" ||
    normalized === "rgb(0,0,0)" ||
    normalized === "rgba(0,0,0,1)" ||
    normalized === "transparent"
  ) {
    return null;
  }

  if (
    theme === "light" &&
    (normalized === "#fff" ||
      normalized === "#ffffff" ||
      normalized === "white" ||
      normalized === "rgb(255,255,255)")
  ) {
    return null;
  }

  return candidate;
}

export function resolveTelegramSeriesColor(
  graphKey: string,
  color: string | null | undefined,
  index: number,
  theme: ResolvedTheme,
): string {
  const normalized = normalizeTelegramColor(color, theme);
  if (normalized) {
    return normalized;
  }

  const palette = getChartPalette(theme);
  const graphOffsets: Record<string, number> = {
    followers: 0,
    interactions: 3,
    top_hours: 1,
    views_by_source: 2,
    members: 1,
    messages: 4,
    weekdays: 2,
  };
  const offset = graphOffsets[graphKey] ?? 0;
  return palette.series[(index + offset) % palette.series.length];
}

function getAnimationOption(reducedMotion?: boolean) {
  return {
    animation: !reducedMotion,
    animationDuration: reducedMotion ? 0 : 280,
    animationEasing: "cubicOut" as const,
  };
}

function createTooltipBase(palette: ChartPalette) {
  return {
    trigger: "axis" as const,
    confine: true,
    backgroundColor: palette.tooltipBg,
    borderColor: palette.tooltipBorder,
    borderWidth: 1,
    padding: [10, 12],
    textStyle: {
      color: palette.text,
      fontSize: 12,
      fontFamily: CHART_FONT_FAMILY,
    },
    extraCssText:
      "border-radius: 12px; box-shadow: 0 8px 24px -6px rgba(0, 0, 0, 0.24);",
  };
}

function createLegendBase(palette: ChartPalette) {
  return {
    bottom: 0,
    left: 0,
    itemWidth: 10,
    itemHeight: 10,
    itemGap: 14,
    icon: "roundRect",
    textStyle: {
      color: palette.textSecondary,
      fontSize: 12,
      fontFamily: CHART_FONT_FAMILY,
    },
  };
}

function renderTooltipContent(
  header: string,
  rows: ReadonlyArray<{ color: string; label: string; value: string }>,
  palette: ChartPalette,
): string {
  const safeHeader = escapeHtml(header);
  const body = rows
    .map(
      (row) =>
        `<div style="display:flex;align-items:center;justify-content:space-between;gap:16px;margin-top:4px;">` +
        `<span style="display:inline-flex;align-items:center;gap:6px;color:${palette.textSecondary};">` +
        `<span style="display:inline-block;width:8px;height:8px;border-radius:2px;background:${escapeHtml(row.color)};flex-shrink:0;"></span>` +
        `${escapeHtml(row.label)}` +
        `</span>` +
        `<span style="font-weight:600;color:${palette.text};font-variant-numeric:tabular-nums;">${escapeHtml(row.value)}</span>` +
        `</div>`,
    )
    .join("");

  return (
    `<div style="min-width:148px;">` +
    `<div style="font-weight:600;color:${palette.text};margin-bottom:6px;font-variant-numeric:tabular-nums;">${safeHeader}</div>` +
    `${body}` +
    `</div>`
  );
}

function normalizeTooltipParams(params: unknown): TooltipParamItem[] {
  if (Array.isArray(params)) {
    return params as TooltipParamItem[];
  }
  if (params && typeof params === "object") {
    return [params as TooltipParamItem];
  }
  return [];
}

function extractNumericValue(raw: unknown): number | null {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return raw;
  }
  if (typeof raw === "string" && raw.trim() !== "") {
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function formatTelegramAxisLabel(
  graphKey: string,
  value: string | number,
  locale?: string,
): string {
  if (graphKey === "top_hours") {
    return formatHourLabel(value);
  }
  return formatShortDateUtc(String(value), locale);
}

export function buildActivityTrendOption(
  activitySeries: readonly ActivityPoint[],
  labels: ActivityTrendLabels,
  theme: ResolvedTheme,
  options?: ChartBuildOptions,
): EChartOption {
  const palette = getChartPalette(theme);
  const locale = options?.locale;

  const receivedSeries: BarSeriesOption = {
    name: labels.received,
    type: "bar",
    data: activitySeries.map((item) => item.received),
    barMaxWidth: 22,
    itemStyle: {
      color: palette.accent,
      opacity: theme === "dark" ? 0.78 : 0.72,
      borderRadius: [4, 4, 0, 0],
    },
  };

  const approvedSeries: LineSeriesOption = {
    name: labels.approved,
    type: "line",
    smooth: 0.25,
    showSymbol: false,
    symbolSize: 6,
    data: activitySeries.map((item) => item.approved),
    itemStyle: { color: palette.success },
    lineStyle: { width: 2.25, color: palette.success },
  };

  const publishedSeries: LineSeriesOption = {
    name: labels.published,
    type: "line",
    smooth: 0.25,
    showSymbol: false,
    symbolSize: 6,
    data: activitySeries.map((item) => item.published),
    itemStyle: { color: palette.scheduled },
    lineStyle: { width: 2.25, color: palette.scheduled },
  };

  const rejectedSeries: LineSeriesOption = {
    name: labels.rejected,
    type: "line",
    smooth: 0.25,
    showSymbol: false,
    symbolSize: 5,
    data: activitySeries.map((item) => item.rejected),
    itemStyle: { color: palette.warning },
    lineStyle: { width: 1.75, color: palette.warning },
  };

  const errorsSeries: LineSeriesOption = {
    name: labels.errors,
    type: "line",
    smooth: 0.25,
    showSymbol: false,
    symbolSize: 5,
    data: activitySeries.map((item) => item.errors),
    itemStyle: { color: palette.danger },
    lineStyle: { width: 1.75, type: "dashed", color: palette.danger },
  };

  return {
    ...getAnimationOption(options?.reducedMotion),
    grid: { top: 14, right: 12, bottom: 44, left: 12, containLabel: true },
    tooltip: {
      ...createTooltipBase(palette),
      axisPointer: {
        type: "shadow",
        shadowStyle: {
          color:
            theme === "dark"
              ? "rgba(135, 116, 225, 0.08)"
              : "rgba(51, 144, 236, 0.06)",
        },
      },
      formatter: (rawParams: unknown) => {
        const items = normalizeTooltipParams(rawParams);
        if (items.length === 0) {
          return "";
        }
        const rawDate = String(items[0].axisValue ?? items[0].name ?? "");
        const header = formatShortDateUtc(rawDate, locale);
        return renderTooltipContent(
          header,
          items.map((item) => {
            const numeric = extractNumericValue(item.value);
            return {
              color: item.color ?? palette.accent,
              label: item.seriesName ?? "",
              value: numeric === null ? "—" : formatNumber(numeric, locale),
            };
          }),
          palette,
        );
      },
    },
    legend: createLegendBase(palette),
    xAxis: {
      type: "category",
      data: activitySeries.map((item) => item.date),
      axisLine: { lineStyle: { color: palette.axisLine } },
      axisTick: { show: false },
      axisLabel: {
        color: palette.textSecondary,
        fontSize: 11,
        margin: 10,
        formatter: (value: string) => formatShortDateUtc(value, locale),
      },
    },
    yAxis: {
      type: "value",
      minInterval: 1,
      axisLine: { show: false },
      axisTick: { show: false },
      splitLine: { lineStyle: { color: palette.splitLine } },
      axisLabel: {
        color: palette.textSecondary,
        fontSize: 11,
      },
    },
    series: [
      receivedSeries,
      approvedSeries,
      rejectedSeries,
      publishedSeries,
      errorsSeries,
    ],
  };
}

export function buildHourlyRhythmOption(
  hourlyActivity: readonly HourlyActivityPoint[],
  labels: HourlyRhythmLabels,
  theme: ResolvedTheme,
  options?: ChartBuildOptions,
): EChartOption {
  const palette = getChartPalette(theme);
  const locale = options?.locale;

  const approvedSeries: BarSeriesOption = {
    name: labels.approved,
    type: "bar",
    stack: "decisions",
    barMaxWidth: 14,
    data: hourlyActivity.map((item) => item.approved),
    itemStyle: {
      color: palette.success,
      borderRadius: [0, 0, 0, 0],
    },
  };

  const rejectedSeries: BarSeriesOption = {
    name: labels.rejected,
    type: "bar",
    stack: "decisions",
    barMaxWidth: 14,
    data: hourlyActivity.map((item) => item.rejected),
    itemStyle: {
      color: palette.danger,
      borderRadius: [3, 3, 0, 0],
    },
  };

  const publishedSeries: LineSeriesOption = {
    name: labels.published,
    type: "line",
    smooth: 0.25,
    showSymbol: true,
    symbol: "circle",
    symbolSize: 4,
    z: 5,
    data: hourlyActivity.map((item) => item.published),
    itemStyle: { color: palette.accent },
    lineStyle: { width: 2.5, color: palette.accent },
  };

  return {
    ...getAnimationOption(options?.reducedMotion),
    grid: { top: 14, right: 12, bottom: 44, left: 12, containLabel: true },
    tooltip: {
      ...createTooltipBase(palette),
      axisPointer: {
        type: "shadow",
        shadowStyle: {
          color:
            theme === "dark"
              ? "rgba(135, 116, 225, 0.08)"
              : "rgba(51, 144, 236, 0.06)",
        },
      },
      formatter: (rawParams: unknown) => {
        const items = normalizeTooltipParams(rawParams);
        if (items.length === 0) {
          return "";
        }
        const rawHour = items[0].axisValue ?? items[0].name ?? "";
        const header = formatHourLabel(rawHour);
        return renderTooltipContent(
          header,
          items.map((item) => {
            const numeric = extractNumericValue(item.value);
            return {
              color: item.color ?? palette.accent,
              label: item.seriesName ?? "",
              value: numeric === null ? "—" : formatNumber(numeric, locale),
            };
          }),
          palette,
        );
      },
    },
    legend: createLegendBase(palette),
    xAxis: {
      type: "category",
      data: hourlyActivity.map((item) => item.hour),
      axisLine: { lineStyle: { color: palette.axisLine } },
      axisTick: { show: false },
      axisLabel: {
        color: palette.textSecondary,
        fontSize: 11,
        margin: 10,
        interval: 3,
        formatter: (value: string | number) => formatHourLabel(value),
      },
    },
    yAxis: {
      type: "value",
      minInterval: 1,
      axisLine: { show: false },
      axisTick: { show: false },
      splitLine: { lineStyle: { color: palette.splitLine } },
      axisLabel: {
        color: palette.textSecondary,
        fontSize: 11,
      },
    },
    series: [approvedSeries, rejectedSeries, publishedSeries],
  };
}

export function buildProcessingHistogramOption(
  histogram: StatsPayload["processing_histogram"],
  theme: ResolvedTheme,
  options?: ChartBuildOptions & { kindLabels?: Record<string, string> },
): EChartOption {
  const palette = getChartPalette(theme);
  const locale = options?.locale;
  const entries = Object.entries(histogram);

  const labelOrder: string[] = [];
  const seen = new Set<string>();
  for (const [, buckets] of entries) {
    for (const bucket of buckets) {
      if (!seen.has(bucket.label)) {
        seen.add(bucket.label);
        labelOrder.push(bucket.label);
      }
    }
  }

  const series: BarSeriesOption[] = entries.map(([kind, buckets], index) => {
    const countsByLabel = new Map(buckets.map((bucket) => [bucket.label, bucket.count]));
    const color =
      kind === "photo"
        ? palette.accent
        : kind === "video"
          ? palette.scheduled
          : palette.series[index % palette.series.length];
    const displayLabel =
      options?.kindLabels?.[kind] ??
      `${kind.charAt(0).toUpperCase()}${kind.slice(1)}`;

    return {
      name: displayLabel,
      type: "bar",
      barMaxWidth: 26,
      data: labelOrder.map((label) => countsByLabel.get(label) ?? 0),
      itemStyle: {
        color,
        borderRadius: [4, 4, 0, 0],
      },
    };
  });

  return {
    ...getAnimationOption(options?.reducedMotion),
    grid: { top: 12, right: 12, bottom: 42, left: 12, containLabel: true },
    tooltip: {
      ...createTooltipBase(palette),
      axisPointer: { type: "shadow" },
      formatter: (rawParams: unknown) => {
        const items = normalizeTooltipParams(rawParams);
        if (items.length === 0) {
          return "";
        }
        const header = String(items[0].axisValue ?? items[0].name ?? "");
        return renderTooltipContent(
          header,
          items.map((item) => {
            const numeric = extractNumericValue(item.value);
            return {
              color: item.color ?? palette.accent,
              label: item.seriesName ?? "",
              value: numeric === null ? "—" : formatNumber(numeric, locale),
            };
          }),
          palette,
        );
      },
    },
    legend: createLegendBase(palette),
    xAxis: {
      type: "category",
      data: labelOrder,
      axisLine: { lineStyle: { color: palette.axisLine } },
      axisTick: { show: false },
      axisLabel: {
        color: palette.textSecondary,
        fontSize: 11,
        margin: 8,
      },
    },
    yAxis: {
      type: "value",
      minInterval: 1,
      axisLine: { show: false },
      axisTick: { show: false },
      splitLine: { lineStyle: { color: palette.splitLine } },
      axisLabel: { color: palette.textSecondary, fontSize: 11 },
    },
    series,
  };
}

export function buildScheduleDelayOption(
  buckets: readonly HistogramBucket[],
  seriesLabel: string,
  theme: ResolvedTheme,
  options?: ChartBuildOptions,
): EChartOption {
  const palette = getChartPalette(theme);
  const locale = options?.locale;

  const series: BarSeriesOption = {
    name: seriesLabel,
    type: "bar",
    barMaxWidth: 32,
    data: buckets.map((bucket) => bucket.count),
    itemStyle: {
      color: palette.warning,
      borderRadius: [4, 4, 0, 0],
    },
  };

  return {
    ...getAnimationOption(options?.reducedMotion),
    grid: { top: 12, right: 12, bottom: 28, left: 12, containLabel: true },
    tooltip: {
      ...createTooltipBase(palette),
      axisPointer: { type: "shadow" },
      formatter: (rawParams: unknown) => {
        const items = normalizeTooltipParams(rawParams);
        if (items.length === 0) {
          return "";
        }
        const header = String(items[0].axisValue ?? items[0].name ?? "");
        return renderTooltipContent(
          header,
          items.map((item) => {
            const numeric = extractNumericValue(item.value);
            return {
              color: item.color ?? palette.warning,
              label: item.seriesName ?? seriesLabel,
              value: numeric === null ? "—" : formatNumber(numeric, locale),
            };
          }),
          palette,
        );
      },
    },
    xAxis: {
      type: "category",
      data: buckets.map((bucket) => bucket.label),
      axisLine: { lineStyle: { color: palette.axisLine } },
      axisTick: { show: false },
      axisLabel: {
        color: palette.textSecondary,
        fontSize: 11,
        margin: 8,
      },
    },
    yAxis: {
      type: "value",
      minInterval: 1,
      axisLine: { show: false },
      axisTick: { show: false },
      splitLine: { lineStyle: { color: palette.splitLine } },
      axisLabel: { color: palette.textSecondary, fontSize: 11 },
    },
    series: [series],
  };
}

export function buildSourceAcceptanceOption(
  items: readonly SourceAcceptanceItem[],
  labels: SourceAcceptanceLabels,
  theme: ResolvedTheme,
  options?: ChartBuildOptions,
): EChartOption {
  const palette = getChartPalette(theme);
  const locale = options?.locale;

  const series: BarSeriesOption = {
    name: labels.acceptanceRate,
    type: "bar",
    barMaxWidth: 16,
    data: items.map((item) => clampPercent(item.acceptance_rate)),
    itemStyle: {
      color: palette.success,
      borderRadius: [0, 4, 4, 0],
    },
  };

  return {
    ...getAnimationOption(options?.reducedMotion),
    grid: { top: 8, right: 20, bottom: 24, left: 12, containLabel: true },
    tooltip: {
      ...createTooltipBase(palette),
      axisPointer: { type: "shadow" },
      formatter: (rawParams: unknown) => {
        const list = normalizeTooltipParams(rawParams);
        if (list.length === 0) {
          return "";
        }
        const index = list[0].dataIndex ?? -1;
        const entry = items[index];
        if (!entry) {
          return "";
        }
        return renderTooltipContent(
          entry.source,
          [
            {
              color: palette.success,
              label: labels.acceptanceRate,
              value: formatPercent(entry.acceptance_rate),
            },
            {
              color: palette.accent,
              label: labels.submissions,
              value: formatNumber(entry.submissions, locale),
            },
            {
              color: palette.success,
              label: labels.approved,
              value: formatNumber(entry.approved, locale),
            },
            {
              color: palette.danger,
              label: labels.rejected,
              value: formatNumber(entry.rejected, locale),
            },
          ],
          palette,
        );
      },
    },
    xAxis: {
      type: "value",
      min: 0,
      max: 100,
      axisLine: { show: false },
      axisTick: { show: false },
      splitLine: { lineStyle: { color: palette.splitLine } },
      axisLabel: {
        color: palette.textSecondary,
        fontSize: 11,
        formatter: "{value}%",
      },
    },
    yAxis: {
      type: "category",
      inverse: true,
      data: items.map((item) => item.source),
      axisLine: { lineStyle: { color: palette.axisLine } },
      axisTick: { show: false },
      axisLabel: {
        color: palette.text,
        fontSize: 12,
        formatter: (value: string) => truncateLabel(value, 20),
      },
    },
    series: [series],
  };
}

export function buildTelegramGraphOption(
  graph: TelegramChannelGraph,
  theme: ResolvedTheme,
  options?: ChartBuildOptions,
): EChartOption {
  const palette = getChartPalette(theme);
  const locale = options?.locale;
  const points = graph.points ?? [];
  const rawSeries = graph.series ?? [];
  const categories = points.map((point) => point.label ?? "");
  const hasFractional = rawSeries.some((item) =>
    points.some((point) => {
      const value = point[item.key];
      return typeof value === "number" && Number.isFinite(value) && !Number.isInteger(value);
    }),
  );

  const series: Array<BarSeriesOption | LineSeriesOption> = rawSeries.map(
    (item, index) => {
      const color = resolveTelegramSeriesColor(
        graph.key,
        item.color,
        index,
        theme,
      );
      const values = points.map((point) => {
        const raw = point[item.key];
        return typeof raw === "number" && Number.isFinite(raw) ? raw : null;
      });

      if (item.type === "bar") {
        const isTopStackedBar =
          Boolean(graph.stacked) && index === rawSeries.length - 1;
        const barSeries: BarSeriesOption = {
          name: item.label,
          type: "bar",
          stack: graph.stacked ? graph.key : undefined,
          barMaxWidth: 24,
          data: values,
          itemStyle: {
            color,
            borderRadius:
              !graph.stacked || isTopStackedBar ? [4, 4, 0, 0] : [0, 0, 0, 0],
          },
        };
        return barSeries;
      }

      const lineSeries: LineSeriesOption = {
        name: item.label,
        type: "line",
        smooth: 0.2,
        showSymbol: points.length <= 14,
        symbolSize: 5,
        stack: graph.stacked ? graph.key : undefined,
        data: values,
        itemStyle: { color },
        lineStyle: { width: 2.25, color },
        ...(graph.stacked || item.type === "area"
          ? {
              areaStyle: {
                color,
                opacity: theme === "dark" ? 0.18 : 0.12,
              },
            }
          : {}),
      };
      return lineSeries;
    },
  );

  return {
    ...getAnimationOption(options?.reducedMotion),
    grid: { top: 12, right: 12, bottom: 44, left: 12, containLabel: true },
    tooltip: {
      ...createTooltipBase(palette),
      axisPointer: {
        type: rawSeries.some((item) => item.type === "bar") ? "shadow" : "line",
      },
      formatter: (rawParams: unknown) => {
        const items = normalizeTooltipParams(rawParams);
        if (items.length === 0) {
          return "";
        }
        const rawLabel = items[0].axisValue ?? items[0].name ?? "";
        const header = formatTelegramAxisLabel(graph.key, rawLabel, locale);
        return renderTooltipContent(
          header,
          items.map((item) => {
            const numeric = extractNumericValue(item.value);
            const formatted =
              numeric === null
                ? "—"
                : graph.percentage
                  ? formatPercent(numeric)
                  : formatMetricValue(numeric, locale);
            return {
              color: item.color ?? palette.accent,
              label: item.seriesName ?? "",
              value: formatted,
            };
          }),
          palette,
        );
      },
    },
    legend: createLegendBase(palette),
    xAxis: {
      type: "category",
      data: categories,
      axisLine: { lineStyle: { color: palette.axisLine } },
      axisTick: { show: false },
      axisLabel: {
        color: palette.textSecondary,
        fontSize: 11,
        margin: 8,
        interval:
          graph.key === "top_hours" && categories.length > 12 ? 3 : "auto",
        formatter: (value: string | number) =>
          formatTelegramAxisLabel(graph.key, value, locale),
      },
    },
    yAxis: {
      type: "value",
      minInterval: graph.percentage || hasFractional ? undefined : 1,
      axisLine: { show: false },
      axisTick: { show: false },
      splitLine: { lineStyle: { color: palette.splitLine } },
      axisLabel: {
        color: palette.textSecondary,
        fontSize: 11,
        formatter: graph.percentage ? "{value}%" : undefined,
      },
    },
    series,
  };
}
