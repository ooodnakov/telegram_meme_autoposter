import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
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
import { toast } from "sonner";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { PageHeader } from "@/components/ui/PageHeader";
import { ErrorState, LoadingState } from "@/components/ui/PageState";
import { api } from "@/lib/api";
import type { SupportedLanguage } from "@/lib/i18n";
import type { ThemePreference } from "@/lib/theme";
import { cn } from "@/lib/utils";
import { useSession } from "@/providers/SessionProvider";
import { useTheme } from "@/providers/ThemeProvider";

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
      toast.success(t("settingsSaveSuccess"), {
        description: t("settingsSavedCount", {
          count: payload.selected_chats.length,
        }),
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["channel-settings"] }),
        queryClient.invalidateQueries({ queryKey: ["events"] }),
      ]);
    },
    onError: (error: Error) => toast.error(error.message),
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

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <PageHeader title={t("settings")} description={t("settingsSubtitle")} />

      {/* Section 1: Appearance & Language */}
      <section className="space-y-2.5">
        <h2 className="px-1 text-sm font-semibold text-text">
          {t("actionsGroup")}
        </h2>

        <Card className="divide-y divide-border overflow-hidden">
          {/* Theme selector row */}
          <div className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
            <div className="min-w-0">
              <div className="text-sm font-medium text-text">{t("theme")}</div>
            </div>

            <div
              role="radiogroup"
              aria-label={t("theme")}
              className="inline-grid grid-cols-3 gap-1 rounded-[10px] bg-surface-2 p-1"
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
                      "tap-pressable inline-flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-[8px] px-3 text-xs font-medium transition-[background-color,color,border-color] duration-150",
                      isSelected
                        ? "border border-border-strong bg-surface text-text"
                        : "border border-transparent text-text-secondary hover:text-text",
                    )}
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0" />
                    <span>{option.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Language selector row */}
          <div className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
            <div className="min-w-0">
              <div className="text-sm font-medium text-text">
                {t("language")}
              </div>
            </div>

            <div
              role="radiogroup"
              aria-label={t("language")}
              className="inline-grid grid-cols-2 gap-1 rounded-[10px] bg-surface-2 p-1"
            >
              {languageOptions.map(([code, label]) => {
                const isSelected = language === code;
                return (
                  <button
                    key={code}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    disabled={isUpdatingLanguage}
                    onClick={() => {
                      if (!isSelected) {
                        void setLanguage(code).catch(() => undefined);
                      }
                    }}
                    className={cn(
                      "tap-pressable inline-flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-[8px] px-3.5 text-xs font-medium transition-[background-color,color,border-color] duration-150 disabled:cursor-not-allowed disabled:opacity-50",
                      isSelected
                        ? "border border-border-strong bg-surface text-text"
                        : "border border-transparent text-text-secondary hover:text-text",
                    )}
                  >
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </Card>
      </section>

      {/* Section 2: Monitored Source Channels */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between gap-2 px-1">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold text-text">
              {t("settingsCurrentList")}
            </h2>
            {query.data ? (
              <Badge variant="muted" className="tabular-nums">
                {draftChannels.length}
              </Badge>
            ) : null}
          </div>

          {query.data ? (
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
              />
              <span>{t("refresh")}</span>
            </Button>
          ) : null}
        </div>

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
          <Card className="divide-y divide-border overflow-hidden">
            {/* Inline add input */}
            <div className="space-y-3 p-4 sm:p-5">
              <p className="text-xs leading-5 text-text-secondary">
                {t("sourceChannelsHint")}
              </p>

              <form
                onSubmit={handleAddChannels}
                className="flex flex-col gap-2 sm:flex-row sm:items-center"
              >
                <Input
                  value={channelInput}
                  onChange={(event) => setChannelInput(event.target.value)}
                  placeholder="@channel_name, -1001234567890"
                  aria-label={t("settingsCurrentList")}
                  disabled={saveMutation.isPending}
                  className="font-mono sm:flex-1"
                />
                <Button
                  type="submit"
                  variant="secondary"
                  size="icon"
                  aria-label={t("confirm")}
                  disabled={
                    !channelInput.trim() || saveMutation.isPending
                  }
                >
                  <Plus className="h-4 w-4" />
                </Button>
              </form>

              {/* Channel chips */}
              {draftChannels.length > 0 ? (
                <div className="flex flex-wrap gap-2 pt-1">
                  {draftChannels.map((channel) => {
                    const isNumericId = /^-?\d+$/.test(channel);
                    return (
                      <span
                        key={channel}
                        className="inline-flex items-center gap-1.5 rounded-[10px] border border-border bg-surface-2 py-1 pr-1.5 pl-2.5 font-mono text-xs text-text"
                      >
                        {isNumericId ? (
                          <Hash className="h-3.5 w-3.5 shrink-0 text-text-secondary" />
                        ) : (
                          <Radio className="h-3.5 w-3.5 shrink-0 text-accent" />
                        )}
                        <span>{channel}</span>
                        <button
                          type="button"
                          aria-label={`${t("remove")} ${channel}`}
                          disabled={saveMutation.isPending}
                          onClick={() => handleRemoveChannel(channel)}
                          className="tap-pressable inline-flex h-5 w-5 cursor-pointer items-center justify-center rounded-[6px] text-text-secondary hover:bg-hover hover:text-text disabled:cursor-not-allowed disabled:opacity-45"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </span>
                    );
                  })}
                </div>
              ) : (
                <p className="pt-1 text-xs text-text-secondary">
                  {t("settingsEmpty")}
                </p>
              )}
            </div>

            {/* Unsaved changes banner */}
            {hasUnsavedChanges ? (
              <div
                role="status"
                className="flex flex-wrap items-center justify-between gap-3 bg-accent-soft px-4 py-3 sm:px-5"
              >
                <div className="flex items-center gap-2 text-xs font-medium text-text tabular-nums">
                  <span
                    aria-hidden="true"
                    className="h-2 w-2 shrink-0 rounded-full bg-accent"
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
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>{t("settingsResetDefaults")}</span>
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={saveMutation.isPending}
                    onClick={() => saveMutation.mutate(draftChannels)}
                  >
                    <Save className="h-3.5 w-3.5" />
                    <span>
                      {saveMutation.isPending ? t("loading") : t("save")}
                    </span>
                  </Button>
                </div>
              </div>
            ) : null}

            {/* Config defaults & Valkey key metadata footer */}
            <div className="flex flex-col gap-3 px-4 py-3.5 sm:px-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 text-xs text-text-secondary">
                  <span>{t("settingsValkeyKey")}</span>
                  <code className="rounded-[6px] bg-surface-2 px-2 py-0.5 font-mono text-xs text-text">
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
                      <RotateCcw className="h-3.5 w-3.5" />
                      <span>{t("settingsResetDefaults")}</span>
                    </Button>
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={!hasUnsavedChanges || saveMutation.isPending}
                      onClick={() => saveMutation.mutate(draftChannels)}
                    >
                      <Save className="h-3.5 w-3.5" />
                      <span>{t("save")}</span>
                    </Button>
                  </div>
                ) : null}
              </div>

              {defaultChannels.length > 0 ? (
                <div className="flex flex-wrap items-center gap-1.5 text-xs text-text-secondary">
                  <span>{t("settingsDefaultList")}:</span>
                  {defaultChannels.map((channel) => (
                    <code
                      key={channel}
                      className="rounded-[6px] bg-surface-2 px-2 py-0.5 font-mono text-[11px] text-text-secondary"
                    >
                      {channel}
                    </code>
                  ))}
                </div>
              ) : null}
            </div>
          </Card>
        )}
      </section>
    </div>
  );
}

export default SettingsPage;
