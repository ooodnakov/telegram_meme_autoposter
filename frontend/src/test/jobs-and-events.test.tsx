import { QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EventFeed } from "@/components/events/EventFeed";
import type { EventEntry, JobRecord } from "@/lib/api";
import { formatDisplayDate } from "@/lib/datetime";
import { createAppQueryClient } from "@/lib/query-client";
import JobsPage from "@/pages/JobsPage";
import { SessionProvider } from "@/providers/SessionProvider";
import { ThemeProvider } from "@/providers/ThemeProvider";
import { createAppRouter } from "@/router";

const apiMock = vi.hoisted(() => ({
  getSession: vi.fn(),
  setLanguage: vi.fn(),
  getDashboard: vi.fn(),
  getJobs: vi.fn(),
  runJob: vi.fn(),
  pauseJob: vi.fn(),
  resumeJob: vi.fn(),
  getEvents: vi.fn(),
  resetEvents: vi.fn(),
  getChannelSettings: vi.fn(),
  updateChannelSettings: vi.fn(),
  getConfigSettings: vi.fn(),
  updateConfigSettings: vi.fn(),
  uploadWatermark: vi.fn(),
}));

const tgToastMock = vi.hoisted(() => ({
  action: vi.fn(),
  success: vi.fn(),
  info: vi.fn(),
  error: vi.fn(),
}));

vi.mock("sonner", () => ({
  Toaster: () => null,
}));

vi.mock("@/lib/telegram-toast", () => ({
  tgToast: tgToastMock,
}));

vi.mock("@/lib/api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api")>("@/lib/api");
  return {
    ...actual,
    api: {
      ...actual.api,
      getSession: apiMock.getSession,
      setLanguage: apiMock.setLanguage,
      getDashboard: apiMock.getDashboard,
      getJobs: apiMock.getJobs,
      runJob: apiMock.runJob,
      pauseJob: apiMock.pauseJob,
      resumeJob: apiMock.resumeJob,
      getEvents: apiMock.getEvents,
      resetEvents: apiMock.resetEvents,
      getChannelSettings: apiMock.getChannelSettings,
      updateChannelSettings: apiMock.updateChannelSettings,
      getConfigSettings: apiMock.getConfigSettings,
      updateConfigSettings: apiMock.updateConfigSettings,
      uploadWatermark: apiMock.uploadWatermark,
    },
  };
});

function renderAtRoute(initialPath: string) {
  const queryClient = createAppQueryClient();
  const router = createAppRouter(
    createMemoryHistory({ initialEntries: [initialPath] }),
  );

  const view = render(
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <SessionProvider>
          <RouterProvider router={router} />
        </SessionProvider>
      </QueryClientProvider>
    </ThemeProvider>,
  );

  return { ...view, queryClient, router };
}

function makeJob(overrides: Partial<JobRecord>): JobRecord {
  return {
    name: "ocr_backfill",
    title: "OCR backfill",
    description: "Extract caption text from stored images.",
    status: "idle",
    status_detail: null,
    current_run_started_at: null,
    current_run_duration_seconds: null,
    current_stats: {},
    last_run_started_at: null,
    last_run_finished_at: "2026-08-12T08:00:00Z",
    last_run_duration_seconds: 12.4,
    last_run_status: "succeeded",
    last_run_stats: { images_total: 40, images_ocred: 38 },
    last_error: null,
    can_run: true,
    can_pause: false,
    can_resume: false,
    runtime: {
      can_run: true,
      details: [
        {
          label: "Tesseract",
          label_key: "jobDetailTesseract",
          value: "5.3.4",
        },
        {
          label: "Source",
          label_key: "jobDetailSource",
          value: "MinIO metadata",
          value_key: "jobValueMinioMetadataOcrCache",
        },
      ],
    },
    ...overrides,
  };
}

describe("JobsPage, EventFeed, EventsPage, and SettingsPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();

    apiMock.getSession.mockResolvedValue({
      user_id: 1,
      username: "admin_ops",
      language: "en",
      languages: { en: "English", ru: "Русский" },
      default_language: "en",
      bot_username: "meme_bot",
    });

    apiMock.getDashboard.mockResolvedValue({
      suggestions_count: 0,
      batch_count: 0,
      posts_count: 0,
      trash_count: 0,
      scheduled_count: 0,
      daily: {},
      recent_events: [],
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("renders JobsPage diagnostics, progress, Run/Pause/Resume controls, and disabled reason", async () => {
    const runningJob = makeJob({
      name: "ocr_backfill",
      title: "OCR backfill",
      status: "running",
      status_detail: "Scanning photos/2026/08",
      current_run_started_at: "2026-08-12T09:00:00Z",
      current_run_duration_seconds: 45.2,
      current_stats: { images_checked: 25, images_total: 100 },
      can_run: false,
      can_pause: true,
      can_resume: false,
      runtime: {
        can_run: true,
        progress: {
          current_key: "images_checked",
          total_key: "images_total",
          label_key: "ocrProgressLabel",
        },
        details: [
          {
            label: "Tesseract",
            label_key: "jobDetailTesseract",
            value: "5.4.1",
          },
          {
            label: "Source",
            label_key: "jobDetailSource",
            value: "ignored",
            value_key: "jobValueMinioMetadataOcrCache",
          },
        ],
      },
    });

    const pausedJob = makeJob({
      name: "dedup_index",
      title: "Dedup index",
      status: "paused",
      can_run: false,
      can_pause: false,
      can_resume: true,
      current_stats: {},
      last_run_stats: {},
      runtime: { can_run: true },
    });

    const idleJob = makeJob({
      name: "trash_cleanup",
      title: "Trash cleanup",
      status: "failed",
      last_error: "MinIO timeout on bucket",
      can_run: true,
      can_pause: false,
      can_resume: false,
      runtime: { can_run: true },
    });

    const blockedJob = makeJob({
      name: "ocr_disabled",
      title: "Blocked OCR",
      status: "idle",
      can_run: false,
      can_pause: false,
      can_resume: false,
      runtime: {
        can_run: false,
        reason: "Tesseract binary is not installed",
        tesseract_available: false,
      },
    });

    apiMock.getJobs.mockResolvedValue({
      items: [runningJob, pausedJob, idleJob, blockedJob],
    });
    apiMock.pauseJob.mockResolvedValue({ ...runningJob, status: "paused" });
    apiMock.resumeJob.mockResolvedValue({ ...pausedJob, status: "running" });
    apiMock.runJob.mockResolvedValue({ ...idleJob, status: "running" });

    renderAtRoute("/jobs");

    expect(await screen.findByText("OCR backfill")).toBeInTheDocument();
    expect(screen.getByText("Scanning photos/2026/08")).toBeInTheDocument();
    expect(screen.getByText("MinIO metadata + OCR cache")).toBeInTheDocument();
    expect(screen.getByText("5.4.1")).toBeInTheDocument();
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "25");
    expect(screen.getByText("MinIO timeout on bucket")).toBeInTheDocument();
    expect(
      screen.getByText("Tesseract binary is not installed"),
    ).toBeInTheDocument();

    // Pause, Resume, and Run calls
    fireEvent.click(screen.getByRole("button", { name: "Pause job" }));
    await waitFor(() => {
      expect(apiMock.pauseJob).toHaveBeenCalledWith("ocr_backfill");
    });

    fireEvent.click(screen.getByRole("button", { name: "Resume job" }));
    await waitFor(() => {
      expect(apiMock.resumeJob).toHaveBeenCalledWith("dedup_index");
    });

    const runButtons = screen.getAllByRole("button", { name: "Run job" });
    expect(runButtons).toHaveLength(2);
    expect(runButtons[0]).toBeEnabled();
    expect(runButtons[1]).toBeDisabled();

    fireEvent.click(runButtons[0]);
    await waitFor(() => {
      expect(apiMock.runJob).toHaveBeenCalledWith("trash_cleanup");
    });
  });

  it("polls JobsPage at 3s when running and stops polling on error (FE-7)", async () => {
    vi.useFakeTimers();

    apiMock.getJobs
      .mockResolvedValueOnce({
        items: [
          makeJob({
            status: "running",
            can_run: false,
            can_pause: true,
          }),
        ],
      })
      .mockRejectedValueOnce(new Error("Valkey unreachable"));

    const queryClient = createAppQueryClient();
    render(
      <ThemeProvider>
        <QueryClientProvider client={queryClient}>
          <SessionProvider>
            <JobsPage />
          </SessionProvider>
        </QueryClientProvider>
      </ThemeProvider>,
    );

    // Flush initial session + jobs queries
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(apiMock.getJobs).toHaveBeenCalledTimes(1);
    expect(screen.getByText("OCR backfill")).toBeInTheDocument();

    // Active running job triggers 3_000ms poll -> second call fails
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_100);
    });
    expect(apiMock.getJobs).toHaveBeenCalledTimes(2);
    expect(screen.getByText("Error: Valkey unreachable")).toBeInTheDocument();

    // Advance well past 15s idle interval — polling must stay stopped on error
    await act(async () => {
      await vi.advanceTimersByTimeAsync(45_000);
    });
    expect(apiMock.getJobs).toHaveBeenCalledTimes(2);
  });

  it("renders EventFeed date pills, Telegram bubbles, and extra metadata safely without misparsing numbers as dates (FE-12)", () => {
    const isoTimestamp = "2026-08-15T14:30:00Z";
    const todayIso = new Date().toISOString();
    const events: EventEntry[] = [
      {
        timestamp: todayIso,
        action: "push",
        origin: "queue",
        actor: "moderator_2",
        items: [],
        extra: {},
      },
      {
        timestamp: "2026-08-15T11:30:00Z",
        action: "ok_post",
        origin: "posts",
        actor: "moderator_1",
        items: [],
        extra: {},
      },
      {
        timestamp: "2026-08-15T10:00:00Z",
        action: "manual_schedule",
        origin: "batch",
        actor: "moderator_1",
        items: [
          {
            path: "photos/funny.jpg",
            name: "funny.jpg",
            media_type: "image",
            submitter: {
              is_admin: false,
              is_suggestion: false,
              source: "@funny_memes",
            },
          },
        ],
        extra: {
          scheduled_at: isoTimestamp,
          processed_groups: "42",
          batch_label: "batch 2",
          item_count: 7,
        },
      },
    ];

    const queryClient = createAppQueryClient();
    const { container } = render(
      <ThemeProvider>
        <QueryClientProvider client={queryClient}>
          <SessionProvider>
            <EventFeed events={events} emptyMessage="No events yet." />
          </SessionProvider>
        </QueryClientProvider>
      </ThemeProvider>,
    );

    expect(screen.getByText("Today")).toBeInTheDocument();
    expect(container.querySelectorAll(".tg-date-pill")).toHaveLength(2);
    const bubbles = container.querySelectorAll(".tg-bubble");
    expect(bubbles).toHaveLength(3);
    // Shrink-wrapped Telegram chat bubbles (never w-full / flex-1 stretching dead space)
    for (const bubble of bubbles) {
      expect(bubble).toHaveClass("w-fit");
      expect(bubble).not.toHaveClass("flex-1");
      expect(bubble).not.toHaveClass("w-full");
    }
    expect(screen.getByText("Manual Schedule")).toBeInTheDocument();
    expect(screen.getByText("batch")).toBeInTheDocument();
    expect(screen.getAllByText("moderator_1").length).toBeGreaterThan(0);
    expect(screen.getByText("funny.jpg")).toBeInTheDocument();

    // Strict regex guard: "42" and "batch 2" remain literal, ISO datetime is formatted
    expect(screen.getByText("42")).toBeInTheDocument();
    expect(screen.getByText("batch 2")).toBeInTheDocument();
    expect(screen.getByText("7")).toBeInTheDocument();
    expect(screen.getByText(formatDisplayDate(isoTimestamp))).toBeInTheDocument();
  });

  it("passes server-side q and origin filters on EventsPage and guards Clear history with AlertDialog", async () => {
    apiMock.getEvents.mockImplementation(
      async (page: number, filters?: { q?: string; origin?: string }) => ({
        items: [
          {
            timestamp: "2026-08-15T11:00:00Z",
            action: "push",
            origin: filters?.origin && filters.origin !== "all" ? filters.origin : "queue",
            actor: "admin_ops",
            items: [
              {
                path: "photos/e1.jpg",
                name: "e1.jpg",
                media_type: "image",
              },
            ],
            extra: { count: "42" },
          },
        ],
        page,
        per_page: 50,
        total_pages: 1,
        total_items: 1,
        origins: ["batch", "queue", "trash"],
      }),
    );
    apiMock.resetEvents.mockResolvedValue({ status: "ok" });

    const { router } = renderAtRoute("/events");

    expect(await screen.findByText("e1.jpg")).toBeInTheDocument();
    expect(apiMock.getEvents).toHaveBeenCalledWith(1, { q: "", origin: "all" });
    expect(document.querySelector(".max-w-\\[680px\\]")).not.toBeNull();

    // Server-side search filter updates URL & triggers api.getEvents with q
    const searchInput = screen.getByRole("searchbox", { name: "Search" });
    fireEvent.change(searchInput, { target: { value: "schedule" } });

    await waitFor(() => {
      expect(apiMock.getEvents).toHaveBeenCalledWith(1, {
        q: "schedule",
        origin: "all",
      });
    });
    expect(router.state.location.search).toMatchObject({
      page: 1,
      q: "schedule",
      origin: "all",
    });

    // Origin dropdown built from server origins
    const originTrigger = screen.getByRole("combobox", { name: "Origin" });
    fireEvent.click(originTrigger);
    const queueOption = await screen.findByRole("option", { name: "queue" });
    fireEvent.pointerDown(queueOption);
    fireEvent.click(queueOption);

    await waitFor(() => {
      expect(apiMock.getEvents).toHaveBeenCalledWith(1, {
        q: "schedule",
        origin: "queue",
      });
    });

    // Reopen origin dropdown to confirm selecting an origin keeps all server origins available
    fireEvent.click(originTrigger);
    expect(await screen.findByRole("option", { name: "batch" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "trash" })).toBeInTheDocument();
    fireEvent.keyDown(originTrigger, { key: "Escape" });

    // Clear history opens AlertDialog confirmation
    fireEvent.click(screen.getByRole("button", { name: "Clear history" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("Clear event history?")).toBeInTheDocument();
    expect(apiMock.resetEvents).not.toHaveBeenCalled();

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Clear history" }),
    );
    await waitFor(() => {
      expect(apiMock.resetEvents).toHaveBeenCalledTimes(1);
    });
  });

  it("updates theme, language, and monitored channels cleanly on SettingsPage", async () => {
    apiMock.getChannelSettings.mockResolvedValue({
      selected_chats: ["@memes_alpha", "-1001234567890"],
      config_path: "config.ini",
      writable: true,
      writable_error: null,
    });
    apiMock.getConfigSettings.mockResolvedValue({
      config_path: "config.ini",
      writable: true,
      writable_error: null,
      env_overrides: {},
      config: {
        telegram: { target_channels: ["@target_memes"] },
        chats: { selected_chats: ["@memes_alpha", "-1001234567890"], luba_chat: "@luba" },
        bot: { admin_ids: [101], prompt_target_channel: false },
        schedule: {
          quiet_hours_start: 22,
          quiet_hours_end: 10,
          interval_minutes: 60,
          jitter_minutes: 0,
          low_queue_threshold: 3,
          low_queue_alert_enabled: true,
        },
        filter: {
          enabled: false,
          stop_words: [],
          stop_regex: "",
          skip_links: false,
          skip_buttons: false,
          skip_erid: true,
        },
        deduplication: { enabled: true, hamming_threshold: 5 },
        backlog: { auto_trash_days: 0 },
        analytics: { enabled: true, refresh_interval_minutes: 60 },
        trash: { retention_hours: 24 },
        rate_limit: { rate: 1, capacity: 5 },
        branding: {
          attribution: "t.me/memes",
          suggestion_caption: "Post from @suggest_bot",
        },
        ocr: { enabled: true, languages: "eng+rus" },
        watermark_image: { path: "wm.png", size_ratio: 0.1, opacity: 40 },
        watermark_video: {
          path: "wm.png",
          min_size_percent: 15,
          max_size_percent: 25,
          min_speed: 80,
          max_speed: 120,
        },
        i18n: { default: "ru" },
        timezone: "Europe/Moscow",
      },
    });
    apiMock.updateChannelSettings.mockImplementation(async (chats: string[]) => ({
      selected_chats: chats,
      config_path: "config.ini",
      writable: true,
      writable_error: null,
    }));
    apiMock.setLanguage.mockResolvedValue({ status: "ok", language: "ru" });

    renderAtRoute("/settings");

    expect(await screen.findByText("@memes_alpha")).toBeInTheDocument();
    expect(screen.getByText("Channel")).toBeInTheDocument();
    expect(screen.getByText("Chat ID")).toBeInTheDocument();
    expect(screen.getAllByText("config.ini").length).toBeGreaterThanOrEqual(1);

    // PageHeader spans full-bleed (not nested inside max-w-3xl container)
    const settingsHeader = screen.getByRole("heading", { name: "Settings" }).closest("header");
    expect(settingsHeader).not.toBeNull();
    expect(settingsHeader?.closest(".max-w-3xl")).toBeNull();

    // Switch theme live to Night
    fireEvent.click(screen.getByRole("radio", { name: "Night" }));
    await waitFor(() => {
      expect(document.documentElement.dataset.theme).toBe("dark");
    });

    // Add a new channel via input + Enter
    const input = screen.getByRole("textbox", { name: "Monitored channels" });
    fireEvent.change(input, { target: { value: "@fresh_channel" } });
    fireEvent.submit(input.closest("form")!);

    expect(screen.getByText("@fresh_channel")).toBeInTheDocument();

    // Remove an existing channel
    fireEvent.click(
      screen.getByRole("button", { name: "Remove -1001234567890" }),
    );
    expect(screen.queryByText("-1001234567890")).not.toBeInTheDocument();

    // Save updated list directly to config.ini
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(apiMock.updateChannelSettings).toHaveBeenCalledWith([
        "@memes_alpha",
        "@fresh_channel",
      ]);
    });

    // Switch language to RU
    fireEvent.click(screen.getByRole("radio", { name: "Русский" }));
    await waitFor(() => {
      expect(apiMock.setLanguage).toHaveBeenCalledWith("ru");
    });
  });

  it("edits and persists config.ini settings while respecting ENV override locks", async () => {
    apiMock.getChannelSettings.mockResolvedValue({
      selected_chats: ["@memes_alpha"],
      config_path: "config.ini",
      writable: true,
      writable_error: null,
    });
    const baseConfigPayload = {
      config_path: "config.ini",
      writable: true,
      writable_error: null,
      env_overrides: { "bot.admin_ids": "BOT_ADMIN_IDS" },
      config: {
        telegram: { target_channels: ["@target_memes"] },
        chats: { selected_chats: ["@memes_alpha"], luba_chat: "@luba" },
        bot: { admin_ids: [101, 202], prompt_target_channel: false },
        schedule: {
          quiet_hours_start: 22,
          quiet_hours_end: 10,
          interval_minutes: 60,
          jitter_minutes: 0,
          low_queue_threshold: 3,
          low_queue_alert_enabled: true,
        },
        filter: {
          enabled: false,
          stop_words: ["casino"],
          stop_regex: "",
          skip_links: false,
          skip_buttons: false,
          skip_erid: true,
        },
        deduplication: { enabled: true, hamming_threshold: 5 },
        backlog: { auto_trash_days: 0 },
        analytics: { enabled: true, refresh_interval_minutes: 60 },
        trash: { retention_hours: 24 },
        rate_limit: { rate: 1, capacity: 5 },
        branding: {
          attribution: "t.me/memes",
          suggestion_caption: "Post from @suggest_bot",
        },
        ocr: { enabled: true, languages: "eng+rus" },
        watermark_image: { path: "wm.png", size_ratio: 0.1, opacity: 40 },
        watermark_video: {
          path: "wm.png",
          min_size_percent: 15,
          max_size_percent: 25,
          min_speed: 80,
          max_speed: 120,
        },
        i18n: { default: "ru" },
        timezone: "Europe/Moscow",
      },
    };
    apiMock.getConfigSettings.mockResolvedValue(baseConfigPayload);
    apiMock.updateConfigSettings.mockResolvedValue({
      ...baseConfigPayload,
      status: "ok",
      updated_sections: ["Schedule", "Trash"],
      config: {
        ...baseConfigPayload.config,
        schedule: {
          ...baseConfigPayload.config.schedule,
          quiet_hours_start: 23,
          quiet_hours_end: 10,
        },
        trash: { retention_hours: 48 },
      },
    });

    renderAtRoute("/settings");

    expect(await screen.findByTestId("config-settings-section")).toBeInTheDocument();
    expect(screen.getByTestId("config-writable-badge")).toHaveTextContent("Writable");
    expect(screen.getByText("ENV: BOT_ADMIN_IDS")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Admin user IDs" })).toBeDisabled();

    // Switch to Schedule & Limits tab and change quiet hours + trash retention
    fireEvent.click(screen.getByRole("tab", { name: "Schedule & Limits" }));
    const startInput = await screen.findByLabelText("Start hour");
    fireEvent.change(startInput, { target: { value: "23" } });
    const retentionInput = screen.getByRole("spinbutton", {
      name: "Trash retention (hours)",
    });
    fireEvent.change(retentionInput, { target: { value: "48" } });

    expect(await screen.findByTestId("config-unsaved-bar")).toHaveTextContent(
      "Unsaved config changes: 2",
    );

    fireEvent.click(screen.getByRole("button", { name: "Save config.ini" }));
    await waitFor(() => {
      expect(apiMock.updateConfigSettings).toHaveBeenCalledWith({
        schedule: { quiet_hours_start: 23 },
        trash: { retention_hours: 48 },
      });
    });
  });

  it("renders the 3 new Wave 2 background jobs with clean labels and stats", async () => {
    apiMock.getJobs.mockResolvedValue({
      items: [
        makeJob({
          name: "deduplicate_pending_media",
          title: "Deduplicate pending media",
          description: "Raw backend description",
          last_run_stats: { pending_total: 12, duplicates_found: 3, trashed: 3 },
          runtime: {
            can_run: true,
            details: [
              {
                label: "Hamming threshold",
                label_key: "jobDetailHammingThreshold",
                value: "5",
              },
            ],
          },
        }),
        makeJob({
          name: "generate_video_posters",
          title: "Generate video posters",
          description: "Raw backend description",
          last_run_stats: { videos_total: 8, posters_generated: 6 },
          runtime: {
            can_run: true,
            details: [
              {
                label: "FFmpeg",
                label_key: "jobDetailFfmpeg",
                value: "Available",
              },
            ],
          },
        }),
        makeJob({
          name: "purge_stale_pending_media",
          title: "Purge stale pending media",
          description: "Raw backend description",
          last_run_stats: { pending_total: 20, stale_found: 4, trashed: 4 },
          runtime: {
            can_run: true,
            details: [
              {
                label: "Retention (days)",
                label_key: "jobDetailRetentionDays",
                value: "30",
              },
            ],
          },
        }),
      ],
    });

    renderAtRoute("/jobs");

    expect(await screen.findByText("Deduplicate pending media")).toBeInTheDocument();
    expect(screen.getByText("Generate video posters")).toBeInTheDocument();
    expect(screen.getByText("Purge stale pending media")).toBeInTheDocument();
    expect(screen.getByText("Duplicates found")).toBeInTheDocument();
    expect(screen.getByText("Posters generated")).toBeInTheDocument();
    expect(screen.getByText("Stale found")).toBeInTheDocument();
  });

  it("edits Anti-Ad & Dedup, Schedule intervals, and Watermarks upload + live preview in ConfigSettingsSection", async () => {
    apiMock.getChannelSettings.mockResolvedValue({
      selected_chats: ["@memes_alpha"],
      config_path: "config.ini",
      writable: true,
      writable_error: null,
    });
    const fullConfig = {
      config_path: "config.ini",
      writable: true,
      writable_error: null,
      env_overrides: {},
      config: {
        telegram: { target_channels: ["@target_memes"] },
        chats: { selected_chats: ["@memes_alpha"], luba_chat: "@luba" },
        bot: { admin_ids: [101], prompt_target_channel: false },
        schedule: {
          quiet_hours_start: 22,
          quiet_hours_end: 10,
          interval_minutes: 60,
          jitter_minutes: 5,
          low_queue_threshold: 3,
          low_queue_alert_enabled: true,
        },
        filter: {
          enabled: false,
          stop_words: ["bet"],
          stop_regex: "",
          skip_links: false,
          skip_buttons: false,
          skip_erid: true,
        },
        deduplication: { enabled: true, hamming_threshold: 5 },
        backlog: { auto_trash_days: 0 },
        analytics: { enabled: true, refresh_interval_minutes: 60 },
        trash: { retention_hours: 24 },
        rate_limit: { rate: 1, capacity: 5 },
        branding: {
          attribution: "t.me/memes",
          suggestion_caption: "Post from @suggest_bot",
        },
        ocr: { enabled: true, languages: "eng+rus" },
        watermark_image: { path: "wm.png", size_ratio: 0.2, opacity: 128 },
        watermark_video: {
          path: "wm.png",
          min_size_percent: 15,
          max_size_percent: 25,
          min_speed: 80,
          max_speed: 120,
        },
        i18n: { default: "ru" },
        timezone: "Europe/Moscow",
      },
    };
    apiMock.getConfigSettings.mockResolvedValue(fullConfig);
    apiMock.updateConfigSettings.mockResolvedValue({
      ...fullConfig,
      status: "ok",
      updated_sections: ["Filter", "Deduplication", "Backlog"],
    });
    apiMock.uploadWatermark.mockResolvedValue({
      status: "ok",
      path: "watermarks/wm_both.png",
      target: "both",
    });

    renderAtRoute("/settings");
    expect(await screen.findByTestId("config-settings-section")).toBeInTheDocument();

    // Anti-Ad & Dedup tab
    fireEvent.click(screen.getByRole("tab", { name: "Anti-Ad & Dedup" }));
    fireEvent.click(screen.getByRole("switch", { name: "Enable content filter" }));

    const stopWordInput = screen.getByRole("textbox", { name: "Stop words" });
    fireEvent.change(stopWordInput, { target: { value: "promo" } });
    fireEvent.submit(stopWordInput.closest("form")!);
    expect(screen.getByText("promo")).toBeInTheDocument();

    const hammingInput = screen.getByRole("spinbutton", {
      name: "Hamming distance threshold (0–32)",
    });
    fireEvent.change(hammingInput, { target: { value: "7" } });

    const autoTrashInput = screen.getByRole("spinbutton", {
      name: "Auto-trash after (days)",
    });
    fireEvent.change(autoTrashInput, { target: { value: "14" } });

    fireEvent.click(screen.getByRole("button", { name: "Save config.ini" }));
    await waitFor(() => {
      expect(apiMock.updateConfigSettings).toHaveBeenCalledWith({
        filter: { enabled: true, stop_words: ["bet", "promo"] },
        deduplication: { hamming_threshold: 7 },
        backlog: { auto_trash_days: 14 },
      });
    });

    // Watermarks tab: live preview scaling + upload wm.png
    fireEvent.click(screen.getByRole("tab", { name: "Watermarks" }));
    const previewImg = await screen.findByTestId("watermark-live-preview-img");
    expect(previewImg).toHaveStyle({ width: "20%" });

    const sizeInput = screen.getByLabelText("Size ratio (0.01–1.0)");
    fireEvent.change(sizeInput, { target: { value: "0.35" } });
    expect(previewImg).toHaveStyle({ width: "35%" });

    const wmFileInput = screen.getByTestId("watermark-upload-input") as HTMLInputElement;
    const pngFile = new File(["pngdata"], "wm.png", { type: "image/png" });
    fireEvent.change(wmFileInput, { target: { files: [pngFile] } });

    await waitFor(() => {
      expect(apiMock.uploadWatermark).toHaveBeenCalledTimes(1);
    });
    const uploadedForm = apiMock.uploadWatermark.mock.calls[0][0] as FormData;
    expect(uploadedForm.get("target")).toBe("both");
    expect(uploadedForm.get("file")).toBe(pngFile);
    expect(tgToastMock.success).toHaveBeenCalledWith("Watermark uploaded");
  });
});
