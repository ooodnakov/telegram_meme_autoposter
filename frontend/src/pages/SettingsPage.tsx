import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  FileCode2,
  Globe,
  Hash,
  Monitor,
  Moon,
  Plus,
  Radio,
  RefreshCw,
  Save,
  Sun,
  User,
  X,
} from "lucide-react";
import { ConfigSettingsSection } from "@/components/settings/ConfigSettingsSection";
import { Button } from "@/components/ui/Button";
import { PageHeader } from "@/components/ui/PageHeader";
import { ErrorState, LoadingState } from "@/components/ui/PageState";
import { TelegramAvatar } from "@/components/ui/TelegramAvatar";
import { api } from "@/lib/api";
import type { SupportedLanguage } from "@/lib/i18n";
import {
  getDeterministicPeerColor,
  getTelegramPeerInitials,
} from "@/lib/telegram-peer";
import { tgToast } from "@/lib/telegram-toast";
import type { ThemePreference } from "@/lib/theme";
import { cn } from "@/lib/utils";
import { useSession } from "@/providers/SessionProvider";
import { useTheme } from "@/providers/theme-context";

function normalizeChannelTokens(raw: string): string[] {
  const seen = new Set<string>();
  const tokens: string[] = [];

  for (const part of raw.split(/[\n,\s]+/)) {
    const cleaned = part.trim();
    if (!cleaned || seen.has(cleaned)) {
      continue;
    }
    seen.add(cleaned);
    tokens.push(cleaned);
  }

  return tokens;
}

function areChannelListsEqual(left: string[], right: string[]): boolean {
  if (left.length !== right.length) {
    return false;
  }
  return left.every((value, index) => value === right[index]);
}

export function SettingsPage() {
  const queryClient = useQueryClient();
  const {
    session,
    language,
    setLanguage,
    isUpdatingLanguage,
    t,
  } = useSession();
  const { theme, setTheme } = useTheme();

  const [draftChannels, setDraftChannels] = useState<string[]>([]);
  const [channelInput, setChannelInput] = useState("");
  const syncedChannelsRef = useRef<string[] | null>(null);

  const query = useQuery({
    queryKey: ["channel-settings"],
    queryFn: api.getChannelSettings,
  });

  useEffect(() => {
    if (!query.data) {
      return;
    }
    if (
      syncedChannelsRef.current === null ||
      !areChannelListsEqual(syncedChannelsRef.current, query.data.selected_chats)
    ) {
      syncedChannelsRef.current = query.data.selected_chats;
      setDraftChannels(query.data.selected_chats);
    }
  }, [query.data]);

  const saveMutation = useMutation({
    mutationFn: (selectedChats: string[]) =>
      api.updateChannelSettings(selectedChats),
    onSuccess: async (payload) => {
      syncedChannelsRef.current = payload.selected_chats;
      setDraftChannels(payload.selected_chats);
      tgToast.success(t("settingsSaveSuccess"), {
        description: t("settingsSavedCount", {
          count: payload.selected_chats.length,
        }),
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["channel-settings"] }),
        queryClient.invalidateQueries({ queryKey: ["config-settings"] }),
        queryClient.invalidateQueries({ queryKey: ["events"] }),
      ]);
    },
    onError: (error: Error) => tgToast.error(error.message),
  });

  const languageOptions = useMemo(() => {
    const entries = Object.entries(
      session?.languages ?? { en: "English", ru: "Русский" },
    ).filter(([code]) => code === "en" || code === "ru");

    if (entries.length > 0) {
      return entries as Array<[SupportedLanguage, string]>;
    }
    return [
      ["en", "English"],
      ["ru", "Русский"],
    ] as Array<[SupportedLanguage, string]>;
  }, [session?.languages]);

  const themeOptions: Array<{
    value: ThemePreference;
    label: string;
    icon: typeof Sun;
  }> = [
    { value: "light", label: t("themeLight"), icon: Sun },
    { value: "dark", label: t("themeDark"), icon: Moon },
    { value: "system", label: t("themeSystem"), icon: Monitor },
  ];

  const handleAddChannels = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const incoming = normalizeChannelTokens(channelInput);
    if (incoming.length === 0) {
      return;
    }

    setDraftChannels((current) => {
      const existing = new Set(current);
      const next = [...current];
      for (const channel of incoming) {
        if (!existing.has(channel)) {
          existing.add(channel);
          next.push(channel);
        }
      }
      return next;
    });
    setChannelInput("");
  };

  const handleRemoveChannel = (target: string) => {
    setDraftChannels((current) => current.filter((item) => item !== target));
  };

  const savedChannels = query.data?.selected_chats ?? [];
  const channelsWritable = query.data?.writable ?? true;
  const hasUnsavedChanges =
    Boolean(query.data) && !areChannelListsEqual(draftChannels, savedChannels);

  const appearanceTitle = language === "ru" ? "Внешний вид" : "Appearance";
  const channelsSectionTitle =
    language === "ru" ? "Отслеживаемые каналы" : t("settingsCurrentList");
  const channelSubtitleLabel = t("telegramChannelBroadcast");
  const chatIdSubtitleLabel = language === "ru" ? "ID чата" : "Chat ID";

  const activeThemeMeta =
    themeOptions.find((option) => option.value === theme) ?? themeOptions[0];
  const ActiveThemeIcon = activeThemeMeta.icon;

  const adminDisplayName = session?.username?.trim()
    ? session.username.trim().replace(/^@+/, "")
    : t("admin");
  const botHandle = session?.bot_username?.trim()
    ? `@${session.bot_username.trim().replace(/^@+/, "")}`
    : null;
  const profileSeed =
    session?.username?.trim() ||
    session?.bot_username?.trim() ||
    String(session?.user_id ?? "admin");
  const profilePeerColor = getDeterministicPeerColor(profileSeed);
  const profileInitials = getTelegramPeerInitials(
    session?.username?.trim() || session?.bot_username?.trim(),
  );

  return (
    <div>
      <PageHeader
        title={t("settings")}
        description={t("settingsSubtitle")}
        count={query.data ? draftChannels.length : undefined}
      />

      <div className="mx-auto max-w-3xl space-y-4 py-5">
        {/* Telegram Web A Profile Header Card */}
        <section
          aria-label={adminDisplayName}
          data-testid="settings-profile-card"
          className="weba-glass-island overflow-hidden rounded-[24px]"
        >
          <div className="flex flex-col items-center gap-4 px-5 py-5 text-center sm:flex-row sm:items-center sm:text-left">
            <TelegramAvatar
              color={profilePeerColor}
              size="xl"
              label={profileInitials}
              icon={profileInitials ? undefined : User}
              activeRing
              className="h-[72px] w-[72px] text-[24px] shadow-[0_10px_24px_-10px_rgba(0,0,0,0.28),inset_0_1px_0_rgba(255,255,255,0.28)]"
            />

            <div className="min-w-0 flex-1 space-y-1">
              <h2 className="truncate text-[18px] leading-snug font-semibold tracking-[-0.015em] text-text sm:text-[19px]">
                {adminDisplayName}
              </h2>

              <p className="flex flex-wrap items-center justify-center gap-x-2 gap-y-0.5 text-[13px] leading-[1.4] text-text-secondary sm:justify-start">
                {botHandle ? (
                  <span className="max-w-full truncate font-medium text-tg-link">
                    {botHandle}
                  </span>
                ) : null}
                {botHandle && session?.user_id != null ? (
                  <span aria-hidden="true" className="opacity-45">
                    ·
                  </span>
                ) : null}
                {session?.user_id != null ? (
                  <span className="font-mono text-[11.5px] tabular-nums">
                    ID {session.user_id}
                  </span>
                ) : null}
              </p>

              <div className="flex flex-wrap items-center justify-center gap-1.5 pt-1.5 sm:justify-start">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-success-soft px-2.5 py-0.5 text-[11.5px] leading-4 font-medium text-success-ink">
                  <span
                    aria-hidden="true"
                    className="h-1.5 w-1.5 rounded-full bg-success"
                  />
                  <span>{t("online")}</span>
                </span>

                <span className="inline-flex items-center gap-1 rounded-full bg-surface-2/75 px-2.5 py-0.5 text-[11.5px] leading-4 font-medium text-text-secondary dark:bg-white/[0.07]">
                  <ActiveThemeIcon className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span>{activeThemeMeta.label}</span>
                </span>

                <span className="inline-flex items-center gap-1 rounded-full bg-surface-2/75 px-2.5 py-0.5 text-[11.5px] leading-4 font-medium uppercase text-text-secondary dark:bg-white/[0.07]">
                  <Globe className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span>{language}</span>
                </span>

                {query.data ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-accent-soft px-2.5 py-0.5 text-[11.5px] leading-4 font-semibold text-tg-link tabular-nums">
                    <Radio className="h-3 w-3 shrink-0" aria-hidden="true" />
                    <span>{draftChannels.length}</span>
                  </span>
                ) : null}
              </div>
            </div>
          </div>
        </section>

        {/* Group 1: Appearance */}
        <section
          aria-labelledby="settings-appearance-heading"
          className="weba-glass-island overflow-hidden rounded-[24px]"
        >
          <h2
            id="settings-appearance-heading"
            className="px-4 pt-3.5 pb-1 text-[13px] font-semibold text-tg-link sm:px-5"
          >
            {appearanceTitle}
          </h2>

          <div className="px-2 pb-2">
            <div className="flex flex-col gap-2.5 rounded-[14px] px-3 py-2.5 transition-colors duration-150 hover:bg-hover/65 dark:hover:bg-white/[0.06] sm:flex-row sm:items-center sm:justify-between">
              <div className="flex min-w-0 items-center gap-3.5">
                <ActiveThemeIcon
                  className="h-5 w-5 shrink-0 text-text-secondary"
                  aria-hidden="true"
                />
                <div className="min-w-0">
                  <div className="text-[15px] leading-[1.35] font-medium text-text">
                    {t("theme")}
                  </div>
                  <div className="text-[13px] leading-[1.35] text-text-secondary">
                    {activeThemeMeta.label}
                  </div>
                </div>
              </div>

              <div
                role="radiogroup"
                aria-label={t("theme")}
                className="grid w-full max-w-full grid-cols-3 gap-1 rounded-full border border-border/50 bg-surface-2/65 p-1 dark:bg-white/[0.06] sm:inline-grid sm:w-auto"
              >
                {themeOptions.map((option) => {
                  const Icon = option.icon;
                  const isSelected = theme === option.value;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      role="radio"
                      aria-checked={isSelected}
                      onClick={() => setTheme(option.value)}
                      className={cn(
                        "tap-pressable inline-flex h-8 min-w-0 cursor-pointer items-center justify-center gap-1 rounded-full px-2 text-[12px] font-medium transition-colors duration-150 sm:gap-1.5 sm:px-3 sm:text-[13px]",
                        isSelected
                          ? "border border-border/50 bg-surface text-tg-link shadow-[0_1px_3px_rgba(0,0,0,0.08)] dark:border-white/15 dark:bg-white/14 dark:text-white"
                          : "border border-transparent text-text/75 hover:bg-hover/65 hover:text-text dark:hover:bg-white/[0.06]",
                      )}
                    >
                      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span className="truncate">{option.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </section>

        {/* Group 2: Language */}
        <section
          aria-labelledby="settings-language-heading"
          className="weba-glass-island overflow-hidden rounded-[24px]"
        >
          <h2
            id="settings-language-heading"
            className="px-4 pt-3.5 pb-1 text-[13px] font-semibold text-tg-link sm:px-5"
          >
            {t("language")}
          </h2>

          <div
            role="radiogroup"
            aria-label={t("language")}
            className="divide-y divide-border/50 px-2 pb-1.5"
          >
            {languageOptions.map(([code, label]) => {
              const isSelected = language === code;
              return (
                <div key={code} className="py-0.5 first:pt-0 last:pb-0">
                  <button
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    aria-label={label}
                    disabled={isUpdatingLanguage}
                    onClick={() => {
                      if (!isSelected) {
                        void setLanguage(code).catch(() => undefined);
                      }
                    }}
                    className="flex w-full cursor-pointer items-center justify-between gap-3 rounded-[14px] px-3 py-2.5 text-left transition-colors duration-150 hover:bg-hover/65 disabled:cursor-not-allowed disabled:opacity-50 dark:hover:bg-white/[0.06]"
                  >
                    <div className="flex min-w-0 items-center gap-3.5">
                      <Globe
                        className="h-5 w-5 shrink-0 text-text-secondary"
                        aria-hidden="true"
                      />
                      <div className="min-w-0">
                        <div className="text-[15px] leading-[1.35] font-medium text-text">
                          {label}
                        </div>
                        <div
                          aria-hidden="true"
                          className="text-[13px] leading-[1.35] text-text-secondary"
                        >
                          {code === "ru" ? "Русский интерфейс" : "English interface"}
                        </div>
                      </div>
                    </div>

                    <span
                      aria-hidden="true"
                      className={cn(
                        "inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-colors duration-150",
                        isSelected
                          ? "border-transparent bg-[#3390EC] text-white dark:bg-[#766AC8]"
                          : "border-border-strong bg-transparent",
                      )}
                    >
                      {isSelected ? (
                        <Check className="h-3.5 w-3.5" strokeWidth={2.5} />
                      ) : null}
                    </span>
                  </button>
                </div>
              );
            })}
          </div>
        </section>

        {/* Group 3: Monitored Source Channels */}
        <section aria-labelledby="settings-channels-heading">
          {query.isLoading ? (
            <LoadingState label={t("loading")} />
          ) : query.isError || !query.data ? (
            <ErrorState
              message={t("errorPrefix", {
                message: query.error?.message ?? t("unknown"),
              })}
              retryLabel={t("retry")}
              onRetry={() => void query.refetch()}
            />
          ) : (
            <div className="weba-glass-island overflow-hidden rounded-[24px]">
              {/* Slim Telegram section header */}
              <div className="flex items-center justify-between gap-2 px-4 pt-3.5 pb-1.5 sm:px-5">
                <div className="flex min-w-0 items-center gap-2">
                  <h2
                    id="settings-channels-heading"
                    className="truncate text-[13px] font-semibold text-tg-link"
                  >
                    {channelsSectionTitle}
                  </h2>
                  <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-accent-soft px-2 text-[11.5px] leading-none font-semibold text-tg-link tabular-nums">
                    {draftChannels.length}
                  </span>
                </div>

                <Button
                  variant="ghost"
                  size="sm"
                  disabled={query.isFetching}
                  onClick={() => void query.refetch()}
                >
                  <RefreshCw
                    className={cn(
                      "h-3.5 w-3.5",
                      query.isFetching && "animate-spin motion-reduce:animate-none",
                    )}
                    aria-hidden="true"
                  />
                  <span>{t("refresh")}</span>
                </Button>
              </div>

              {/* Telegram Web A rounded pill add input */}
              <div className="space-y-2.5 border-b border-border/50 px-4 pb-3.5 sm:px-5">
                <p className="text-[13px] leading-[1.4] text-text-secondary">
                  {t("sourceChannelsHint")}
                </p>

                <form
                  onSubmit={handleAddChannels}
                  className="flex min-w-0 items-center gap-2 rounded-full border border-border/50 bg-surface-2/65 py-1 pr-1 pl-3.5 transition-colors duration-150 focus-within:border-accent focus-within:bg-surface/85 dark:bg-white/[0.06] dark:focus-within:bg-white/[0.1]"
                >
                  <Radio
                    className="h-4 w-4 shrink-0 text-text-secondary"
                    aria-hidden="true"
                  />
                  <input
                    type="text"
                    value={channelInput}
                    onChange={(event) => setChannelInput(event.target.value)}
                    placeholder="@channel_name, -1001234567890"
                    aria-label={t("settingsCurrentList")}
                    disabled={!channelsWritable || saveMutation.isPending}
                    className="h-8 min-w-0 flex-1 bg-transparent font-mono text-[13px] text-text placeholder:text-text-secondary focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
                  />
                  <button
                    type="submit"
                    aria-label={t("confirm")}
                    disabled={
                      !channelsWritable ||
                      !channelInput.trim() ||
                      saveMutation.isPending
                    }
                    className="tap-pressable inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full bg-[#3390EC] text-white transition-[background-color,opacity] duration-150 hover:bg-[#2b79c6] disabled:cursor-not-allowed disabled:opacity-40 dark:bg-[#766AC8] dark:hover:bg-[#6a5eb8]"
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                  </button>
                </form>
              </div>

              {/* Monitored channels peer list */}
              {draftChannels.length > 0 ? (
                <ul className="divide-y divide-border/50 px-2 py-1">
                  {draftChannels.map((channel) => {
                    const isNumericId = /^-?\d+$/.test(channel);
                    return (
                      <li key={channel} className="py-0.5 first:pt-0 last:pb-0">
                        <div className="flex min-w-0 items-center gap-3 rounded-[14px] px-3 py-2.5 transition-colors duration-150 hover:bg-hover/65 dark:hover:bg-white/[0.06]">
                          <TelegramAvatar
                            icon={isNumericId ? Hash : Radio}
                            color={getDeterministicPeerColor(channel)}
                            size="md"
                            className="h-10 w-10"
                          />

                          <div className="min-w-0 flex-1">
                            <div className="truncate font-mono text-[15px] leading-[1.35] font-medium text-text">
                              {channel}
                            </div>
                            <div className="text-[13px] leading-[1.35] text-text-secondary">
                              {isNumericId ? chatIdSubtitleLabel : channelSubtitleLabel}
                            </div>
                          </div>

                          <button
                            type="button"
                            aria-label={`${t("remove")} ${channel}`}
                            disabled={!channelsWritable || saveMutation.isPending}
                            onClick={() => handleRemoveChannel(channel)}
                            className="tap-pressable inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-text-secondary transition-colors duration-150 hover:bg-danger-soft hover:text-danger-ink disabled:cursor-not-allowed disabled:opacity-45"
                          >
                            <X className="h-4 w-4" aria-hidden="true" />
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <div className="px-4 py-6 text-center text-[13px] text-text-secondary sm:px-5">
                  {t("settingsEmpty")}
                </div>
              )}

              {/* Config file metadata footer */}
              <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-border/50 bg-surface-2/30 px-4 py-3 dark:bg-white/[0.03] sm:px-5">
                <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2 text-[13px] text-text-secondary">
                  <FileCode2
                    className="h-4 w-4 shrink-0 text-text-secondary"
                    aria-hidden="true"
                  />
                  <span>{t("settingsConfigFile")}</span>
                  <code className="max-w-full truncate rounded-full border border-border/50 bg-surface/65 px-2.5 py-0.5 font-mono text-[11.5px] text-text dark:bg-white/[0.06]">
                    {query.data.config_path}
                  </code>
                </div>

                {!hasUnsavedChanges ? (
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={
                      !channelsWritable ||
                      !hasUnsavedChanges ||
                      saveMutation.isPending
                    }
                    onClick={() => saveMutation.mutate(draftChannels)}
                  >
                    <Save className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{t("save")}</span>
                  </Button>
                ) : null}
              </div>
            </div>
          )}
        </section>

        {/* Sticky Unsaved-Changes Floating Glass Bar */}
        {hasUnsavedChanges ? (
          <div
            role="status"
            className="weba-glass-island sticky bottom-[76px] z-20 flex flex-wrap items-center justify-between gap-3 rounded-[24px] px-4 py-3 sm:px-5 lg:bottom-4"
          >
            <div className="flex min-w-0 items-center gap-2.5 text-[13px] font-medium text-text tabular-nums">
              <span
                aria-hidden="true"
                className="h-2.5 w-2.5 shrink-0 rounded-full bg-[#3390EC] dark:bg-[#766AC8]"
              />
              <span className="truncate">
                {t("settingsCurrentList")}: {draftChannels.length}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="ghost"
                size="sm"
                disabled={saveMutation.isPending}
                onClick={() => setDraftChannels(savedChannels)}
              >
                {t("undo")}
              </Button>
              <Button
                variant="primary"
                size="sm"
                disabled={!channelsWritable || saveMutation.isPending}
                onClick={() => saveMutation.mutate(draftChannels)}
              >
                <Save className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{saveMutation.isPending ? t("loading") : t("save")}</span>
              </Button>
            </div>
          </div>
        ) : null}

        {/* Group 4: Expanded config.ini settings */}
        <ConfigSettingsSection />
      </div>
    </div>
  );
}

export default SettingsPage;
