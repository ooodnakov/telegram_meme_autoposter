import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  Database,
  Globe,
  Hash,
  Monitor,
  Moon,
  Plus,
  Radio,
  RefreshCw,
  RotateCcw,
  Save,
  Sun,
  X,
} from "lucide-react";
import { ConfigSettingsSection } from "@/components/settings/ConfigSettingsSection";
import { Button } from "@/components/ui/Button";
import { PageHeader } from "@/components/ui/PageHeader";
import { ErrorState, LoadingState } from "@/components/ui/PageState";
import {
  TelegramAvatar,
  type TelegramPeerColor,
} from "@/components/ui/TelegramAvatar";
import { api } from "@/lib/api";
import { tgToast } from "@/lib/telegram-toast";
import type { SupportedLanguage } from "@/lib/i18n";
import type { ThemePreference } from "@/lib/theme";
import { cn } from "@/lib/utils";
import { useSession } from "@/providers/SessionProvider";
import { useTheme } from "@/providers/ThemeProvider";

const CHANNEL_PEER_COLORS: readonly TelegramPeerColor[] = [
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
  return CHANNEL_PEER_COLORS[hash % CHANNEL_PEER_COLORS.length];
}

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
    mutationFn: (input: { selectedChats: string[]; persistToConfig?: boolean }) =>
      input.persistToConfig
        ? api.updateChannelSettings(input.selectedChats, true)
        : api.updateChannelSettings(input.selectedChats),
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
  const defaultChannels = query.data?.default_selected_chats ?? [];
  const hasUnsavedChanges =
    Boolean(query.data) && !areChannelListsEqual(draftChannels, savedChannels);
  const matchesDefaults =
    Boolean(query.data) && areChannelListsEqual(draftChannels, defaultChannels);

  const appearanceTitle = language === "ru" ? "Внешний вид" : "Appearance";
  const channelsSectionTitle =
    language === "ru" ? "Отслеживаемые каналы" : t("settingsCurrentList");
  const channelSubtitleLabel = t("telegramChannelBroadcast");
  const chatIdSubtitleLabel = language === "ru" ? "ID чата" : "Chat ID";

  const activeThemeMeta =
    themeOptions.find((option) => option.value === theme) ?? themeOptions[0];
  const activeThemeColor: TelegramPeerColor =
    theme === "dark" ? "indigo" : theme === "light" ? "amber" : "blue";

  return (
    <div>
      <PageHeader
        title={t("settings")}
        description={t("settingsSubtitle")}
        count={query.data ? draftChannels.length : undefined}
      />

      <div className="mx-auto max-w-3xl space-y-5 py-5">
        {/* Group 1: Appearance */}
        <section
          aria-labelledby="settings-appearance-heading"
          className="weba-glass-island overflow-hidden rounded-[24px]"
        >
          <div className="border-b border-border/60 px-4 py-3 sm:px-5">
            <h2
              id="settings-appearance-heading"
              className="text-[13.5px] font-semibold text-tg-link"
            >
              {appearanceTitle}
            </h2>
          </div>

          <div className="p-2">
            <div className="flex flex-col gap-3 rounded-[16px] px-2.5 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:px-3">
              <div className="flex min-w-0 items-center gap-3.5">
                <TelegramAvatar
                  icon={activeThemeMeta.icon}
                  color={activeThemeColor}
                  size="md"
                  className="h-10 w-10"
                />
                <div className="min-w-0">
                  <div className="text-[14.5px] font-medium text-text">
                    {t("theme")}
                  </div>
                  <div className="text-[12.5px] text-text-secondary">
                    {activeThemeMeta.label}
                  </div>
                </div>
              </div>

              <div
                role="radiogroup"
                aria-label={t("theme")}
                className="grid w-full max-w-full grid-cols-3 gap-1 rounded-full border border-border/60 bg-surface-2/65 p-1 dark:bg-white/[0.06] sm:inline-grid sm:w-auto"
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
                        "tap-pressable inline-flex h-8 min-w-0 cursor-pointer items-center justify-center gap-1 rounded-full px-2 text-[12px] font-medium transition-colors duration-150 sm:gap-1.5 sm:px-3 sm:text-[12.5px]",
                        isSelected
                          ? "border border-border/60 bg-surface text-tg-link shadow-[0_1px_3px_rgba(0,0,0,0.08)] dark:border-white/15 dark:bg-white/14 dark:text-white"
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
          <div className="border-b border-border/60 px-4 py-3 sm:px-5">
            <h2
              id="settings-language-heading"
              className="text-[13.5px] font-semibold text-tg-link"
            >
              {t("language")}
            </h2>
          </div>

          <div
            role="radiogroup"
            aria-label={t("language")}
            className="divide-y divide-border/60 px-2 py-1.5"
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
                    className="flex w-full cursor-pointer items-center justify-between gap-3 rounded-[16px] px-3 py-2.5 text-left transition-colors duration-150 hover:bg-hover/65 disabled:cursor-not-allowed disabled:opacity-50 dark:hover:bg-white/[0.06]"
                  >
                    <div className="flex min-w-0 items-center gap-3.5">
                      <TelegramAvatar
                        icon={Globe}
                        color={code === "ru" ? "sky" : "teal"}
                        size="md"
                        className="h-10 w-10"
                      />
                      <div className="min-w-0">
                        <div className="text-[14.5px] font-medium text-text">
                          {label}
                        </div>
                        <div
                          aria-hidden="true"
                          className="text-[12.5px] text-text-secondary"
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
                      {isSelected ? <Check className="h-3.5 w-3.5" strokeWidth={2.5} /> : null}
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
            <LoadingState
              label={t("loading")}
              className="weba-glass-island rounded-[24px] border-transparent"
            />
          ) : query.isError || !query.data ? (
            <ErrorState
              message={t("errorPrefix", {
                message: query.error?.message ?? t("unknown"),
              })}
              retryLabel={t("retry")}
              onRetry={() => void query.refetch()}
              className="weba-glass-island rounded-[24px] border-transparent"
            />
          ) : (
            <div className="weba-glass-island overflow-hidden rounded-[24px]">
              {/* Section header */}
              <div className="flex items-center justify-between gap-2 px-4 pt-3.5 pb-2 sm:px-5">
                <div className="flex min-w-0 items-center gap-2">
                  <h2
                    id="settings-channels-heading"
                    className="truncate text-[13.5px] font-semibold text-tg-link"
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
              <div className="space-y-2.5 border-b border-border/60 px-4 pb-4 sm:px-5">
                <p className="text-[12.5px] leading-5 text-text-secondary">
                  {t("sourceChannelsHint")}
                </p>

                <form
                  onSubmit={handleAddChannels}
                  className="flex items-center gap-2 rounded-full border border-border/60 bg-surface-2/65 py-1 pr-1 pl-3.5 transition-colors duration-150 focus-within:border-accent focus-within:bg-surface/85 dark:bg-white/[0.06] dark:focus-within:bg-white/[0.1]"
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
                    disabled={saveMutation.isPending}
                    className="h-8 min-w-0 flex-1 bg-transparent font-mono text-[13.5px] text-text placeholder:text-text-secondary focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
                  />
                  <button
                    type="submit"
                    aria-label={t("confirm")}
                    disabled={!channelInput.trim() || saveMutation.isPending}
                    className="tap-pressable inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full bg-[#3390EC] text-white transition-[background-color,opacity] duration-150 hover:bg-[#2b79c6] disabled:cursor-not-allowed disabled:opacity-40 dark:bg-[#766AC8] dark:hover:bg-[#6a5eb8]"
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                  </button>
                </form>
              </div>

              {/* Monitored channels peer list */}
              {draftChannels.length > 0 ? (
                <ul className="divide-y divide-border/60 px-2 py-1.5">
                  {draftChannels.map((channel) => {
                    const isNumericId = /^-?\d+$/.test(channel);
                    return (
                      <li key={channel} className="py-0.5 first:pt-0 last:pb-0">
                        <div className="flex items-center gap-3.5 rounded-[16px] px-3 py-2.5 transition-colors duration-150 hover:bg-hover/65 dark:hover:bg-white/[0.06]">
                          <TelegramAvatar
                            icon={isNumericId ? Hash : Radio}
                            color={getDeterministicPeerColor(channel)}
                            size="md"
                            className="h-10 w-10"
                          />

                          <div className="min-w-0 flex-1">
                            <div className="truncate font-mono text-[14px] font-medium text-text">
                              {channel}
                            </div>
                            <div className="text-[12.5px] leading-4 text-text-secondary">
                              {isNumericId ? chatIdSubtitleLabel : channelSubtitleLabel}
                            </div>
                          </div>

                          <button
                            type="button"
                            aria-label={`${t("remove")} ${channel}`}
                            disabled={saveMutation.isPending}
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
                <div className="px-4 py-7 text-center text-[13px] text-text-secondary sm:px-5">
                  {t("settingsEmpty")}
                </div>
              )}

              {/* Config defaults & Valkey key metadata footer */}
              <div className="space-y-3 border-t border-border/60 bg-surface-2/35 px-4 py-3.5 dark:bg-white/[0.03] sm:px-5">
                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <div className="flex min-w-0 flex-wrap items-center gap-2 text-[12.5px] text-text-secondary">
                    <TelegramAvatar
                      icon={Database}
                      color="slate"
                      size="xs"
                    />
                    <span>{t("settingsValkeyKey")}</span>
                    <code className="rounded-full border border-border/60 bg-surface/65 px-2.5 py-0.5 font-mono text-xs text-text dark:bg-white/[0.06]">
                      {query.data.valkey_key}
                    </code>
                  </div>

                  {!hasUnsavedChanges ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={matchesDefaults || saveMutation.isPending}
                        onClick={() => setDraftChannels(defaultChannels)}
                      >
                        <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{t("settingsResetDefaults")}</span>
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={matchesDefaults || saveMutation.isPending}
                        onClick={() =>
                          saveMutation.mutate({
                            selectedChats: draftChannels,
                            persistToConfig: true,
                          })
                        }
                      >
                        <Save className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{t("settingsSyncToConfig")}</span>
                      </Button>
                      <Button
                        variant="primary"
                        size="sm"
                        disabled={!hasUnsavedChanges || saveMutation.isPending}
                        onClick={() =>
                          saveMutation.mutate({ selectedChats: draftChannels })
                        }
                      >
                        <Save className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{t("save")}</span>
                      </Button>
                    </div>
                  ) : null}
                </div>

                {defaultChannels.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-1.5 text-[12px] text-text-secondary">
                    <span>{t("settingsDefaultList")}:</span>
                    {defaultChannels.map((channel) => (
                      <code
                        key={channel}
                        className="rounded-full border border-border/60 bg-surface/65 px-2.5 py-0.5 font-mono text-[11.5px] text-text-secondary dark:bg-white/[0.06]"
                      >
                        {channel}
                      </code>
                    ))}
                  </div>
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
            <div className="flex items-center gap-2.5 text-[13px] font-medium text-text tabular-nums">
              <span
                aria-hidden="true"
                className="h-2.5 w-2.5 shrink-0 rounded-full bg-[#3390EC] dark:bg-[#766AC8]"
              />
              <span>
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
                variant="outline"
                size="sm"
                disabled={matchesDefaults || saveMutation.isPending}
                onClick={() => setDraftChannels(defaultChannels)}
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t("settingsResetDefaults")}</span>
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={saveMutation.isPending}
                onClick={() =>
                  saveMutation.mutate({
                    selectedChats: draftChannels,
                    persistToConfig: true,
                  })
                }
              >
                <Save className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t("settingsSyncToConfig")}</span>
              </Button>
              <Button
                variant="primary"
                size="sm"
                disabled={saveMutation.isPending}
                onClick={() =>
                  saveMutation.mutate({ selectedChats: draftChannels })
                }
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
