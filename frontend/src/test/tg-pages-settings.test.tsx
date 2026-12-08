import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/PageState";
import { createAppQueryClient } from "@/lib/query-client";
import LoginPage from "@/pages/LoginPage";
import SettingsPage from "@/pages/SettingsPage";
import { SessionProvider } from "@/providers/SessionProvider";
import { ThemeProvider } from "@/providers/ThemeProvider";

const apiMock = vi.hoisted(() => ({
  getSession: vi.fn(),
  getPublicConfig: vi.fn(),
  getChannelSettings: vi.fn(),
  getConfigSettings: vi.fn(),
}));

vi.mock("sonner", () => ({
  Toaster: () => null,
}));

vi.mock("@/lib/api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api")>("@/lib/api");
  return {
    ...actual,
    api: {
      ...actual.api,
      getSession: apiMock.getSession,
      getPublicConfig: apiMock.getPublicConfig,
      getChannelSettings: apiMock.getChannelSettings,
      getConfigSettings: apiMock.getConfigSettings,
    },
  };
});

function renderWithProviders(ui: React.ReactElement) {
  const queryClient = createAppQueryClient();
  return render(
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <SessionProvider>{ui}</SessionProvider>
      </QueryClientProvider>
    </ThemeProvider>,
  );
}

describe("Telegram Web A pages polish (Settings profile, PageState single-layer glass, Login)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    delete window.__TELEGRAM_AUTO_POSTER__;

    apiMock.getSession.mockResolvedValue({
      user_id: 4242,
      username: "chief_admin",
      language: "en",
      languages: { en: "English", ru: "Русский" },
      default_language: "en",
      bot_username: "meme_autoposter_bot",
    });

    apiMock.getChannelSettings.mockResolvedValue({
      selected_chats: ["@dank_src", "-100999"],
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
        chats: { selected_chats: ["@dank_src", "-100999"], luba_chat: "" },
        bot: { admin_ids: [4242], prompt_target_channel: false },
        schedule: {
          quiet_hours_start: 22,
          quiet_hours_end: 8,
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
        branding: { attribution: "", suggestion_caption: "" },
        ocr: { enabled: true, languages: "eng+rus" },
        watermark_image: { path: "wm.png", size_ratio: 0.1, opacity: 40 },
        watermark_video: {
          path: "wm.png",
          min_size_percent: 15,
          max_size_percent: 25,
          min_speed: 80,
          max_speed: 120,
        },
        i18n: { default: "en" },
        timezone: "UTC",
      },
    });
  });

  it("renders the Telegram Web A Profile Header Card at the top of SettingsPage", async () => {
    renderWithProviders(<SettingsPage />);

    expect(await screen.findByText("chief_admin")).toBeInTheDocument();
    const profileCard = screen.getByTestId("settings-profile-card");
    expect(profileCard).toHaveClass("weba-glass-island");
    expect(within(profileCard).getByText("chief_admin")).toBeInTheDocument();
    expect(
      within(profileCard).getByText("@meme_autoposter_bot"),
    ).toBeInTheDocument();
    expect(within(profileCard).getByText("ID 4242")).toBeInTheDocument();
    expect(within(profileCard).getByText("online")).toBeInTheDocument();
    expect(
      profileCard.querySelector(".h-\\[72px\\].w-\\[72px\\]"),
    ).not.toBeNull();
  });

  it("supports single-layer embedded mode in PageState without nested glass islands", () => {
    const { container } = render(
      <div>
        <LoadingState label="Outer loading" />
        <LoadingState label="Inner loading" embedded />
        <EmptyState title="Outer empty" />
        <EmptyState title="Inner empty" embedded />
        <ErrorState message="Outer error" />
        <ErrorState message="Inner error" embedded />
      </div>,
    );

    const glassIslands = container.querySelectorAll(".weba-glass-island");
    expect(glassIslands).toHaveLength(3);
    expect(screen.getByText("Inner loading").closest(".weba-glass-island")).toBeNull();
    expect(screen.getByText("Inner empty").closest(".weba-glass-island")).toBeNull();
    expect(screen.getByText("Inner error").closest(".weba-glass-island")).toBeNull();
  });

  it("renders LoginPage on the Web A wallpaper with a single-layer glass island and bot badge", async () => {
    apiMock.getSession.mockRejectedValue(new Error("Unauthorized"));
    apiMock.getPublicConfig.mockResolvedValue({
      botUsername: "login_demo_bot",
      defaultLanguage: "en",
    });

    const { container } = renderWithProviders(<LoginPage />);

    expect(
      await screen.findByText("@login_demo_bot"),
    ).toBeInTheDocument();
    expect(container.querySelector(".weba-wallpaper-bg")).not.toBeNull();
    expect(container.querySelectorAll(".weba-glass-island")).toHaveLength(1);
  });
});
