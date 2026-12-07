import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  BarChart3,
  Bot,
  Clock,
  FileCode2,
  Film,
  Gauge,
  Image as ImageIcon,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  ScanText,
  Send,
  Shield,
  Sparkles,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { ErrorState, LoadingState } from "@/components/ui/PageState";
import { Switch } from "@/components/ui/Switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/Tabs";
import {
  TelegramAvatar,
  type TelegramPeerColor,
} from "@/components/ui/TelegramAvatar";
import {
  api,
  type ConfigSettingsPayload,
  type ConfigSettingsUpdatePayload,
  type EditableAppConfig,
} from "@/lib/api";
import { tgToast } from "@/lib/telegram-toast";
import { cn } from "@/lib/utils";
import { useSession } from "@/providers/SessionProvider";

type ConfigTab = "publishing" | "schedule" | "media" | "watermarks";

function cloneConfig(cfg: EditableAppConfig): EditableAppConfig {
  return {
    telegram: { target_channels: [...cfg.telegram.target_channels] },
    chats: {
      selected_chats: [...cfg.chats.selected_chats],
      luba_chat: cfg.chats.luba_chat,
    },
    bot: {
      admin_ids: [...cfg.bot.admin_ids],
      prompt_target_channel: cfg.bot.prompt_target_channel,
    },
    schedule: { ...cfg.schedule },
    analytics: { ...cfg.analytics },
    trash: { ...cfg.trash },
    rate_limit: { ...cfg.rate_limit },
    branding: { ...cfg.branding },
    caption: { ...cfg.caption },
    gemini: { ...cfg.gemini },
    ocr: { ...cfg.ocr },
    watermark_image: { ...cfg.watermark_image },
    watermark_video: { ...cfg.watermark_video },
    i18n: { ...cfg.i18n },
    timezone: cfg.timezone,
  };
}

function areArraysEqual<T>(left: readonly T[], right: readonly T[]): boolean {
  if (left.length !== right.length) {
    return false;
  }
  return left.every((item, idx) => item === right[idx]);
}

function normalizeTokens(raw: string): string[] {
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

function formatHour(hour: number): string {
  const clamped = Math.max(0, Math.min(23, Math.round(hour)));
  return `${String(clamped).padStart(2, "0")}:00`;
}

function buildConfigPatch(
  base: EditableAppConfig,
  draft: EditableAppConfig,
  geminiKeyDraft: string,
  clearGeminiKey: boolean,
): { patch: ConfigSettingsUpdatePayload; changedCount: number } {
  const patch: ConfigSettingsUpdatePayload = {};
  let changedCount = 0;

  if (!areArraysEqual(base.telegram.target_channels, draft.telegram.target_channels)) {
    patch.telegram = { target_channels: draft.telegram.target_channels };
    changedCount += 1;
  }

  if (draft.chats.luba_chat.trim() !== base.chats.luba_chat.trim()) {
    patch.chats = { ...(patch.chats ?? {}), luba_chat: draft.chats.luba_chat.trim() };
    changedCount += 1;
  }

  if (!areArraysEqual(base.bot.admin_ids, draft.bot.admin_ids)) {
    patch.bot = { ...(patch.bot ?? {}), admin_ids: draft.bot.admin_ids };
    changedCount += 1;
  }
  if (draft.bot.prompt_target_channel !== base.bot.prompt_target_channel) {
    patch.bot = {
      ...(patch.bot ?? {}),
      prompt_target_channel: draft.bot.prompt_target_channel,
    };
    changedCount += 1;
  }

  if (draft.schedule.quiet_hours_start !== base.schedule.quiet_hours_start) {
    patch.schedule = {
      ...(patch.schedule ?? {}),
      quiet_hours_start: draft.schedule.quiet_hours_start,
    };
    changedCount += 1;
  }
  if (draft.schedule.quiet_hours_end !== base.schedule.quiet_hours_end) {
    patch.schedule = {
      ...(patch.schedule ?? {}),
      quiet_hours_end: draft.schedule.quiet_hours_end,
    };
    changedCount += 1;
  }

  if (draft.analytics.enabled !== base.analytics.enabled) {
    patch.analytics = {
      ...(patch.analytics ?? {}),
      enabled: draft.analytics.enabled,
    };
    changedCount += 1;
  }
  if (
    draft.analytics.refresh_interval_minutes !==
    base.analytics.refresh_interval_minutes
  ) {
    patch.analytics = {
      ...(patch.analytics ?? {}),
      refresh_interval_minutes: draft.analytics.refresh_interval_minutes,
    };
    changedCount += 1;
  }

  if (draft.trash.retention_hours !== base.trash.retention_hours) {
    patch.trash = { retention_hours: draft.trash.retention_hours };
    changedCount += 1;
  }

  if (draft.rate_limit.rate !== base.rate_limit.rate) {
    patch.rate_limit = {
      ...(patch.rate_limit ?? {}),
      rate: draft.rate_limit.rate,
    };
    changedCount += 1;
  }
  if (draft.rate_limit.capacity !== base.rate_limit.capacity) {
    patch.rate_limit = {
      ...(patch.rate_limit ?? {}),
      capacity: draft.rate_limit.capacity,
    };
    changedCount += 1;
  }

  if (draft.branding.attribution.trim() !== base.branding.attribution.trim()) {
    patch.branding = {
      ...(patch.branding ?? {}),
      attribution: draft.branding.attribution.trim(),
    };
    changedCount += 1;
  }
  if (
    draft.branding.suggestion_caption.trim() !==
    base.branding.suggestion_caption.trim()
  ) {
    patch.branding = {
      ...(patch.branding ?? {}),
      suggestion_caption: draft.branding.suggestion_caption.trim(),
    };
    changedCount += 1;
  }

  if (draft.caption.enabled !== base.caption.enabled) {
    patch.caption = { ...(patch.caption ?? {}), enabled: draft.caption.enabled };
    changedCount += 1;
  }
  if (draft.caption.target_lang.trim() !== base.caption.target_lang.trim()) {
    patch.caption = {
      ...(patch.caption ?? {}),
      target_lang: draft.caption.target_lang.trim(),
    };
    changedCount += 1;
  }

  if (draft.gemini.model.trim() !== base.gemini.model.trim()) {
    patch.gemini = { ...(patch.gemini ?? {}), model: draft.gemini.model.trim() };
    changedCount += 1;
  }
  if (clearGeminiKey) {
    patch.gemini = { ...(patch.gemini ?? {}), api_key: "" };
    changedCount += 1;
  } else if (geminiKeyDraft.trim() !== "") {
    patch.gemini = { ...(patch.gemini ?? {}), api_key: geminiKeyDraft.trim() };
    changedCount += 1;
  }

  if (draft.ocr.enabled !== base.ocr.enabled) {
    patch.ocr = { ...(patch.ocr ?? {}), enabled: draft.ocr.enabled };
    changedCount += 1;
  }
  if (draft.ocr.languages.trim() !== base.ocr.languages.trim()) {
    patch.ocr = { ...(patch.ocr ?? {}), languages: draft.ocr.languages.trim() };
    changedCount += 1;
  }

  if (draft.watermark_image.path.trim() !== base.watermark_image.path.trim()) {
    patch.watermark_image = {
      ...(patch.watermark_image ?? {}),
      path: draft.watermark_image.path.trim(),
    };
    changedCount += 1;
  }
  if (draft.watermark_image.size_ratio !== base.watermark_image.size_ratio) {
    patch.watermark_image = {
      ...(patch.watermark_image ?? {}),
      size_ratio: draft.watermark_image.size_ratio,
    };
    changedCount += 1;
  }
  if (draft.watermark_image.opacity !== base.watermark_image.opacity) {
    patch.watermark_image = {
      ...(patch.watermark_image ?? {}),
      opacity: draft.watermark_image.opacity,
    };
    changedCount += 1;
  }

  if (draft.watermark_video.path.trim() !== base.watermark_video.path.trim()) {
    patch.watermark_video = {
      ...(patch.watermark_video ?? {}),
      path: draft.watermark_video.path.trim(),
    };
    changedCount += 1;
  }
  if (
    draft.watermark_video.min_size_percent !==
    base.watermark_video.min_size_percent
  ) {
    patch.watermark_video = {
      ...(patch.watermark_video ?? {}),
      min_size_percent: draft.watermark_video.min_size_percent,
    };
    changedCount += 1;
  }
  if (
    draft.watermark_video.max_size_percent !==
    base.watermark_video.max_size_percent
  ) {
    patch.watermark_video = {
      ...(patch.watermark_video ?? {}),
      max_size_percent: draft.watermark_video.max_size_percent,
    };
    changedCount += 1;
  }
  if (draft.watermark_video.min_speed !== base.watermark_video.min_speed) {
    patch.watermark_video = {
      ...(patch.watermark_video ?? {}),
      min_speed: draft.watermark_video.min_speed,
    };
    changedCount += 1;
  }
  if (draft.watermark_video.max_speed !== base.watermark_video.max_speed) {
    patch.watermark_video = {
      ...(patch.watermark_video ?? {}),
      max_speed: draft.watermark_video.max_speed,
    };
    changedCount += 1;
  }

  if (draft.i18n.default !== base.i18n.default) {
    patch.i18n = { default: draft.i18n.default };
    changedCount += 1;
  }

  return { patch, changedCount };
}

function EnvOverrideBadge({
  envName,
  label,
}: {
  envName?: string;
  label: string;
}) {
  if (!envName) {
    return null;
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-warning-soft px-2 py-0.5 font-mono text-[11px] font-semibold text-warning-ink">
      <Lock className="h-3 w-3 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}

function SettingCard({
  icon,
  color,
  title,
  subtitle,
  badge,
  children,
}: {
  icon: typeof Bot;
  color: TelegramPeerColor;
  title: string;
  subtitle?: string;
  badge?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="weba-glass-island overflow-hidden rounded-[24px]">
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-border/60 px-4 py-3.5 sm:px-5">
        <div className="flex min-w-0 items-center gap-3">
          <TelegramAvatar icon={icon} color={color} size="sm" className="h-9 w-9" />
          <div className="min-w-0">
            <h3 className="truncate text-[14.5px] font-semibold text-text">
              {title}
            </h3>
            {subtitle ? (
              <p className="mt-0.5 text-[12px] leading-4 text-text-secondary">
                {subtitle}
              </p>
            ) : null}
          </div>
        </div>
        {badge}
      </div>
      <div className="divide-y divide-border/60 px-4 sm:px-5">{children}</div>
    </div>
  );
}

function SettingRow({
  label,
  hint,
  envName,
  envBadgeText,
  control,
  stacked = false,
}: {
  label: string;
  hint?: string;
  envName?: string;
  envBadgeText?: string;
  control: ReactNode;
  stacked?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex gap-3 py-3.5",
        stacked
          ? "flex-col"
          : "flex-col sm:flex-row sm:items-center sm:justify-between",
      )}
    >
      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[14px] font-medium text-text">{label}</span>
          {envName && envBadgeText ? (
            <EnvOverrideBadge envName={envName} label={envBadgeText} />
          ) : null}
        </div>
        {hint ? (
          <p className="text-[12.5px] leading-5 text-text-secondary">{hint}</p>
        ) : null}
      </div>
      <div className={cn("min-w-0", !stacked && "sm:w-64 sm:shrink-0")}>
        {control}
      </div>
    </div>
  );
}

export function ConfigSettingsSection() {
  const queryClient = useQueryClient();
  const { session, t } = useSession();

  const [activeTab, setActiveTab] = useState<ConfigTab>("publishing");
  const [draft, setDraft] = useState<EditableAppConfig | null>(null);
  const [targetChannelInput, setTargetChannelInput] = useState("");
  const [adminIdInput, setAdminIdInput] = useState("");
  const [geminiKeyDraft, setGeminiKeyDraft] = useState("");
  const [clearGeminiKey, setClearGeminiKey] = useState(false);

  const syncedSnapshotRef = useRef<string | null>(null);

  const query = useQuery<ConfigSettingsPayload | undefined>({
    queryKey: ["config-settings"],
    queryFn: () => api.getConfigSettings(),
  });

  useEffect(() => {
    const serverConfig = query.data?.config;
    if (!serverConfig) {
      return;
    }
    const serialized = JSON.stringify(serverConfig);
    if (syncedSnapshotRef.current !== serialized) {
      syncedSnapshotRef.current = serialized;
      setDraft(cloneConfig(serverConfig));
      setGeminiKeyDraft("");
      setClearGeminiKey(false);
    }
  }, [query.data]);

  const saveMutation = useMutation({
    mutationFn: (payload: ConfigSettingsUpdatePayload) =>
      api.updateConfigSettings(payload),
    onSuccess: async (payload) => {
      syncedSnapshotRef.current = JSON.stringify(payload.config);
      setDraft(cloneConfig(payload.config));
      setGeminiKeyDraft("");
      setClearGeminiKey(false);
      tgToast.success(t("configSaveSuccess"), {
        description:
          payload.updated_sections && payload.updated_sections.length > 0
            ? t("configSaveSections", {
                sections: payload.updated_sections.join(", "),
              })
            : undefined,
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["config-settings"] }),
        queryClient.invalidateQueries({ queryKey: ["channel-settings"] }),
        queryClient.invalidateQueries({ queryKey: ["events"] }),
        queryClient.invalidateQueries({ queryKey: ["session"] }),
      ]);
    },
    onError: (error: Error) => tgToast.error(error.message),
  });

  const serverConfig = query.data?.config;
  const envOverrides = query.data?.env_overrides ?? {};
  const writable = query.data?.writable ?? false;
  const currentUserId = session?.user_id ?? null;

  const { patch, changedCount } = useMemo(() => {
    if (!serverConfig || !draft) {
      return { patch: {} as ConfigSettingsUpdatePayload, changedCount: 0 };
    }
    return buildConfigPatch(serverConfig, draft, geminiKeyDraft, clearGeminiKey);
  }, [serverConfig, draft, geminiKeyDraft, clearGeminiKey]);

  const isFieldLocked = (fieldKey: string) =>
    !writable || Boolean(envOverrides[fieldKey]) || saveMutation.isPending;

  const handleAddTargetChannels = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!draft) {
      return;
    }
    const incoming = normalizeTokens(targetChannelInput);
    if (incoming.length === 0) {
      return;
    }
    setDraft((current) => {
      if (!current) {
        return current;
      }
      const existing = new Set(current.telegram.target_channels);
      const next = [...current.telegram.target_channels];
      for (const ch of incoming) {
        if (!existing.has(ch)) {
          existing.add(ch);
          next.push(ch);
        }
      }
      return { ...current, telegram: { ...current.telegram, target_channels: next } };
    });
    setTargetChannelInput("");
  };

  const handleAddAdminId = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!draft) {
      return;
    }
    const parsedIds = normalizeTokens(adminIdInput)
      .map((token) => Number(token))
      .filter((num) => Number.isSafeInteger(num) && num > 0);
    if (parsedIds.length === 0) {
      return;
    }
    setDraft((current) => {
      if (!current) {
        return current;
      }
      const existing = new Set(current.bot.admin_ids);
      const next = [...current.bot.admin_ids];
      for (const uid of parsedIds) {
        if (!existing.has(uid)) {
          existing.add(uid);
          next.push(uid);
        }
      }
      return { ...current, bot: { ...current.bot, admin_ids: next } };
    });
    setAdminIdInput("");
  };

  const handleDiscard = () => {
    if (!serverConfig) {
      return;
    }
    setDraft(cloneConfig(serverConfig));
    setGeminiKeyDraft("");
    setClearGeminiKey(false);
  };

  if (query.isLoading) {
    return (
      <section aria-labelledby="settings-config-heading">
        <LoadingState label={t("loading")} />
      </section>
    );
  }

  if (query.isError) {
    return (
      <section aria-labelledby="settings-config-heading">
        <ErrorState
          message={t("errorPrefix", {
            message: query.error?.message ?? t("unknown"),
          })}
          retryLabel={t("retry")}
          onRetry={() => void query.refetch()}
        />
      </section>
    );
  }

  if (!query.data || !draft) {
    return null;
  }

  const activeEnvEntries = Object.entries(envOverrides).filter(
    ([fieldKey]) =>
      fieldKey.startsWith("telegram.target_channels") ||
      fieldKey.startsWith("chats.") ||
      fieldKey.startsWith("bot.admin_ids") ||
      fieldKey.startsWith("bot.prompt_target_channel") ||
      fieldKey.startsWith("schedule.") ||
      fieldKey.startsWith("analytics.") ||
      fieldKey.startsWith("trash.") ||
      fieldKey.startsWith("rate_limit.") ||
      fieldKey.startsWith("branding.") ||
      fieldKey.startsWith("caption.") ||
      fieldKey.startsWith("gemini.") ||
      fieldKey.startsWith("ocr.") ||
      fieldKey.startsWith("watermark_") ||
      fieldKey.startsWith("i18n.default") ||
      fieldKey === "timezone",
  );

  return (
    <section
      aria-labelledby="settings-config-heading"
      data-testid="config-settings-section"
      className="space-y-4"
    >
      {/* Overview & File Status Island */}
      <div className="weba-glass-island overflow-hidden rounded-[24px]">
        <div className="flex flex-wrap items-start justify-between gap-3 px-4 py-4 sm:px-5">
          <div className="flex min-w-0 flex-1 items-start gap-3.5">
            <TelegramAvatar
              icon={FileCode2}
              color="violet"
              size="md"
              className="h-10 w-10 shrink-0"
            />
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2
                  id="settings-config-heading"
                  className="text-[15px] font-semibold text-text"
                >
                  {t("configSectionTitle")}
                </h2>
                <span
                  data-testid="config-writable-badge"
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold",
                    writable
                      ? "bg-success-soft text-success-ink"
                      : "bg-warning-soft text-warning-ink",
                  )}
                >
                  {writable ? t("configWritable") : t("configReadOnly")}
                </span>
              </div>
              <p className="text-[12.5px] leading-5 text-text-secondary">
                {t("configSectionSubtitle")}
              </p>
              <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[12px] text-text-secondary">
                <code className="rounded-full border border-border/60 bg-surface/65 px-2.5 py-0.5 font-mono text-[11.5px] text-text dark:bg-white/[0.06]">
                  {query.data.config_path}
                </code>
                <span className="rounded-full bg-surface-2/80 px-2.5 py-0.5 font-mono text-[11.5px] text-text-secondary dark:bg-white/[0.07]">
                  TZ: {draft.timezone}
                </span>
              </div>
            </div>
          </div>

          <Button
            type="button"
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

        {!writable ? (
          <div
            role="alert"
            className="flex items-start gap-2.5 border-t border-warning-ink/20 bg-warning-soft/80 px-4 py-3 text-[12.5px] leading-5 text-warning-ink sm:px-5"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <div className="min-w-0 space-y-0.5">
              <p className="font-medium">{t("configReadOnlyHint")}</p>
              {query.data.writable_error ? (
                <p className="font-mono text-[11.5px] opacity-85">
                  {query.data.writable_error}
                </p>
              ) : null}
            </div>
          </div>
        ) : null}

        {activeEnvEntries.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5 border-t border-border/60 bg-surface-2/35 px-4 py-2.5 text-[12px] text-text-secondary dark:bg-white/[0.03] sm:px-5">
            <span>{t("configEnvOverridesNotice")}</span>
            {activeEnvEntries.map(([fieldKey, envVar]) => (
              <code
                key={fieldKey}
                className="rounded-full bg-warning-soft px-2 py-0.5 font-mono text-[11px] font-medium text-warning-ink"
              >
                {envVar}
              </code>
            ))}
          </div>
        ) : null}
      </div>

      {/* Category Tabs (single-layer floating Liquid Glass pill) */}
      <Tabs
        value={activeTab}
        onValueChange={(value) => setActiveTab(value as ConfigTab)}
      >
        <div className="flex justify-start overflow-x-auto pb-0.5">
          <TabsList glass className="max-w-full overflow-x-auto p-1">
            <TabsTrigger value="publishing" className="rounded-full text-[13px]">
              <Send className="h-3.5 w-3.5 shrink-0" />
              <span>{t("configTabPublishing")}</span>
            </TabsTrigger>
            <TabsTrigger value="schedule" className="rounded-full text-[13px]">
              <Clock className="h-3.5 w-3.5 shrink-0" />
              <span>{t("configTabSchedule")}</span>
            </TabsTrigger>
            <TabsTrigger value="media" className="rounded-full text-[13px]">
              <Sparkles className="h-3.5 w-3.5 shrink-0" />
              <span>{t("configTabMediaAi")}</span>
            </TabsTrigger>
            <TabsTrigger value="watermarks" className="rounded-full text-[13px]">
              <ImageIcon className="h-3.5 w-3.5 shrink-0" />
              <span>{t("configTabWatermarks")}</span>
            </TabsTrigger>
          </TabsList>
        </div>

        {/* Tab 1: Publishing, Bot & Admins */}
        <TabsContent value="publishing" className="mt-3.5 space-y-4">
          <SettingCard
            icon={Send}
            color="blue"
            title={t("configTargetChannels")}
            subtitle={t("configTargetChannelsHint")}
            badge={
              <EnvOverrideBadge
                envName={envOverrides["telegram.target_channels"]}
                label={t("configEnvBadge", {
                  name: envOverrides["telegram.target_channels"] ?? "",
                })}
              />
            }
          >
            <div className="space-y-3 py-3.5">
              <form
                onSubmit={handleAddTargetChannels}
                className="flex items-center gap-2 rounded-full border border-border/60 bg-surface-2/65 py-1 pr-1 pl-3.5 transition-colors duration-150 focus-within:border-accent focus-within:bg-surface/85 dark:bg-white/[0.06]"
              >
                <input
                  type="text"
                  value={targetChannelInput}
                  onChange={(event) => setTargetChannelInput(event.target.value)}
                  placeholder="@target_channel, -1001234567890"
                  aria-label={t("configTargetChannels")}
                  disabled={isFieldLocked("telegram.target_channels")}
                  className="h-8 min-w-0 flex-1 bg-transparent font-mono text-[13.5px] text-text placeholder:text-text-secondary focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
                />
                <button
                  type="submit"
                  aria-label={t("confirm")}
                  disabled={
                    !targetChannelInput.trim() ||
                    isFieldLocked("telegram.target_channels")
                  }
                  className="tap-pressable inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full bg-[#3390EC] text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-[#766AC8]"
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                </button>
              </form>

              <div className="flex flex-wrap gap-2">
                {draft.telegram.target_channels.map((channel) => (
                  <span
                    key={channel}
                    className="inline-flex items-center gap-1.5 rounded-full border border-border/60 bg-surface/75 py-1 pr-1.5 pl-3 font-mono text-[12.5px] text-text dark:bg-white/[0.08]"
                  >
                    <span>{channel}</span>
                    <button
                      type="button"
                      aria-label={`${t("remove")} ${channel}`}
                      disabled={
                        isFieldLocked("telegram.target_channels") ||
                        draft.telegram.target_channels.length <= 1
                      }
                      onClick={() =>
                        setDraft((current) =>
                          current
                            ? {
                                ...current,
                                telegram: {
                                  ...current.telegram,
                                  target_channels:
                                    current.telegram.target_channels.filter(
                                      (item) => item !== channel,
                                    ),
                                },
                              }
                            : current,
                        )
                      }
                      className="inline-flex h-5 w-5 cursor-pointer items-center justify-center rounded-full text-text-secondary transition-colors hover:bg-danger-soft hover:text-danger-ink disabled:cursor-not-allowed disabled:opacity-35"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </span>
                ))}
              </div>
            </div>

            <SettingRow
              label={t("configLubaChat")}
              hint={t("configLubaChatHint")}
              envName={envOverrides["chats.luba_chat"]}
              envBadgeText={t("configEnvBadge", {
                name: envOverrides["chats.luba_chat"] ?? "",
              })}
              control={
                <Input
                  value={draft.chats.luba_chat}
                  aria-label={t("configLubaChat")}
                  disabled={isFieldLocked("chats.luba_chat")}
                  onChange={(event) =>
                    setDraft((current) =>
                      current
                        ? {
                            ...current,
                            chats: {
                              ...current.chats,
                              luba_chat: event.target.value,
                            },
                          }
                        : current,
                    )
                  }
                  className="font-mono text-[13px]"
                />
              }
            />

            <SettingRow
              label={t("configPromptTargetChannel")}
              hint={t("configPromptTargetChannelHint")}
              envName={envOverrides["bot.prompt_target_channel"]}
              envBadgeText={t("configEnvBadge", {
                name: envOverrides["bot.prompt_target_channel"] ?? "",
              })}
              control={
                <div className="flex sm:justify-end">
                  <Switch
                    checked={draft.bot.prompt_target_channel}
                    disabled={isFieldLocked("bot.prompt_target_channel")}
                    aria-label={t("configPromptTargetChannel")}
                    onCheckedChange={(checked) =>
                      setDraft((current) =>
                        current
                          ? {
                              ...current,
                              bot: {
                                ...current.bot,
                                prompt_target_channel: checked,
                              },
                            }
                          : current,
                      )
                    }
                  />
                </div>
              }
            />

            <SettingRow
              label={t("configDefaultBotLang")}
              hint={t("configDefaultBotLangHint")}
              envName={envOverrides["i18n.default"]}
              envBadgeText={t("configEnvBadge", {
                name: envOverrides["i18n.default"] ?? "",
              })}
              control={
                <div className="inline-flex w-full items-center gap-1 rounded-full border border-border/60 bg-surface-2/65 p-1 dark:bg-white/[0.06] sm:w-auto">
                  {(["ru", "en"] as const).map((code) => {
                    const selected = draft.i18n.default === code;
                    return (
                      <button
                        key={code}
                        type="button"
                        disabled={isFieldLocked("i18n.default")}
                        onClick={() =>
                          setDraft((current) =>
                            current
                              ? { ...current, i18n: { default: code } }
                              : current,
                          )
                        }
                        className={cn(
                          "tap-pressable flex-1 cursor-pointer rounded-full px-4 py-1.5 text-xs font-semibold uppercase transition-colors disabled:cursor-not-allowed disabled:opacity-45 sm:flex-initial",
                          selected
                            ? "bg-surface text-tg-link shadow-[0_1px_3px_rgba(0,0,0,0.08)] dark:bg-white/14 dark:text-white"
                            : "text-text-secondary hover:text-text",
                        )}
                      >
                        {code}
                      </button>
                    );
                  })}
                </div>
              }
            />
          </SettingCard>

          <SettingCard
            icon={Shield}
            color="rose"
            title={t("configAdminIds")}
            subtitle={t("configAdminIdsHint")}
            badge={
              <EnvOverrideBadge
                envName={envOverrides["bot.admin_ids"]}
                label={t("configEnvBadge", {
                  name: envOverrides["bot.admin_ids"] ?? "",
                })}
              />
            }
          >
            <div className="space-y-3 py-3.5">
              <form
                onSubmit={handleAddAdminId}
                className="flex items-center gap-2 rounded-full border border-border/60 bg-surface-2/65 py-1 pr-1 pl-3.5 transition-colors duration-150 focus-within:border-accent focus-within:bg-surface/85 dark:bg-white/[0.06]"
              >
                <input
                  type="text"
                  inputMode="numeric"
                  value={adminIdInput}
                  onChange={(event) => setAdminIdInput(event.target.value)}
                  placeholder={t("configAddAdminPlaceholder")}
                  aria-label={t("configAdminIds")}
                  disabled={isFieldLocked("bot.admin_ids")}
                  className="h-8 min-w-0 flex-1 bg-transparent font-mono text-[13.5px] text-text placeholder:text-text-secondary focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
                />
                <button
                  type="submit"
                  aria-label={t("confirm")}
                  disabled={!adminIdInput.trim() || isFieldLocked("bot.admin_ids")}
                  className="tap-pressable inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full bg-[#3390EC] text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-[#766AC8]"
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                </button>
              </form>

              <div className="flex flex-wrap gap-2">
                {draft.bot.admin_ids.map((uid) => {
                  const isSelf = currentUserId === uid;
                  return (
                    <span
                      key={uid}
                      className="inline-flex items-center gap-1.5 rounded-full border border-border/60 bg-surface/75 py-1 pr-2 pl-3 font-mono text-[12.5px] text-text dark:bg-white/[0.08]"
                    >
                      <span>{uid}</span>
                      {isSelf ? (
                        <span className="rounded-full bg-accent-soft px-1.5 py-0.5 font-sans text-[10.5px] font-semibold text-tg-link">
                          {t("configSelfAdminLocked")}
                        </span>
                      ) : (
                        <button
                          type="button"
                          aria-label={`${t("remove")} ${uid}`}
                          disabled={
                            isFieldLocked("bot.admin_ids") ||
                            draft.bot.admin_ids.length <= 1
                          }
                          onClick={() =>
                            setDraft((current) =>
                              current
                                ? {
                                    ...current,
                                    bot: {
                                      ...current.bot,
                                      admin_ids: current.bot.admin_ids.filter(
                                        (item) => item !== uid,
                                      ),
                                    },
                                  }
                                : current,
                            )
                          }
                          className="inline-flex h-5 w-5 cursor-pointer items-center justify-center rounded-full text-text-secondary transition-colors hover:bg-danger-soft hover:text-danger-ink disabled:cursor-not-allowed disabled:opacity-35"
                        >
                          <X className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      )}
                    </span>
                  );
                })}
              </div>
            </div>
          </SettingCard>
        </TabsContent>

        {/* Tab 2: Schedule, Trash, Analytics & Rate Limits */}
        <TabsContent value="schedule" className="mt-3.5 space-y-4">
          <SettingCard
            icon={Clock}
            color="indigo"
            title={t("configQuietHours")}
            subtitle={t("configQuietHoursHint", { tz: draft.timezone })}
            badge={
              <span className="rounded-full bg-accent-soft px-2.5 py-1 font-mono text-xs font-semibold text-tg-link tabular-nums">
                {formatHour(draft.schedule.quiet_hours_start)} –{" "}
                {formatHour(draft.schedule.quiet_hours_end)}
              </span>
            }
          >
            <div className="grid grid-cols-1 gap-3 py-3.5 sm:grid-cols-2">
              <label className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[13px] font-medium text-text">
                    {t("configQuietStart")}
                  </span>
                  <EnvOverrideBadge
                    envName={envOverrides["schedule.quiet_hours_start"]}
                    label={t("configEnvBadge", {
                      name: envOverrides["schedule.quiet_hours_start"] ?? "",
                    })}
                  />
                </div>
                <Input
                  type="number"
                  min={0}
                  max={23}
                  value={draft.schedule.quiet_hours_start}
                  disabled={isFieldLocked("schedule.quiet_hours_start")}
                  onChange={(event) => {
                    const value = Number(event.target.value);
                    if (Number.isNaN(value)) {
                      return;
                    }
                    setDraft((current) =>
                      current
                        ? {
                            ...current,
                            schedule: {
                              ...current.schedule,
                              quiet_hours_start: Math.max(0, Math.min(23, Math.round(value))),
                            },
                          }
                        : current,
                    );
                  }}
                />
              </label>

              <label className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[13px] font-medium text-text">
                    {t("configQuietEnd")}
                  </span>
                  <EnvOverrideBadge
                    envName={envOverrides["schedule.quiet_hours_end"]}
                    label={t("configEnvBadge", {
                      name: envOverrides["schedule.quiet_hours_end"] ?? "",
                    })}
                  />
                </div>
                <Input
                  type="number"
                  min={0}
                  max={23}
                  value={draft.schedule.quiet_hours_end}
                  disabled={isFieldLocked("schedule.quiet_hours_end")}
                  onChange={(event) => {
                    const value = Number(event.target.value);
                    if (Number.isNaN(value)) {
                      return;
                    }
                    setDraft((current) =>
                      current
                        ? {
                            ...current,
                            schedule: {
                              ...current.schedule,
                              quiet_hours_end: Math.max(0, Math.min(23, Math.round(value))),
                            },
                          }
                        : current,
                    );
                  }}
                />
              </label>
            </div>
          </SettingCard>

          <SettingCard
            icon={Trash2}
            color="orange"
            title={t("configTrashRetention")}
            subtitle={t("configTrashRetentionHint")}
          >
            <SettingRow
              label={t("configTrashRetention")}
              envName={envOverrides["trash.retention_hours"]}
              envBadgeText={t("configEnvBadge", {
                name: envOverrides["trash.retention_hours"] ?? "",
              })}
              control={
                <Input
                  type="number"
                  min={1}
                  max={8760}
                  aria-label={t("configTrashRetention")}
                  value={draft.trash.retention_hours}
                  disabled={isFieldLocked("trash.retention_hours")}
                  onChange={(event) => {
                    const value = Number(event.target.value);
                    if (Number.isNaN(value)) {
                      return;
                    }
                    setDraft((current) =>
                      current
                        ? {
                            ...current,
                            trash: { retention_hours: Math.max(1, Math.round(value)) },
                          }
                        : current,
                    );
                  }}
                />
              }
            />
          </SettingCard>

          <SettingCard
            icon={BarChart3}
            color="teal"
            title={t("configAnalyticsEnabled")}
            subtitle={t("configAnalyticsEnabledHint")}
          >
            <SettingRow
              label={t("configAnalyticsEnabled")}
              envName={envOverrides["analytics.enabled"]}
              envBadgeText={t("configEnvBadge", {
                name: envOverrides["analytics.enabled"] ?? "",
              })}
              control={
                <div className="flex sm:justify-end">
                  <Switch
                    checked={draft.analytics.enabled}
                    disabled={isFieldLocked("analytics.enabled")}
                    aria-label={t("configAnalyticsEnabled")}
                    onCheckedChange={(checked) =>
                      setDraft((current) =>
                        current
                          ? {
                              ...current,
                              analytics: { ...current.analytics, enabled: checked },
                            }
                          : current,
                      )
                    }
                  />
                </div>
              }
            />
            <SettingRow
              label={t("configAnalyticsInterval")}
              hint={t("configAnalyticsIntervalHint")}
              envName={envOverrides["analytics.refresh_interval_minutes"]}
              envBadgeText={t("configEnvBadge", {
                name: envOverrides["analytics.refresh_interval_minutes"] ?? "",
              })}
              control={
                <Input
                  type="number"
                  min={5}
                  max={10080}
                  aria-label={t("configAnalyticsInterval")}
                  value={draft.analytics.refresh_interval_minutes}
                  disabled={isFieldLocked("analytics.refresh_interval_minutes")}
                  onChange={(event) => {
                    const value = Number(event.target.value);
                    if (Number.isNaN(value)) {
                      return;
                    }
                    setDraft((current) =>
                      current
                        ? {
                            ...current,
                            analytics: {
                              ...current.analytics,
                              refresh_interval_minutes: Math.max(5, Math.round(value)),
                            },
                          }
                        : current,
                    );
                  }}
                />
              }
            />
          </SettingCard>

          <SettingCard
            icon={Gauge}
            color="sky"
            title={t("configRateLimitRate")}
            subtitle={t("configRateLimitRateHint")}
          >
            <div className="grid grid-cols-1 gap-3 py-3.5 sm:grid-cols-2">
              <label className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[13px] font-medium text-text">
                    {t("configRateLimitRate")}
                  </span>
                  <EnvOverrideBadge
                    envName={envOverrides["rate_limit.rate"]}
                    label={t("configEnvBadge", {
                      name: envOverrides["rate_limit.rate"] ?? "",
                    })}
                  />
                </div>
                <Input
                  type="number"
                  min={0.1}
                  max={1000}
                  step={0.1}
                  value={draft.rate_limit.rate}
                  disabled={isFieldLocked("rate_limit.rate")}
                  onChange={(event) => {
                    const value = Number(event.target.value);
                    if (Number.isNaN(value) || value <= 0) {
                      return;
                    }
                    setDraft((current) =>
                      current
                        ? {
                            ...current,
                            rate_limit: { ...current.rate_limit, rate: value },
                          }
                        : current,
                    );
                  }}
                />
              </label>

              <label className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[13px] font-medium text-text">
                    {t("configRateLimitCapacity")}
                  </span>
                  <EnvOverrideBadge
                    envName={envOverrides["rate_limit.capacity"]}
                    label={t("configEnvBadge", {
                      name: envOverrides["rate_limit.capacity"] ?? "",
                    })}
                  />
                </div>
                <Input
                  type="number"
                  min={1}
                  max={10000}
                  value={draft.rate_limit.capacity}
                  disabled={isFieldLocked("rate_limit.capacity")}
                  onChange={(event) => {
                    const value = Number(event.target.value);
                    if (Number.isNaN(value)) {
                      return;
                    }
                    setDraft((current) =>
                      current
                        ? {
                            ...current,
                            rate_limit: {
                              ...current.rate_limit,
                              capacity: Math.max(1, Math.round(value)),
                            },
                          }
                        : current,
                    );
                  }}
                />
              </label>
            </div>
          </SettingCard>
        </TabsContent>

        {/* Tab 3: Branding, Gemini AI Caption & OCR */}
        <TabsContent value="media" className="mt-3.5 space-y-4">
          <SettingCard
            icon={Tag}
            color="green"
            title={t("configAttribution")}
            subtitle={t("configAttributionHint")}
          >
            <SettingRow
              label={t("configAttribution")}
              envName={envOverrides["branding.attribution"]}
              envBadgeText={t("configEnvBadge", {
                name: envOverrides["branding.attribution"] ?? "",
              })}
              control={
                <Input
                  value={draft.branding.attribution}
                  aria-label={t("configAttribution")}
                  disabled={isFieldLocked("branding.attribution")}
                  onChange={(event) =>
                    setDraft((current) =>
                      current
                        ? {
                            ...current,
                            branding: {
                              ...current.branding,
                              attribution: event.target.value,
                            },
                          }
                        : current,
                    )
                  }
                />
              }
            />
            <SettingRow
              label={t("configSuggestionCaption")}
              hint={t("configSuggestionCaptionHint")}
              envName={envOverrides["branding.suggestion_caption"]}
              envBadgeText={t("configEnvBadge", {
                name: envOverrides["branding.suggestion_caption"] ?? "",
              })}
              control={
                <Input
                  value={draft.branding.suggestion_caption}
                  aria-label={t("configSuggestionCaption")}
                  disabled={isFieldLocked("branding.suggestion_caption")}
                  onChange={(event) =>
                    setDraft((current) =>
                      current
                        ? {
                            ...current,
                            branding: {
                              ...current.branding,
                              suggestion_caption: event.target.value,
                            },
                          }
                        : current,
                    )
                  }
                />
              }
            />
          </SettingCard>

          <SettingCard
            icon={Sparkles}
            color="violet"
            title={t("configCaptionEnabled")}
            subtitle={t("configCaptionEnabledHint")}
          >
            <SettingRow
              label={t("configCaptionEnabled")}
              envName={envOverrides["caption.enabled"]}
              envBadgeText={t("configEnvBadge", {
                name: envOverrides["caption.enabled"] ?? "",
              })}
              control={
                <div className="flex sm:justify-end">
                  <Switch
                    checked={draft.caption.enabled}
                    disabled={isFieldLocked("caption.enabled")}
                    aria-label={t("configCaptionEnabled")}
                    onCheckedChange={(checked) =>
                      setDraft((current) =>
                        current
                          ? {
                              ...current,
                              caption: { ...current.caption, enabled: checked },
                            }
                          : current,
                      )
                    }
                  />
                </div>
              }
            />
            <SettingRow
              label={t("configCaptionLang")}
              envName={envOverrides["caption.target_lang"]}
              envBadgeText={t("configEnvBadge", {
                name: envOverrides["caption.target_lang"] ?? "",
              })}
              control={
                <Input
                  value={draft.caption.target_lang}
                  aria-label={t("configCaptionLang")}
                  disabled={isFieldLocked("caption.target_lang")}
                  onChange={(event) =>
                    setDraft((current) =>
                      current
                        ? {
                            ...current,
                            caption: {
                              ...current.caption,
                              target_lang: event.target.value,
                            },
                          }
                        : current,
                    )
                  }
                  className="font-mono text-[13px]"
                />
              }
            />
            <SettingRow
              label={t("configGeminiModel")}
              envName={envOverrides["gemini.model"]}
              envBadgeText={t("configEnvBadge", {
                name: envOverrides["gemini.model"] ?? "",
              })}
              control={
                <Input
                  value={draft.gemini.model}
                  aria-label={t("configGeminiModel")}
                  disabled={isFieldLocked("gemini.model")}
                  onChange={(event) =>
                    setDraft((current) =>
                      current
                        ? {
                            ...current,
                            gemini: { ...current.gemini, model: event.target.value },
                          }
                        : current,
                    )
                  }
                  className="font-mono text-[13px]"
                />
              }
            />
            <SettingRow
              stacked
              label={t("configGeminiApiKey")}
              hint={t("configGeminiApiKeyHint")}
              envName={envOverrides["gemini.api_key"]}
              envBadgeText={t("configEnvBadge", {
                name: envOverrides["gemini.api_key"] ?? "",
              })}
              control={
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={cn(
                      "inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold",
                      draft.gemini.api_key_configured && !clearGeminiKey
                        ? "bg-success-soft text-success-ink"
                        : "bg-surface-2/80 text-text-secondary dark:bg-white/[0.08]",
                    )}
                  >
                    <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>
                      {draft.gemini.api_key_configured && !clearGeminiKey
                        ? t("configGeminiKeyConfigured")
                        : t("configGeminiKeyNotSet")}
                    </span>
                  </span>

                  <div className="min-w-[200px] flex-1">
                    <Input
                      type="password"
                      autoComplete="off"
                      value={geminiKeyDraft}
                      placeholder={t("configGeminiKeyPlaceholder")}
                      aria-label={t("configGeminiApiKey")}
                      disabled={isFieldLocked("gemini.api_key")}
                      onChange={(event) => {
                        setClearGeminiKey(false);
                        setGeminiKeyDraft(event.target.value);
                      }}
                      className="font-mono text-[13px]"
                    />
                  </div>

                  {draft.gemini.api_key_configured && !clearGeminiKey ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={isFieldLocked("gemini.api_key")}
                      onClick={() => {
                        setGeminiKeyDraft("");
                        setClearGeminiKey(true);
                      }}
                      className="text-danger-ink hover:bg-danger-soft hover:text-danger-ink"
                    >
                      {t("configGeminiKeyClear")}
                    </Button>
                  ) : null}
                </div>
              }
            />
          </SettingCard>

          <SettingCard
            icon={ScanText}
            color="amber"
            title={t("configOcrEnabled")}
            subtitle={t("configOcrEnabledHint")}
          >
            <SettingRow
              label={t("configOcrEnabled")}
              envName={envOverrides["ocr.enabled"]}
              envBadgeText={t("configEnvBadge", {
                name: envOverrides["ocr.enabled"] ?? "",
              })}
              control={
                <div className="flex sm:justify-end">
                  <Switch
                    checked={draft.ocr.enabled}
                    disabled={isFieldLocked("ocr.enabled")}
                    aria-label={t("configOcrEnabled")}
                    onCheckedChange={(checked) =>
                      setDraft((current) =>
                        current
                          ? { ...current, ocr: { ...current.ocr, enabled: checked } }
                          : current,
                      )
                    }
                  />
                </div>
              }
            />
            <SettingRow
              label={t("configOcrLanguages")}
              hint={t("configOcrLanguagesHint")}
              envName={envOverrides["ocr.languages"]}
              envBadgeText={t("configEnvBadge", {
                name: envOverrides["ocr.languages"] ?? "",
              })}
              control={
                <Input
                  value={draft.ocr.languages}
                  aria-label={t("configOcrLanguages")}
                  disabled={isFieldLocked("ocr.languages")}
                  onChange={(event) =>
                    setDraft((current) =>
                      current
                        ? {
                            ...current,
                            ocr: { ...current.ocr, languages: event.target.value },
                          }
                        : current,
                    )
                  }
                  className="font-mono text-[13px]"
                />
              }
            />
          </SettingCard>
        </TabsContent>

        {/* Tab 4: Photo & Video Watermarks */}
        <TabsContent value="watermarks" className="mt-3.5 space-y-4">
          <SettingCard
            icon={ImageIcon}
            color="blue"
            title={t("configWmImageTitle")}
            badge={
              <span className="rounded-full bg-accent-soft px-2.5 py-1 font-mono text-xs font-semibold text-tg-link tabular-nums">
                {Math.round(draft.watermark_image.size_ratio * 100)}% ·{" "}
                {Math.round((draft.watermark_image.opacity / 255) * 100)}%
              </span>
            }
          >
            <SettingRow
              label={t("configWmPath")}
              envName={envOverrides["watermark_image.path"]}
              envBadgeText={t("configEnvBadge", {
                name: envOverrides["watermark_image.path"] ?? "",
              })}
              control={
                <Input
                  value={draft.watermark_image.path}
                  aria-label={`${t("configWmImageTitle")} — ${t("configWmPath")}`}
                  disabled={isFieldLocked("watermark_image.path")}
                  onChange={(event) =>
                    setDraft((current) =>
                      current
                        ? {
                            ...current,
                            watermark_image: {
                              ...current.watermark_image,
                              path: event.target.value,
                            },
                          }
                        : current,
                    )
                  }
                  className="font-mono text-[13px]"
                />
              }
            />

            <div className="grid grid-cols-1 gap-3 py-3.5 sm:grid-cols-2">
              <label className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[13px] font-medium text-text">
                    {t("configWmSizeRatio")}
                  </span>
                  <EnvOverrideBadge
                    envName={envOverrides["watermark_image.size_ratio"]}
                    label={t("configEnvBadge", {
                      name: envOverrides["watermark_image.size_ratio"] ?? "",
                    })}
                  />
                </div>
                <Input
                  type="number"
                  min={0.01}
                  max={1}
                  step={0.01}
                  value={draft.watermark_image.size_ratio}
                  disabled={isFieldLocked("watermark_image.size_ratio")}
                  onChange={(event) => {
                    const value = Number(event.target.value);
                    if (Number.isNaN(value) || value <= 0 || value > 1) {
                      return;
                    }
                    setDraft((current) =>
                      current
                        ? {
                            ...current,
                            watermark_image: {
                              ...current.watermark_image,
                              size_ratio: value,
                            },
                          }
                        : current,
                    );
                  }}
                />
              </label>

              <label className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[13px] font-medium text-text">
                    {t("configWmOpacity")}
                  </span>
                  <EnvOverrideBadge
                    envName={envOverrides["watermark_image.opacity"]}
                    label={t("configEnvBadge", {
                      name: envOverrides["watermark_image.opacity"] ?? "",
                    })}
                  />
                </div>
                <Input
                  type="number"
                  min={0}
                  max={255}
                  step={1}
                  value={draft.watermark_image.opacity}
                  disabled={isFieldLocked("watermark_image.opacity")}
                  onChange={(event) => {
                    const value = Number(event.target.value);
                    if (Number.isNaN(value)) {
                      return;
                    }
                    setDraft((current) =>
                      current
                        ? {
                            ...current,
                            watermark_image: {
                              ...current.watermark_image,
                              opacity: Math.max(0, Math.min(255, Math.round(value))),
                            },
                          }
                        : current,
                    );
                  }}
                />
              </label>
            </div>
          </SettingCard>

          <SettingCard
            icon={Film}
            color="violet"
            title={t("configWmVideoTitle")}
            badge={
              <span className="rounded-full bg-accent-soft px-2.5 py-1 font-mono text-xs font-semibold text-tg-link tabular-nums">
                {draft.watermark_video.min_size_percent}–
                {draft.watermark_video.max_size_percent}% ·{" "}
                {draft.watermark_video.min_speed}–{draft.watermark_video.max_speed} px/s
              </span>
            }
          >
            <SettingRow
              label={t("configWmPath")}
              envName={envOverrides["watermark_video.path"]}
              envBadgeText={t("configEnvBadge", {
                name: envOverrides["watermark_video.path"] ?? "",
              })}
              control={
                <Input
                  value={draft.watermark_video.path}
                  aria-label={`${t("configWmVideoTitle")} — ${t("configWmPath")}`}
                  disabled={isFieldLocked("watermark_video.path")}
                  onChange={(event) =>
                    setDraft((current) =>
                      current
                        ? {
                            ...current,
                            watermark_video: {
                              ...current.watermark_video,
                              path: event.target.value,
                            },
                          }
                        : current,
                    )
                  }
                  className="font-mono text-[13px]"
                />
              }
            />

            <div className="grid grid-cols-1 gap-3 py-3.5 sm:grid-cols-2">
              <label className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[13px] font-medium text-text">
                    {t("configWmMinSize")}
                  </span>
                  <EnvOverrideBadge
                    envName={envOverrides["watermark_video.min_size_percent"]}
                    label={t("configEnvBadge", {
                      name: envOverrides["watermark_video.min_size_percent"] ?? "",
                    })}
                  />
                </div>
                <Input
                  type="number"
                  min={1}
                  max={99}
                  value={draft.watermark_video.min_size_percent}
                  disabled={isFieldLocked("watermark_video.min_size_percent")}
                  onChange={(event) => {
                    const value = Number(event.target.value);
                    if (Number.isNaN(value)) {
                      return;
                    }
                    setDraft((current) =>
                      current
                        ? {
                            ...current,
                            watermark_video: {
                              ...current.watermark_video,
                              min_size_percent: Math.max(1, Math.min(99, Math.round(value))),
                            },
                          }
                        : current,
                    );
                  }}
                />
              </label>

              <label className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[13px] font-medium text-text">
                    {t("configWmMaxSize")}
                  </span>
                  <EnvOverrideBadge
                    envName={envOverrides["watermark_video.max_size_percent"]}
                    label={t("configEnvBadge", {
                      name: envOverrides["watermark_video.max_size_percent"] ?? "",
                    })}
                  />
                </div>
                <Input
                  type="number"
                  min={1}
                  max={99}
                  value={draft.watermark_video.max_size_percent}
                  disabled={isFieldLocked("watermark_video.max_size_percent")}
                  onChange={(event) => {
                    const value = Number(event.target.value);
                    if (Number.isNaN(value)) {
                      return;
                    }
                    setDraft((current) =>
                      current
                        ? {
                            ...current,
                            watermark_video: {
                              ...current.watermark_video,
                              max_size_percent: Math.max(1, Math.min(99, Math.round(value))),
                            },
                          }
                        : current,
                    );
                  }}
                />
              </label>

              <label className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[13px] font-medium text-text">
                    {t("configWmMinSpeed")}
                  </span>
                  <EnvOverrideBadge
                    envName={envOverrides["watermark_video.min_speed"]}
                    label={t("configEnvBadge", {
                      name: envOverrides["watermark_video.min_speed"] ?? "",
                    })}
                  />
                </div>
                <Input
                  type="number"
                  min={1}
                  max={5000}
                  value={draft.watermark_video.min_speed}
                  disabled={isFieldLocked("watermark_video.min_speed")}
                  onChange={(event) => {
                    const value = Number(event.target.value);
                    if (Number.isNaN(value)) {
                      return;
                    }
                    setDraft((current) =>
                      current
                        ? {
                            ...current,
                            watermark_video: {
                              ...current.watermark_video,
                              min_speed: Math.max(1, Math.round(value)),
                            },
                          }
                        : current,
                    );
                  }}
                />
              </label>

              <label className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[13px] font-medium text-text">
                    {t("configWmMaxSpeed")}
                  </span>
                  <EnvOverrideBadge
                    envName={envOverrides["watermark_video.max_speed"]}
                    label={t("configEnvBadge", {
                      name: envOverrides["watermark_video.max_speed"] ?? "",
                    })}
                  />
                </div>
                <Input
                  type="number"
                  min={1}
                  max={5000}
                  value={draft.watermark_video.max_speed}
                  disabled={isFieldLocked("watermark_video.max_speed")}
                  onChange={(event) => {
                    const value = Number(event.target.value);
                    if (Number.isNaN(value)) {
                      return;
                    }
                    setDraft((current) =>
                      current
                        ? {
                            ...current,
                            watermark_video: {
                              ...current.watermark_video,
                              max_speed: Math.max(1, Math.round(value)),
                            },
                          }
                        : current,
                    );
                  }}
                />
              </label>
            </div>
          </SettingCard>
        </TabsContent>
      </Tabs>

      {/* Sticky Save / Discard Floating Glass Bar when config.ini draft has changes */}
      {changedCount > 0 ? (
        <div
          role="status"
          data-testid="config-unsaved-bar"
          className="weba-glass-island sticky bottom-[76px] z-20 flex flex-wrap items-center justify-between gap-3 rounded-[24px] px-4 py-3 sm:px-5 lg:bottom-4"
        >
          <div className="flex items-center gap-2.5 text-[13px] font-medium text-text tabular-nums">
            <span
              aria-hidden="true"
              className="h-2.5 w-2.5 shrink-0 rounded-full bg-[#3390EC] dark:bg-[#766AC8]"
            />
            <span>{t("configUnsavedCount", { count: changedCount })}</span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={saveMutation.isPending}
              onClick={handleDiscard}
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t("configResetButton")}</span>
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              disabled={!writable || saveMutation.isPending}
              onClick={() => saveMutation.mutate(patch)}
            >
              <Save className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {saveMutation.isPending ? t("loading") : t("configSaveButton")}
              </span>
            </Button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
