import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getChartPalette } from "@/components/charts/chartPalette";
import {
  buildActivityTrendOption,
  buildHourlyRhythmOption,
  buildProcessingHistogramOption,
  buildScheduleDelayOption,
  buildSourceAcceptanceOption,
  buildTelegramGraphOption,
  computeApprovalWindowRate,
  computeSuccessWindowRate,
  formatHourLabel,
  formatShortDateUtc,
  normalizeTelegramColor,
  resolveTelegramSeriesColor,
  type TelegramChannelGraph,
} from "@/components/charts/statsCharts";
import type { LeaderboardPayload, StatsPayload } from "@/lib/api";
import { createAppQueryClient } from "@/lib/query-client";
import LeaderboardPage from "@/pages/LeaderboardPage";
import StatsPage from "@/pages/StatsPage";
import { SessionProvider } from "@/providers/SessionProvider";
import { ThemeProvider } from "@/providers/ThemeProvider";

const apiMock = vi.hoisted(() => ({
  getSession: vi.fn(),
  getStats: vi.fn(),
  resetStats: vi.fn(),
  getLeaderboard: vi.fn(),
  resetLeaderboard: vi.fn(),
}));

const tgToastMock = vi.hoisted(() => ({
  action: vi.fn(),
  success: vi.fn(),
  info: vi.fn(),
  error: vi.fn(),
}));

const renderedChartOptions = vi.hoisted(
  () => new Map<string, Record<string, unknown>>(),
);

vi.mock("sonner", () => ({
  Toaster: () => null,
}));

vi.mock("@/lib/telegram-toast", () => ({
  tgToast: tgToastMock,
}));

vi.mock("@/components/charts/EChart", async () => {
  const actual = await vi.importActual<typeof import("@/components/charts/EChart")>(
    "@/components/charts/EChart",
  );
  return {
    ...actual,
    EChart: ({
      option,
      ariaLabel,
      className,
    }: {
      option: Record<string, unknown>;
      height?: number | string;
      className?: string;
      ariaLabel?: string;
    }) => {
      if (ariaLabel) {
        renderedChartOptions.set(ariaLabel, option);
      }
      return (
        <div
          role="img"
          aria-label={ariaLabel}
          data-testid="echart"
          className={className}
        />
      );
    },
  };
});

vi.mock("@/lib/api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api")>("@/lib/api");
  return {
    ...actual,
    api: {
      ...actual.api,
      getSession: apiMock.getSession,
      getStats: apiMock.getStats,
      resetStats: apiMock.resetStats,
      getLeaderboard: apiMock.getLeaderboard,
      resetLeaderboard: apiMock.resetLeaderboard,
    },
  };
});

function createStatsFixture(overrides?: Partial<StatsPayload>): StatsPayload {
  const activitySeries = [
    ...Array.from({ length: 7 }, (_, index) => ({
      date: `2026-03-${String(18 + index).padStart(2, "0")}`,
      received: 10,
      processed: 10,
      approved: 8,
      rejected: 2,
      published: 6,
      deliveries: 6,
      scheduled: 4,
      rescheduled: 1,
      unscheduled: 0,
      errors: 0,
    })),
    ...Array.from({ length: 7 }, (_, index) => ({
      date: `2026-03-${String(25 + index).padStart(2, "0")}`,
      received: 0,
      processed: 0,
      approved: 0,
      rejected: 0,
      published: 0,
      deliveries: 0,
      scheduled: 0,
      rescheduled: 0,
      unscheduled: 0,
      errors: index === 0 ? 3 : 0,
    })),
  ];

  const hourlyActivity = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    approved: hour === 0 ? 5 : hour % 4,
    rejected: hour === 0 ? 1 : 0,
    published: hour === 0 ? 4 : hour % 3,
    decisions: hour === 0 ? 6 : hour % 4,
  }));

  return {
    daily: {
      media_received: 42,
      photos_processed: 30,
      videos_processed: 12,
      photos_approved: 24,
      videos_approved: 8,
      photos_rejected: 6,
      videos_rejected: 4,
      publish_events: 19,
      channel_deliveries: 38,
      scheduled_posts: 11,
      rescheduled_posts: 2,
      unscheduled_posts: 1,
    },
    total: {
      media_received: 520,
    },
    performance: {
      avg_photo_processing_time: 0.85,
      avg_video_processing_time: 3.4,
      avg_upload_time: 1.12,
      avg_download_time: 0.64,
    },
    approval_24h: 76.2,
    approval_total: 81.5,
    success_24h: 95.2,
    busiest_hour: 0,
    busiest_count: 14,
    daily_errors: 2,
    total_errors: 17,
    source_acceptance: [
      {
        source: "@dank_memes",
        acceptance_rate: 88.5,
        submissions: 40,
        approved: 35,
        rejected: 5,
      },
      {
        source: "@cat_clips",
        acceptance_rate: 62.0,
        submissions: 25,
        approved: 15,
        rejected: 10,
      },
    ],
    processing_histogram: {
      photo: [
        { label: "<1s", count: 18 },
        { label: "1-3s", count: 12 },
      ],
      video: [
        { label: "<1s", count: 2 },
        { label: "1-3s", count: 10 },
      ],
    },
    daily_post_counts: [
      { date: "2026-03-30", count: 12 },
      { date: "2026-03-31", count: 15 },
    ],
    activity_series: activitySeries,
    hourly_activity: hourlyActivity,
    schedule_health: {
      avg_schedule_lead_hours: 4.5,
      avg_schedule_delay_minutes: 1.2,
      scheduled_publish_count: 27,
      on_time_publish_rate: 96.3,
    },
    schedule_delay_distribution: [
      { label: "On time", count: 25 },
      { label: "1-5m", count: 2 },
    ],
    current_batch_count: 6,
    current_scheduled_count: 9,
    decision_total_24h: 42,
    rejection_rate_24h: 23.8,
    error_rate_24h: 4.8,
    publish_per_approval_24h: 59.4,
    deliveries_per_post_24h: 2.0,
    telegram_channel_analytics: {
      fetched_at: "2026-04-01T10:00:00Z",
      expires_at: "2026-04-02T10:00:00Z",
      channels: [
        {
          peer: "@main_meme_channel",
          id: 1001,
          title: "Main Meme Channel",
          username: "main_meme_channel",
          kind: "broadcast",
          period: {
            start: "2026-03-25T00:00:00Z",
            end: "2026-04-01T00:00:00Z",
          },
          summary_metrics: [
            {
              key: "followers",
              current: 12450,
              previous: 12100,
              delta: 350,
              delta_pct: 2.9,
            },
            {
              key: "viewsPerPost",
              current: 4320,
              previous: 4100,
              delta: 220,
              delta_pct: 5.4,
            },
          ],
          ratio_metrics: [
            {
              key: "enabledNotifications",
              part: 6225,
              total: 12450,
              percentage: 50.0,
            },
          ],
          graphs: [
            {
              key: "followers",
              title_key: "followersGraph",
              series: [
                { key: "joined", label: "Joined", color: "#31B545", type: "line" },
                { key: "left", label: "Left", color: "#000000", type: "line" },
              ],
              points: [
                { label: "2026-03-31", joined: 120, left: 18 },
                { label: "2026-04-01", joined: 145, left: 22 },
              ],
            },
            {
              key: "top_hours",
              title_key: "topHoursGraph",
              error: "Partial sample returned by Telegram",
              series: [{ key: "views", label: "Views", color: null, type: "bar" }],
              points: [
                { label: 0, views: 320 },
                { label: 12, views: 980 },
              ],
            },
          ],
          recent_posts: [
            {
              message_id: 9042,
              views: 8420,
              forwards: 315,
              reactions: 612,
              link: "https://t.me/main_meme_channel/9042",
            },
            {
              message_id: 9041,
              views: 6110,
              forwards: 198,
              reactions: 405,
              link: null,
            },
          ],
        },
        {
          peer: "@backup_channel",
          id: 1002,
          title: "Backup Channel",
          username: "backup_channel",
          kind: "broadcast",
          error: "Channel statistics are unavailable for channels with fewer than 50 subscribers",
          summary_metrics: [],
          ratio_metrics: [],
          graphs: [],
          recent_posts: [],
        },
      ],
    },
    ...overrides,
  };
}

function createLeaderboardFixture(): LeaderboardPayload {
  const alpha = {
    source: "@alpha_memes",
    submissions: 120,
    approved: 96,
    rejected: 24,
    approved_pct: 80.0,
    rejected_pct: 20.0,
  };
  const beta = {
    source: "@beta_cats",
    submissions: 60,
    approved: 57,
    rejected: 3,
    approved_pct: 95.0,
    rejected_pct: 5.0,
  };
  const gamma = {
    source: "@gamma_spam",
    submissions: 40,
    approved: 8,
    rejected: 32,
    approved_pct: 20.0,
    rejected_pct: 80.0,
  };

  return {
    submissions: [alpha, beta, gamma],
    approved: [alpha, beta, gamma],
    rejected: [gamma, alpha, beta],
  };
}

function renderWithProviders(ui: React.ReactElement) {
  const queryClient = createAppQueryClient();
  const result = render(
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <SessionProvider>{ui}</SessionProvider>
      </QueryClientProvider>
    </ThemeProvider>,
  );
  return { ...result, queryClient };
}

describe("statsCharts unit tests", () => {
  it("formats YYYY-MM-DD and ISO dates in UTC without local -1 day shifts and guards invalid dates (FE-11)", () => {
    expect(formatShortDateUtc("2026-04-01", "en-US")).toBe("Apr 1");
    expect(formatShortDateUtc("2026-01-01", "en-US")).toBe("Jan 1");
    expect(formatShortDateUtc("2026-04-01T00:00:00Z", "en-US")).toBe("Apr 1");
    expect(formatShortDateUtc("2026-02-30", "en-US")).toBe("2026-02-30");
    expect(formatShortDateUtc("not-a-date", "en-US")).toBe("not-a-date");
    expect(formatShortDateUtc("Mon", "en-US")).toBe("Mon");
  });

  it("enforces zero-received success rate semantics without negative values (FE-17)", () => {
    expect(computeSuccessWindowRate(0, 0)).toBe(100);
    expect(computeSuccessWindowRate(0, 3)).toBe(0);
    expect(computeSuccessWindowRate(-5, 0)).toBe(100);
    expect(computeSuccessWindowRate(-5, 2)).toBe(0);
    expect(computeSuccessWindowRate(10, 15)).toBe(0);
    expect(computeSuccessWindowRate(10, 2)).toBe(80);
    expect(computeSuccessWindowRate(10, 0)).toBe(100);

    expect(computeApprovalWindowRate(5, 0)).toBe(0);
    expect(computeApprovalWindowRate(8, 10)).toBe(80);
    expect(computeApprovalWindowRate(15, 10)).toBe(100);
  });

  it("formats hour labels including 0 and string '0' as 00:00 (FE-6)", () => {
    expect(formatHourLabel(0)).toBe("00:00");
    expect(formatHourLabel("0")).toBe("00:00");
    expect(formatHourLabel(9)).toBe("09:00");
    expect(formatHourLabel(23)).toBe("23:00");
    expect(formatHourLabel("23")).toBe("23:00");
    expect(formatHourLabel("00:00")).toBe("00:00");
    expect(formatHourLabel(25)).toBe("25");
  });

  it("builds Hourly Rhythm with Publications line series and 00:00 header for hour 0 (FE-6)", () => {
    const hourly = Array.from({ length: 24 }, (_, hour) => ({
      hour,
      approved: hour + 1,
      rejected: hour % 2,
      published: hour === 0 ? 7 : hour,
      decisions: hour + 1,
    }));

    const option = buildHourlyRhythmOption(
      hourly,
      { approved: "Approvals", rejected: "Rejected", published: "Publications" },
      "light",
      { locale: "en-US" },
    );

    expect((option.grid as { containLabel?: boolean }).containLabel).toBe(true);
    const series = option.series as Array<{
      name?: string;
      type?: string;
      data?: number[];
    }>;
    expect(series).toHaveLength(3);
    expect(series[0]).toMatchObject({ name: "Approvals", type: "bar" });
    expect(series[1]).toMatchObject({ name: "Rejected", type: "bar" });
    expect(series[2]).toMatchObject({ name: "Publications", type: "line" });
    expect(series[2].data?.[0]).toBe(7);

    const xAxis = option.xAxis as {
      data?: number[];
      axisLabel?: { formatter?: (value: string | number) => string };
    };
    expect(xAxis.data?.[0]).toBe(0);
    expect(xAxis.axisLabel?.formatter?.(0)).toBe("00:00");
    expect(xAxis.axisLabel?.formatter?.("0")).toBe("00:00");
    expect(xAxis.axisLabel?.formatter?.(23)).toBe("23:00");

    const tooltip = option.tooltip as {
      formatter?: (params: unknown) => string;
    };
    const numericZeroHtml = tooltip.formatter?.([
      { axisValue: 0, seriesName: "Publications", value: 7, color: "#3390EC" },
    ]);
    const stringZeroHtml = tooltip.formatter?.([
      { axisValue: "0", seriesName: "Approvals", value: 1, color: "#31B545" },
    ]);

    expect(numericZeroHtml).toContain("00:00");
    expect(numericZeroHtml).toContain("Publications");
    expect(stringZeroHtml).toContain("00:00");
  });

  it("adapts Activity Trend palette cleanly between Day and Night themes and respects reduced motion", () => {
    const sample = [
      {
        date: "2026-04-01",
        received: 20,
        processed: 18,
        approved: 14,
        rejected: 4,
        published: 10,
        deliveries: 10,
        scheduled: 6,
        rescheduled: 0,
        unscheduled: 0,
        errors: 1,
      },
    ];
    const labels = {
      received: "Media received",
      approved: "Approved",
      rejected: "Rejected",
      published: "Publications",
      errors: "Errors",
    };

    const dayOption = buildActivityTrendOption(sample, labels, "light", {
      locale: "en-US",
      reducedMotion: false,
    });
    const nightOption = buildActivityTrendOption(sample, labels, "dark", {
      locale: "en-US",
      reducedMotion: true,
    });

    const dayPalette = getChartPalette("light");
    const nightPalette = getChartPalette("dark");

    expect((dayOption.tooltip as { backgroundColor?: string }).backgroundColor).toBe(
      dayPalette.tooltipBg,
    );
    expect((nightOption.tooltip as { backgroundColor?: string }).backgroundColor).toBe(
      nightPalette.tooltipBg,
    );
    expect(
      (dayOption.series as Array<{ itemStyle?: { color?: string } }>)[0].itemStyle?.color,
    ).toBe(dayPalette.accent);
    expect(
      (nightOption.series as Array<{ itemStyle?: { color?: string } }>)[0].itemStyle?.color,
    ).toBe(nightPalette.accent);

    expect((dayOption.grid as { containLabel?: boolean }).containLabel).toBe(true);
    expect(dayOption.animation).toBe(true);
    expect(nightOption.animation).toBe(false);
    expect(nightOption.animationDuration).toBe(0);

    const tooltip = dayOption.tooltip as { formatter?: (params: unknown) => string };
    const html = tooltip.formatter?.([
      { axisValue: "2026-04-01", seriesName: "Media <received>", value: 20, color: "#3390EC" },
    ]);
    expect(html).toContain("Apr 1");
    expect(html).toContain("Media &lt;received&gt;");
  });

  it("builds dynamic Telegram graph options for stacked percentage, colors, top_hours, and UTC dates", () => {
    expect(normalizeTelegramColor("#000000", "dark")).toBeNull();
    expect(normalizeTelegramColor("black", "light")).toBeNull();
    expect(normalizeTelegramColor("#ffffff", "light")).toBeNull();
    expect(normalizeTelegramColor("#38bdf8", "dark")).toBe("#38bdf8");
    expect(resolveTelegramSeriesColor("followers", "#000000", 0, "dark")).toBe(
      getChartPalette("dark").series[0],
    );

    const stackedPctGraph: TelegramChannelGraph = {
      key: "views_by_source",
      title_key: "viewsBySourceGraph",
      stacked: true,
      percentage: true,
      series: [
        { key: "followers", label: "Followers", color: "#38bdf8", type: "bar" },
        { key: "forwards", label: "Forwards", color: "#000000", type: "bar" },
      ],
      points: [
        { label: "2026-04-01", followers: 70, forwards: 30 },
        { label: "2026-04-02", followers: 65, forwards: 35 },
      ],
    };

    const pctOption = buildTelegramGraphOption(stackedPctGraph, "dark", {
      locale: "en-US",
    });
    expect((pctOption.grid as { containLabel?: boolean }).containLabel).toBe(true);
    const pctSeries = pctOption.series as Array<{
      type?: string;
      stack?: string;
      itemStyle?: { color?: string };
    }>;
    expect(pctSeries[0]).toMatchObject({
      type: "bar",
      stack: "views_by_source",
      itemStyle: { color: "#38bdf8" },
    });
    expect(pctSeries[1].stack).toBe("views_by_source");
    expect(pctSeries[1].itemStyle?.color).not.toBe("#000000");

    const pctYAxis = pctOption.yAxis as { axisLabel?: { formatter?: string } };
    expect(pctYAxis.axisLabel?.formatter).toBe("{value}%");

    const pctXAxis = pctOption.xAxis as {
      axisLabel?: { formatter?: (value: string | number) => string };
    };
    expect(pctXAxis.axisLabel?.formatter?.("2026-04-01")).toBe("Apr 1");

    const pctTooltip = pctOption.tooltip as {
      formatter?: (params: unknown) => string;
    };
    const pctHtml = pctTooltip.formatter?.([
      { axisValue: "2026-04-01", seriesName: "Followers", value: 70, color: "#38bdf8" },
    ]);
    expect(pctHtml).toContain("Apr 1");
    expect(pctHtml).toContain("70.0%");

    const topHoursGraph: TelegramChannelGraph = {
      key: "top_hours",
      title_key: "topHoursGraph",
      series: [{ key: "views", label: "Views", color: null, type: "line" }],
      points: [
        { label: 0, views: 150 },
        { label: 14, views: 620 },
      ],
    };
    const hoursOption = buildTelegramGraphOption(topHoursGraph, "light", {
      locale: "en-US",
    });
    const hoursXAxis = hoursOption.xAxis as {
      axisLabel?: { formatter?: (value: string | number) => string };
    };
    expect(hoursXAxis.axisLabel?.formatter?.(0)).toBe("00:00");
    expect(hoursXAxis.axisLabel?.formatter?.("0")).toBe("00:00");
    expect(hoursXAxis.axisLabel?.formatter?.(14)).toBe("14:00");
  });

  it("builds processing histogram, schedule delay, and source acceptance options cleanly", () => {
    const histogramOption = buildProcessingHistogramOption(
      {
        photo: [{ label: "<1s", count: 12 }],
        video: [{ label: "<1s", count: 3 }, { label: "1-3s", count: 7 }],
      },
      "light",
      { kindLabels: { photo: "Images", video: "Videos" } },
    );
    expect((histogramOption.grid as { containLabel?: boolean }).containLabel).toBe(true);
    expect((histogramOption.xAxis as { data?: string[] }).data).toEqual(["<1s", "1-3s"]);
    expect((histogramOption.series as Array<{ name?: string }>).map((s) => s.name)).toEqual([
      "Images",
      "Videos",
    ]);

    const delayOption = buildScheduleDelayOption(
      [{ label: "On time", count: 14 }],
      "Tracked scheduled publishes",
      "dark",
    );
    expect((delayOption.grid as { containLabel?: boolean }).containLabel).toBe(true);
    expect((delayOption.series as Array<{ data?: number[] }>)[0].data).toEqual([14]);

    const sourceOption = buildSourceAcceptanceOption(
      [
        {
          source: "@very_long_source_channel_name_for_truncation",
          acceptance_rate: 92.4,
          submissions: 50,
          approved: 46,
          rejected: 4,
        },
      ],
      {
        acceptanceRate: "Acceptance rate",
        approved: "Approved",
        rejected: "Rejected",
        submissions: "Submissions",
      },
      "light",
    );
    const sourceTooltip = sourceOption.tooltip as {
      formatter?: (params: unknown) => string;
    };
    const sourceHtml = sourceTooltip.formatter?.([{ dataIndex: 0 }]);
    expect(sourceHtml).toContain("@very_long_source_channel_name_for_truncation");
    expect(sourceHtml).toContain("92.4%");
  });
});

describe("StatsPage and LeaderboardPage UI integration", () => {
  beforeEach(() => {
    window.localStorage.clear();
    renderedChartOptions.clear();
    apiMock.getSession.mockReset();
    apiMock.getStats.mockReset();
    apiMock.resetStats.mockReset();
    apiMock.getLeaderboard.mockReset();
    apiMock.resetLeaderboard.mockReset();
    tgToastMock.action.mockReset();
    tgToastMock.error.mockReset();
    tgToastMock.info.mockReset();
    tgToastMock.success.mockReset();

    apiMock.getSession.mockResolvedValue({
      user_id: 1,
      username: "admin_user",
      language: "en",
      languages: { en: "English", ru: "Russian" },
      default_language: "en",
      bot_username: "demo_bot",
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders StatsPage KPIs, Telegram Channel Analytics metrics & posts, channel error tab, and AlertDialog reset", async () => {
    apiMock.getStats.mockResolvedValue(createStatsFixture());
    apiMock.resetStats.mockResolvedValue({ status: "ok", message: "done" });

    const { queryClient } = renderWithProviders(<StatsPage />);
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");

    expect(await screen.findByRole("heading", { name: "Analytics" })).toBeInTheDocument();

    // Busiest hour 0 formats as 00:00 and zero-received errors never show -300%
    expect(screen.getAllByText("00:00").length).toBeGreaterThan(0);
    expect(screen.queryByText(/-300/)).not.toBeInTheDocument();
    expect(screen.getByText("95.2%")).toBeInTheDocument();
    expect(screen.getAllByText("96.3%").length).toBeGreaterThan(0);

    // Core ECharts & Telegram dynamic ECharts mount cleanly
    expect(screen.getByRole("img", { name: "Activity trend" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Hourly rhythm" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Processing speed" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Schedule health" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Source quality" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Followers trend" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Top hours" })).toBeInTheDocument();

    // Verify Day palette applied to rendered Activity trend chart
    const dayTooltip = renderedChartOptions.get("Activity trend")?.tooltip as {
      backgroundColor?: string;
    };
    expect(dayTooltip?.backgroundColor).toBe(getChartPalette("light").tooltipBg);

    // Telegram Channel Analytics renders localized kind, summary metrics, ratio bar, graph error, and recent top posts
    expect(screen.getByText("Telegram channel analytics")).toBeInTheDocument();
    expect(screen.getByText("Channel")).toBeInTheDocument();
    expect(screen.queryByText("broadcast")).not.toBeInTheDocument();
    expect(screen.getByText("12,450")).toBeInTheDocument();

    // Hourly Rhythm x-axis uses numeric interval so 20:00 and 23:00 never crowd
    const hourlyXAxis = renderedChartOptions.get("Hourly rhythm")?.xAxis as {
      axisLabel?: { interval?: number };
    };
    expect(hourlyXAxis?.axisLabel?.interval).toBe(3);
    expect(screen.getByRole("progressbar", { name: "Enabled notifications" })).toHaveAttribute(
      "aria-valuenow",
      "50",
    );
    expect(screen.getByText("Partial sample returned by Telegram")).toBeInTheDocument();

    const postLink = screen.getByRole("link", { name: "#9042" });
    expect(postLink).toHaveAttribute("href", "https://t.me/main_meme_channel/9042");
    expect(postLink).toHaveAttribute("target", "_blank");
    expect(postLink).toHaveAttribute("rel", "noreferrer");
    expect(screen.getByText("8,420")).toBeInTheDocument();

    // Switch channel tab to inspect channel.error banner
    fireEvent.click(screen.getByRole("tab", { name: "Backup Channel" }));
    expect(
      await screen.findByText(/Channel statistics are unavailable for channels with fewer than 50 subscribers/),
    ).toBeInTheDocument();

    // Reset stats requires AlertDialog confirmation and invalidates stats/dashboard/events
    fireEvent.click(screen.getByRole("button", { name: "Reset stats" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("Reset statistics?")).toBeInTheDocument();
    expect(apiMock.resetStats).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole("button", { name: "Reset stats" }));

    await waitFor(() => {
      expect(apiMock.resetStats).toHaveBeenCalledTimes(1);
    });
    await waitFor(() => {
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["stats"] });
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["dashboard"] });
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["events"] });
    });
    expect(tgToastMock.success).toHaveBeenCalledWith("Reset complete");
  });

  it("renders LeaderboardPage podium, tabs, search filtering, proportion bars, and AlertDialog reset invalidating leaderboard/stats/dashboard/events (FE-14)", async () => {
    apiMock.getLeaderboard.mockResolvedValue(createLeaderboardFixture());
    apiMock.resetLeaderboard.mockResolvedValue({ status: "ok", message: "done" });

    const { queryClient } = renderWithProviders(<LeaderboardPage />);
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");

    expect(await screen.findByRole("heading", { name: "Leaderboard" })).toBeInTheDocument();

    // Summary & spotlights
    expect(screen.getByText("Top source")).toBeInTheDocument();
    expect(screen.getByText("Best approval source")).toBeInTheDocument();
    expect(screen.getByText("Highest rejection rate")).toBeInTheDocument();
    expect(screen.getAllByText("@alpha_memes").length).toBeGreaterThan(0);
    expect(screen.getAllByText("@beta_cats").length).toBeGreaterThan(0);
    expect(screen.getAllByText("@gamma_spam").length).toBeGreaterThan(0);

    // Visual ratio bar accessible label & GPU-composited scaleX track
    const ratioBars = screen.getAllByRole("img", {
      name: "Approved 95.0%, Rejected 5.0%",
    });
    expect(ratioBars.length).toBeGreaterThan(0);
    expect(ratioBars[0].firstElementChild).toHaveStyle({
      transform: "scaleX(0.95)",
    });

    // Search filters sources while preserving original rank
    const searchInput = screen.getByRole("searchbox", { name: "Search" });
    fireEvent.change(searchInput, { target: { value: "beta" } });
    const table = screen.getByRole("table");
    expect(within(table).getByText("@beta_cats")).toBeInTheDocument();
    expect(within(table).getByText("#2")).toBeInTheDocument();
    expect(within(table).queryByText("@alpha_memes")).not.toBeInTheDocument();

    // Search with no matches shows empty state with Clear filters button
    fireEvent.change(searchInput, { target: { value: "nonexistent_channel" } });
    expect(screen.getByText("No matching items")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(screen.getByRole("table")).toBeInTheDocument();

    // Switch to Rejected tab
    fireEvent.click(screen.getByRole("tab", { name: /Rejected/ }));
    const rejectedTable = await screen.findByRole("table");
    const firstRow = within(rejectedTable).getAllByRole("row")[1];
    expect(within(firstRow).getByText("@gamma_spam")).toBeInTheDocument();

    // Reset leaderboard requires AlertDialog confirmation & invalidates leaderboard/stats/dashboard/events
    fireEvent.click(screen.getByRole("button", { name: "Reset leaderboard" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("Reset leaderboard?")).toBeInTheDocument();
    expect(apiMock.resetLeaderboard).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole("button", { name: "Reset leaderboard" }));

    await waitFor(() => {
      expect(apiMock.resetLeaderboard).toHaveBeenCalledTimes(1);
    });
    await waitFor(() => {
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["leaderboard"] });
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["stats"] });
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["dashboard"] });
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["events"] });
    });
    expect(tgToastMock.success).toHaveBeenCalledWith("Reset complete");
  });

  it("renders StatsPage ECharts using Telegram Night palette when dark theme is stored", async () => {
    window.localStorage.setItem("tap-theme", "dark");
    apiMock.getStats.mockResolvedValue(createStatsFixture());

    renderWithProviders(<StatsPage />);
    expect(await screen.findByRole("heading", { name: "Analytics" })).toBeInTheDocument();

    const nightTooltip = renderedChartOptions.get("Activity trend")?.tooltip as {
      backgroundColor?: string;
    };
    expect(nightTooltip?.backgroundColor).toBe(getChartPalette("dark").tooltipBg);
  });

  it("renders graceful empty state on LeaderboardPage when there are no sources", async () => {
    apiMock.getLeaderboard.mockResolvedValue({
      submissions: [],
      approved: [],
      rejected: [],
    });

    renderWithProviders(<LeaderboardPage />);
    expect(await screen.findByText("No leaderboard data yet.")).toBeInTheDocument();
  });

  it("displays filtered_ads metric cleanly on StatsPage when present", async () => {
    apiMock.getStats.mockResolvedValue(
      createStatsFixture({
        filtered_ads: 17,
      }),
    );

    renderWithProviders(<StatsPage />);
    expect(await screen.findByRole("heading", { name: "Analytics" })).toBeInTheDocument();
    expect(screen.getByText("Filtered ads: 17")).toBeInTheDocument();
    expect(screen.getByText("Filtered ads")).toBeInTheDocument();
  });
});
