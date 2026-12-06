import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ChartContainer, ChartTooltipContent } from "@/components/ui/chart";
import { translations, type TranslationKey } from "@/lib/i18n";
import StatsPage from "@/pages/StatsPage";

const apiMock = vi.hoisted(() => ({
  getStats: vi.fn(),
  resetStats: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn(),
  },
}));

vi.mock("@/lib/api", () => ({
  api: apiMock,
}));

vi.mock("@/components/SessionProvider", () => ({
  useSession: () => ({
    language: "en" as const,
    t: (key: TranslationKey, params?: Record<string, string | number>) => {
      const template: string = translations.en[key];
      if (!params) {
        return template;
      }
      return Object.entries(params).reduce<string>(
        (acc, [name, val]) => acc.replace(`{${name}}`, String(val)),
        template,
      );
    },
  }),
}));

// Recharts ResponsiveContainer needs ResizeObserver in JSDOM
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver = ResizeObserverStub;

describe("ChartTooltipContent and StatsPage fixes", () => {
  beforeEach(() => {
    apiMock.getStats.mockReset();
    apiMock.resetStats.mockReset();
  });

  it("passes numeric labels (including 0) to ChartTooltipContent labelFormatter", () => {
    const labelFormatter = vi.fn((value: unknown) =>
      typeof value === "number" ? `${String(value).padStart(2, "0")}:00` : String(value),
    );

    render(
      <ChartContainer config={{ approved: { label: "Approvals", color: "#22c55e" } }}>
        <div>
          <ChartTooltipContent
            active
            label={0}
            labelFormatter={labelFormatter}
            payload={[
              {
                name: "approved",
                dataKey: "approved",
                value: 5,
                color: "#22c55e",
                payload: { hour: 0, approved: 5 },
              },
            ]}
          />
        </div>
      </ChartContainer>,
    );

    expect(labelFormatter).toHaveBeenCalledWith(0, expect.any(Array));
    expect(screen.getByText("00:00")).toBeInTheDocument();
  });

  it("clamps zero-received success rate trends, labels 7d comparison, and confirms Reset stats", async () => {
    apiMock.getStats.mockResolvedValue({
      daily: {
        media_received: 0,
        photos_approved: 0,
        videos_approved: 0,
        photos_rejected: 0,
        videos_rejected: 0,
        publish_events: 0,
        channel_deliveries: 0,
      },
      total: {},
      performance: {
        avg_photo_processing_time: 0.2,
        avg_video_processing_time: 1.5,
        avg_upload_time: 0.3,
        avg_download_time: 0.1,
      },
      approval_24h: 0,
      approval_total: 0,
      success_24h: 100,
      busiest_hour: 14,
      busiest_count: 3,
      daily_errors: 0,
      total_errors: 3,
      source_acceptance: [],
      processing_histogram: {},
      daily_post_counts: [],
      activity_series: [
        // Prior 7 days: received 0, errors 3 -> clamped to 0% (not -300%)
        ...Array.from({ length: 7 }, (_, idx) => ({
          date: `2026-03-0${idx + 1}`,
          received: 0,
          processed: 0,
          approved: 0,
          rejected: 0,
          published: 0,
          deliveries: 0,
          scheduled: 0,
          rescheduled: 0,
          unscheduled: 0,
          errors: idx === 0 ? 3 : 0,
        })),
        // Current 7 days: received 0, errors 0 -> 100% (matching backend)
        ...Array.from({ length: 7 }, (_, idx) => ({
          date: idx === 6 ? "invalid-date" : `2026-03-${String(idx + 8).padStart(2, "0")}`,
          received: 0,
          processed: 0,
          approved: 0,
          rejected: 0,
          published: 0,
          deliveries: 0,
          scheduled: 0,
          rescheduled: 0,
          unscheduled: 0,
          errors: 0,
        })),
      ],
      hourly_activity: [
        { hour: 0, approved: 1, rejected: 0, published: 1, decisions: 1 },
        { hour: 14, approved: 3, rejected: 1, published: 2, decisions: 4 },
      ],
      schedule_health: {
        avg_schedule_lead_hours: 1,
        avg_schedule_delay_minutes: 0.5,
        scheduled_publish_count: 2,
        on_time_publish_rate: 100,
      },
      schedule_delay_distribution: [],
      current_batch_count: 0,
      current_scheduled_count: 0,
      decision_total_24h: 0,
      rejection_rate_24h: 0,
      error_rate_24h: 0,
      publish_per_approval_24h: 0,
      deliveries_per_post_24h: 0,
      telegram_channel_analytics: null,
    });
    apiMock.resetStats.mockResolvedValue({ status: "ok", message: "done" });

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <StatsPage />
      </QueryClientProvider>,
    );

    expect(await screen.findByText("Success rate 24h")).toBeInTheDocument();
    // Must not produce impossible +300% or -300% trend badges
    expect(screen.queryByText(/300%/)).not.toBeInTheDocument();
    expect(screen.getAllByText("vs prev 7d").length).toBeGreaterThan(0);

    // Reset stats requires confirmation dialog
    fireEvent.click(screen.getByRole("button", { name: "Reset stats" }));
    expect(apiMock.resetStats).not.toHaveBeenCalled();

    const confirmButtons = await screen.findAllByRole("button", { name: "Reset stats" });
    fireEvent.click(confirmButtons[confirmButtons.length - 1]);

    await waitFor(() => {
      expect(apiMock.resetStats).toHaveBeenCalledTimes(1);
    });
  });
});
