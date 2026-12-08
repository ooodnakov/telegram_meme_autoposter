import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  BarChart3,
  Bell,
  Clock,
  FileCode2,
  Film,
  Gauge,
  Globe,
  Image as ImageIcon,
  Link2,
  Lock,
  MessageSquare,
  MousePointerClick,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  ScanSearch,
  ScanText,
  Send,
  Shield,
  ShieldAlert,
  SlidersHorizontal,
  Tag,
  Trash2,
  Upload,
  X,
  type LucideIcon,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { ErrorState, LoadingState } from "@/components/ui/PageState";
import { Switch } from "@/components/ui/Switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/Tabs";
import { TelegramAvatar } from "@/components/ui/TelegramAvatar";
import {
  api,
  type ConfigSettingsPayload,
  type ConfigSettingsUpdatePayload,
  type EditableAppConfig,
} from "@/lib/api";
import { tgToast } from "@/lib/telegram-toast";
import { cn } from "@/lib/utils";
import { useSession } from "@/providers/SessionProvider";

type ConfigTab =
  | "publishing"
  | "schedule"
  | "protection"
  | "media"
  | "watermarks";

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
    schedule: {
      quiet_hours_start: cfg.schedule.quiet_hours_start,
      quiet_hours_end: cfg.schedule.quiet_hours_end,
      interval_minutes: cfg.schedule.interval_minutes ?? 60,
      jitter_minutes: cfg.schedule.jitter_minutes ?? 0,
      low_queue_threshold: cfg.schedule.low_queue_threshold ?? 3,
      low_queue_alert_enabled: cfg.schedule.low_queue_alert_enabled ?? true,
    },
    filter: cfg.filter
      ? {
          enabled: cfg.filter.enabled,
          stop_words: [...cfg.filter.stop_words],
          stop_regex: cfg.filter.stop_regex,
          skip_links: cfg.filter.skip_links,
          skip_buttons: cfg.filter.skip_buttons,
          skip_erid: cfg.filter.skip_erid,
        }
      : {
          enabled: false,
          stop_words: [],
          stop_regex: "",
          skip_links: false,
          skip_buttons: false,
          skip_erid: true,
        },
    deduplication: cfg.deduplication
      ? { ...cfg.deduplication }
      : { enabled: true, hamming_threshold: 5 },
    backlog: cfg.backlog ? { ...cfg.backlog } : { auto_trash_days: 0 },
    analytics: { ...cfg.analytics },
    trash: { ...cfg.trash },
    rate_limit: { ...cfg.rate_limit },
    branding: { ...cfg.branding },
    ocr: { ...cfg.ocr },
    watermark_image: { ...cfg.watermark_image },
    watermark_video: { ...cfg.watermark_video },
    i18n: { ...cfg.i18n },
    timezone: cfg.timezone,
  };
}

function normalizeStopWordTokens(raw: string): string[] {
  const seen = new Set<string>();
  const tokens: string[] = [];
  for (const part of raw.split(/[\n,]+/)) {
    const cleaned = part.trim();
    if (!cleaned || seen.has(cleaned)) {
      continue;
    }
    seen.add(cleaned);
    tokens.push(cleaned);
  }
  return tokens;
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
  const baseInterval = base.schedule.interval_minutes ?? 60;
  if (draft.schedule.interval_minutes !== baseInterval) {
    patch.schedule = {
      ...(patch.schedule ?? {}),
      interval_minutes: draft.schedule.interval_minutes,
    };
    changedCount += 1;
  }
  const baseJitter = base.schedule.jitter_minutes ?? 0;
  if (draft.schedule.jitter_minutes !== baseJitter) {
    patch.schedule = {
      ...(patch.schedule ?? {}),
      jitter_minutes: draft.schedule.jitter_minutes,
    };
    changedCount += 1;
  }
  const baseLowQueueThreshold = base.schedule.low_queue_threshold ?? 3;
  if (draft.schedule.low_queue_threshold !== baseLowQueueThreshold) {
    patch.schedule = {
      ...(patch.schedule ?? {}),
      low_queue_threshold: draft.schedule.low_queue_threshold,
    };
    changedCount += 1;
  }
  const baseLowQueueAlert = base.schedule.low_queue_alert_enabled ?? true;
  if (draft.schedule.low_queue_alert_enabled !== baseLowQueueAlert) {
    patch.schedule = {
      ...(patch.schedule ?? {}),
      low_queue_alert_enabled: draft.schedule.low_queue_alert_enabled,
    };
    changedCount += 1;
  }

  const baseFilter = base.filter ?? {
    enabled: false,
    stop_words: [],
    stop_regex: "",
    skip_links: false,
    skip_buttons: false,
    skip_erid: true,
  };
  if (draft.filter.enabled !== baseFilter.enabled) {
    patch.filter = { ...(patch.filter ?? {}), enabled: draft.filter.enabled };
    changedCount += 1;
  }
  if (!areArraysEqual(baseFilter.stop_words, draft.filter.stop_words)) {
    patch.filter = {
      ...(patch.filter ?? {}),
      stop_words: draft.filter.stop_words,
    };
    changedCount += 1;
  }
  if (draft.filter.stop_regex.trim() !== baseFilter.stop_regex.trim()) {
    patch.filter = {
      ...(patch.filter ?? {}),
      stop_regex: draft.filter.stop_regex.trim(),
    };
    changedCount += 1;
  }
  if (draft.filter.skip_links !== baseFilter.skip_links) {
    patch.filter = {
      ...(patch.filter ?? {}),
      skip_links: draft.filter.skip_links,
    };
    changedCount += 1;
  }
  if (draft.filter.skip_buttons !== baseFilter.skip_buttons) {
    patch.filter = {
      ...(patch.filter ?? {}),
      skip_buttons: draft.filter.skip_buttons,
    };
    changedCount += 1;
  }
  if (draft.filter.skip_erid !== baseFilter.skip_erid) {
    patch.filter = {
      ...(patch.filter ?? {}),
      skip_erid: draft.filter.skip_erid,
    };
    changedCount += 1;
  }

  const baseDedup = base.deduplication ?? {
    enabled: true,
    hamming_threshold: 5,
  };
  if (draft.deduplication.enabled !== baseDedup.enabled) {
    patch.deduplication = {
      ...(patch.deduplication ?? {}),
      enabled: draft.deduplication.enabled,
    };
    changedCount += 1;
  }
  if (draft.deduplication.hamming_threshold !== baseDedup.hamming_threshold) {
    patch.deduplication = {
      ...(patch.deduplication ?? {}),
      hamming_threshold: draft.deduplication.hamming_threshold,
    };
    changedCount += 1;
  }

  const baseBacklog = base.backlog ?? { auto_trash_days: 0 };
  if (draft.backlog.auto_trash_days !== baseBacklog.auto_trash_days) {
    patch.backlog = { auto_trash_days: draft.backlog.auto_trash_days };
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
    <span className="inline-flex items-center gap-1 rounded-full bg-warning-soft px-2 py-0.5 font-mono text-[11.5px] leading-4 font-semibold text-warning-ink">
      <Lock className="h-3 w-3 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}

function SettingCard({
  icon: Icon,
  title,
  subtitle,
  badge,
  children,
}: {
  icon: LucideIcon;
  title: string;
  subtitle?: string;
  badge?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="weba-glass-island overflow-hidden rounded-[24px]">
      <div className="flex flex-wrap items-start justify-between gap-2 px-4 pt-3.5 pb-1.5 sm:px-5">
        <div className="flex min-w-0 items-start gap-2.5">
          <Icon
            className="mt-0.5 h-5 w-5 shrink-0 text-text-secondary"
            aria-hidden="true"
          />
          <div className="min-w-0">
            <h3 className="text-[13px] leading-5 font-semibold text-tg-link">
              {title}
            </h3>
            {subtitle ? (
              <p className="mt-0.5 text-[13px] leading-[1.4] text-text-secondary">
                {subtitle}
              </p>
            ) : null}
          </div>
        </div>
        {badge ? <div className="shrink-0">{badge}</div> : null}
      </div>
      <div className="divide-y divide-border/50 px-2 pb-1.5 sm:px-3">
        {children}
      </div>
    </div>
  );
}

function SettingRow({
  icon: Icon,
  label,
  hint,
  envName,
  envBadgeText,
  control,
  stacked = false,
}: {
  icon?: LucideIcon;
  label: string;
  hint?: string;
  envName?: string;
  envBadgeText?: string;
  control: ReactNode;
  stacked?: boolean;
}) {
  return (
    <div className="py-0.5 first:pt-0 last:pb-0">
      <div
        className={cn(
          "flex gap-3 rounded-[14px] px-2.5 py-2.5 transition-colors duration-150 hover:bg-hover/65 dark:hover:bg-white/[0.06] sm:px-3",
          stacked
            ? "flex-col"
            : "flex-col sm:flex-row sm:items-center sm:justify-between",
        )}
      >
        <div className="flex min-w-0 flex-1 items-start gap-3">
          {Icon ? (
            <Icon
              className="mt-0.5 h-5 w-5 shrink-0 text-text-secondary"
              aria-hidden="true"
            />
          ) : null}
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[15px] leading-[1.35] font-medium text-text">
                {label}
              </span>
              {envName && envBadgeText ? (
                <EnvOverrideBadge envName={envName} label={envBadgeText} />
              ) : null}
            </div>
            {hint ? (
              <p className="text-[13px] leading-[1.4] text-text-secondary">
                {hint}
              </p>
            ) : null}
          </div>
        </div>
        <div className={cn("min-w-0", !stacked && "sm:w-64 sm:shrink-0")}>
          {control}
        </div>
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
  const [stopWordInput, setStopWordInput] = useState("");
  const [wmUploadTarget, setWmUploadTarget] = useState<"both" | "image" | "video">("both");
  const [wmCacheBust, setWmCacheBust] = useState<number>(0);
  const [wmPreviewError, setWmPreviewError] = useState(false);

  const wmFileInputRef = useRef<HTMLInputElement | null>(null);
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
    }
  }, [query.data]);

  const saveMutation = useMutation({
    mutationFn: (payload: ConfigSettingsUpdatePayload) =>
      api.updateConfigSettings(payload),
    onSuccess: async (payload) => {
      syncedSnapshotRef.current = JSON.stringify(payload.config);
      setDraft(cloneConfig(payload.config));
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

  const uploadWmMutation = useMutation({
    mutationFn: (formData: FormData) => api.uploadWatermark(formData),
    onSuccess: async () => {
      setWmCacheBust(Date.now());
      setWmPreviewError(false);
      if (wmFileInputRef.current) {
        wmFileInputRef.current.value = "";
      }
      tgToast.success(t("configWmUploadSuccess"));
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["config-settings"] }),
        queryClient.invalidateQueries({ queryKey: ["events"] }),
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
    return buildConfigPatch(serverConfig, draft);
  }, [serverConfig, draft]);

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
  };

  const handleAddStopWords = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!draft) {
      return;
    }
    const incoming = normalizeStopWordTokens(stopWordInput);
    if (incoming.length === 0) {
      return;
    }
    setDraft((current) => {
      if (!current) {
        return current;
      }
      const existing = new Set(current.filter.stop_words);
      const next = [...current.filter.stop_words];
      for (const word of incoming) {
        if (!existing.has(word)) {
          existing.add(word);
          next.push(word);
        }
      }
      return {
        ...current,
        filter: { ...current.filter, stop_words: next },
      };
    });
    setStopWordInput("");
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
      fieldKey.startsWith("filter.") ||
      fieldKey.startsWith("deduplication.") ||
      fieldKey.startsWith("backlog.") ||
      fieldKey.startsWith("analytics.") ||
      fieldKey.startsWith("trash.") ||
      fieldKey.startsWith("rate_limit.") ||
      fieldKey.startsWith("branding.") ||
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
        <div className="flex flex-wrap items-start justify-between gap-3 px-4 py-3.5 sm:px-5">
          <div className="flex min-w-0 flex-1 items-start gap-3">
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
                  className="text-[15px] leading-[1.35] font-semibold text-text"
                >
                  {t("configSectionTitle")}
                </h2>
                <span
                  data-testid="config-writable-badge"
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11.5px] leading-4 font-semibold",
                    writable
                      ? "bg-success-soft text-success-ink"
                      : "bg-warning-soft text-warning-ink",
                  )}
                >
                  {writable ? t("configWritable") : t("configReadOnly")}
                </span>
              </div>
              <p className="text-[13px] leading-[1.4] text-text-secondary">
                {t("configSectionSubtitle")}
              </p>
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[11.5px] text-text-secondary">
                <code className="max-w-full truncate rounded-full border border-border/50 bg-surface/65 px-2.5 py-0.5 font-mono text-[11.5px] text-text dark:bg-white/[0.06]">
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
            className="flex items-start gap-2.5 border-t border-border/50 bg-warning-soft/80 px-4 py-3 text-[13px] leading-[1.4] text-warning-ink sm:px-5"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <div className="min-w-0 space-y-0.5">
              <p className="font-medium">{t("configReadOnlyHint")}</p>
              {query.data.writable_error ? (
                <p className="font-mono text-[11.5px] break-words opacity-85">
                  {query.data.writable_error}
                </p>
              ) : null}
            </div>
          </div>
        ) : null}

        {activeEnvEntries.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5 border-t border-border/50 bg-surface-2/30 px-4 py-2.5 text-[11.5px] text-text-secondary dark:bg-white/[0.03] sm:px-5">
            <span>{t("configEnvOverridesNotice")}</span>
            {activeEnvEntries.map(([fieldKey, envVar]) => (
              <code
                key={fieldKey}
                className="rounded-full bg-warning-soft px-2 py-0.5 font-mono text-[11.5px] font-medium text-warning-ink"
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
        <div className="flex max-w-full justify-start overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <TabsList glass className="max-w-full overflow-x-auto p-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            <TabsTrigger value="publishing" className="rounded-full text-[13px]">
              <Send className="h-3.5 w-3.5 shrink-0" />
              <span>{t("configTabPublishing")}</span>
            </TabsTrigger>
            <TabsTrigger value="schedule" className="rounded-full text-[13px]">
              <Clock className="h-3.5 w-3.5 shrink-0" />
              <span>{t("configTabSchedule")}</span>
            </TabsTrigger>
            <TabsTrigger value="protection" className="rounded-full text-[13px]">
              <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
              <span>{t("configTabProtection")}</span>
            </TabsTrigger>
            <TabsTrigger value="media" className="rounded-full text-[13px]">
              <Tag className="h-3.5 w-3.5 shrink-0" />
              <span>{t("configTabMedia")}</span>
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
            <div className="space-y-2.5 px-2.5 py-2.5 sm:px-3">
              <form
                onSubmit={handleAddTargetChannels}
                className="flex min-w-0 items-center gap-2 rounded-full border border-border/50 bg-surface-2/65 py-1 pr-1 pl-3.5 transition-colors duration-150 focus-within:border-accent focus-within:bg-surface/85 dark:bg-white/[0.06]"
              >
                <input
                  type="text"
                  value={targetChannelInput}
                  onChange={(event) => setTargetChannelInput(event.target.value)}
                  placeholder="@target_channel, -1001234567890"
                  aria-label={t("configTargetChannels")}
                  disabled={isFieldLocked("telegram.target_channels")}
                  className="h-8 min-w-0 flex-1 bg-transparent font-mono text-[13px] text-text placeholder:text-text-secondary focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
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

              <div className="flex flex-wrap gap-1.5">
                {draft.telegram.target_channels.map((channel) => (
                  <span
                    key={channel}
                    className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-border/50 bg-surface/75 py-1 pr-1.5 pl-3 font-mono text-[13px] text-text dark:bg-white/[0.08]"
                  >
                    <span className="truncate">{channel}</span>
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
                      className="inline-flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded-full text-text-secondary transition-colors hover:bg-danger-soft hover:text-danger-ink disabled:cursor-not-allowed disabled:opacity-35"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </span>
                ))}
              </div>
            </div>

            <SettingRow
              icon={MessageSquare}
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
              icon={SlidersHorizontal}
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
              icon={Globe}
              label={t("configDefaultBotLang")}
              hint={t("configDefaultBotLangHint")}
              envName={envOverrides["i18n.default"]}
              envBadgeText={t("configEnvBadge", {
                name: envOverrides["i18n.default"] ?? "",
              })}
              control={
                <div className="inline-flex w-full items-center gap-1 rounded-full border border-border/50 bg-surface-2/65 p-1 dark:bg-white/[0.06] sm:w-auto">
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
                          "tap-pressable flex-1 cursor-pointer rounded-full px-4 py-1.5 text-[11.5px] font-semibold uppercase transition-colors disabled:cursor-not-allowed disabled:opacity-45 sm:flex-initial",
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
            <div className="space-y-2.5 px-2.5 py-2.5 sm:px-3">
              <form
                onSubmit={handleAddAdminId}
                className="flex min-w-0 items-center gap-2 rounded-full border border-border/50 bg-surface-2/65 py-1 pr-1 pl-3.5 transition-colors duration-150 focus-within:border-accent focus-within:bg-surface/85 dark:bg-white/[0.06]"
              >
                <input
                  type="text"
                  inputMode="numeric"
                  value={adminIdInput}
                  onChange={(event) => setAdminIdInput(event.target.value)}
                  placeholder={t("configAddAdminPlaceholder")}
                  aria-label={t("configAdminIds")}
                  disabled={isFieldLocked("bot.admin_ids")}
                  className="h-8 min-w-0 flex-1 bg-transparent font-mono text-[13px] text-text placeholder:text-text-secondary focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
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

              <div className="flex flex-wrap gap-1.5">
                {draft.bot.admin_ids.map((uid) => {
                  const isSelf = currentUserId === uid;
                  return (
                    <span
                      key={uid}
                      className="inline-flex items-center gap-1.5 rounded-full border border-border/50 bg-surface/75 py-1 pr-2 pl-3 font-mono text-[13px] text-text dark:bg-white/[0.08]"
                    >
                      <span>{uid}</span>
                      {isSelf ? (
                        <span className="rounded-full bg-accent-soft px-1.5 py-0.5 font-sans text-[11.5px] font-semibold text-tg-link">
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
            title={t("configQuietHours")}
            subtitle={t("configQuietHoursHint", { tz: draft.timezone })}
            badge={
              <span className="rounded-full bg-accent-soft px-2.5 py-0.5 font-mono text-[11.5px] font-semibold text-tg-link tabular-nums">
                {formatHour(draft.schedule.quiet_hours_start)} –{" "}
                {formatHour(draft.schedule.quiet_hours_end)}
              </span>
            }
          >
            <div className="grid grid-cols-1 gap-3 px-2.5 py-2.5 sm:grid-cols-2 sm:px-3">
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
            icon={Clock}
            title={t("configScheduleIntervalsTitle")}
            subtitle={t("configScheduleIntervalsHint")}
          >
            <div className="grid grid-cols-1 gap-3 px-2.5 py-2.5 sm:grid-cols-2 sm:px-3">
              <label className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[13px] font-medium text-text">
                    {t("configScheduleIntervalMinutes")}
                  </span>
                  <EnvOverrideBadge
                    envName={envOverrides["schedule.interval_minutes"]}
                    label={t("configEnvBadge", {
                      name: envOverrides["schedule.interval_minutes"] ?? "",
                    })}
                  />
                </div>
                <Input
                  type="number"
                  min={5}
                  max={1440}
                  value={draft.schedule.interval_minutes}
                  disabled={isFieldLocked("schedule.interval_minutes")}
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
                              interval_minutes: Math.max(
                                5,
                                Math.min(1440, Math.round(value)),
                              ),
                            },
                          }
                        : current,
                    );
                  }}
                />
                <p className="text-[11.5px] text-text-secondary">
                  {t("configScheduleIntervalMinutesHint")}
                </p>
              </label>

              <label className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[13px] font-medium text-text">
                    {t("configScheduleJitterMinutes")}
                  </span>
                  <EnvOverrideBadge
                    envName={envOverrides["schedule.jitter_minutes"]}
                    label={t("configEnvBadge", {
                      name: envOverrides["schedule.jitter_minutes"] ?? "",
                    })}
                  />
                </div>
                <Input
                  type="number"
                  min={0}
                  max={60}
                  value={draft.schedule.jitter_minutes}
                  disabled={isFieldLocked("schedule.jitter_minutes")}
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
                              jitter_minutes: Math.max(
                                0,
                                Math.min(60, Math.round(value)),
                              ),
                            },
                          }
                        : current,
                    );
                  }}
                />
                <p className="text-[11.5px] text-text-secondary">
                  {t("configScheduleJitterMinutesHint")}
                </p>
              </label>
            </div>

            <SettingRow
              icon={Bell}
              label={t("configLowQueueAlertEnabled")}
              hint={t("configLowQueueAlertEnabledHint")}
              envName={envOverrides["schedule.low_queue_alert_enabled"]}
              envBadgeText={t("configEnvBadge", {
                name: envOverrides["schedule.low_queue_alert_enabled"] ?? "",
              })}
              control={
                <div className="flex sm:justify-end">
                  <Switch
                    checked={draft.schedule.low_queue_alert_enabled}
                    disabled={isFieldLocked("schedule.low_queue_alert_enabled")}
                    aria-label={t("configLowQueueAlertEnabled")}
                    onCheckedChange={(checked) =>
                      setDraft((current) =>
                        current
                          ? {
                              ...current,
                              schedule: {
                                ...current.schedule,
                                low_queue_alert_enabled: checked,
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
              label={t("configLowQueueThreshold")}
              hint={t("configLowQueueThresholdHint")}
              envName={envOverrides["schedule.low_queue_threshold"]}
              envBadgeText={t("configEnvBadge", {
                name: envOverrides["schedule.low_queue_threshold"] ?? "",
              })}
              control={
                <Input
                  type="number"
                  min={0}
                  max={100}
                  aria-label={t("configLowQueueThreshold")}
                  value={draft.schedule.low_queue_threshold}
                  disabled={isFieldLocked("schedule.low_queue_threshold")}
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
                              low_queue_threshold: Math.max(
                                0,
                                Math.min(100, Math.round(value)),
                              ),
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
            icon={Trash2}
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
            title={t("configRateLimitRate")}
            subtitle={t("configRateLimitRateHint")}
          >
            <div className="grid grid-cols-1 gap-3 px-2.5 py-2.5 sm:grid-cols-2 sm:px-3">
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

        {/* Tab: Anti-Ad Filter, Deduplication & Backlog */}
        <TabsContent value="protection" className="mt-3.5 space-y-4">
          <SettingCard
            icon={ShieldAlert}
            title={t("configFilterTitle")}
            subtitle={t("configFilterHint")}
          >
            <SettingRow
              label={t("configFilterEnabled")}
              envName={envOverrides["filter.enabled"]}
              envBadgeText={t("configEnvBadge", {
                name: envOverrides["filter.enabled"] ?? "",
              })}
              control={
                <div className="flex sm:justify-end">
                  <Switch
                    checked={draft.filter.enabled}
                    disabled={isFieldLocked("filter.enabled")}
                    aria-label={t("configFilterEnabled")}
                    onCheckedChange={(checked) =>
                      setDraft((current) =>
                        current
                          ? {
                              ...current,
                              filter: { ...current.filter, enabled: checked },
                            }
                          : current,
                      )
                    }
                  />
                </div>
              }
            />

            <SettingRow
              label={t("configFilterSkipErid")}
              hint={t("configFilterSkipEridHint")}
              envName={envOverrides["filter.skip_erid"]}
              envBadgeText={t("configEnvBadge", {
                name: envOverrides["filter.skip_erid"] ?? "",
              })}
              control={
                <div className="flex sm:justify-end">
                  <Switch
                    checked={draft.filter.skip_erid}
                    disabled={isFieldLocked("filter.skip_erid")}
                    aria-label={t("configFilterSkipErid")}
                    onCheckedChange={(checked) =>
                      setDraft((current) =>
                        current
                          ? {
                              ...current,
                              filter: { ...current.filter, skip_erid: checked },
                            }
                          : current,
                      )
                    }
                  />
                </div>
              }
            />

            <SettingRow
              icon={Link2}
              label={t("configFilterSkipLinks")}
              hint={t("configFilterSkipLinksHint")}
              envName={envOverrides["filter.skip_links"]}
              envBadgeText={t("configEnvBadge", {
                name: envOverrides["filter.skip_links"] ?? "",
              })}
              control={
                <div className="flex sm:justify-end">
                  <Switch
                    checked={draft.filter.skip_links}
                    disabled={isFieldLocked("filter.skip_links")}
                    aria-label={t("configFilterSkipLinks")}
                    onCheckedChange={(checked) =>
                      setDraft((current) =>
                        current
                          ? {
                              ...current,
                              filter: { ...current.filter, skip_links: checked },
                            }
                          : current,
                      )
                    }
                  />
                </div>
              }
            />

            <SettingRow
              icon={MousePointerClick}
              label={t("configFilterSkipButtons")}
              hint={t("configFilterSkipButtonsHint")}
              envName={envOverrides["filter.skip_buttons"]}
              envBadgeText={t("configEnvBadge", {
                name: envOverrides["filter.skip_buttons"] ?? "",
              })}
              control={
                <div className="flex sm:justify-end">
                  <Switch
                    checked={draft.filter.skip_buttons}
                    disabled={isFieldLocked("filter.skip_buttons")}
                    aria-label={t("configFilterSkipButtons")}
                    onCheckedChange={(checked) =>
                      setDraft((current) =>
                        current
                          ? {
                              ...current,
                              filter: {
                                ...current.filter,
                                skip_buttons: checked,
                              },
                            }
                          : current,
                      )
                    }
                  />
                </div>
              }
            />

            <div className="space-y-2.5 px-2.5 py-2.5 sm:px-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="text-[15px] leading-[1.35] font-medium text-text">
                    {t("configFilterStopWords")}
                  </span>
                  <p className="text-[13px] leading-[1.4] text-text-secondary">
                    {t("configFilterStopWordsHint")}
                  </p>
                </div>
                <EnvOverrideBadge
                  envName={envOverrides["filter.stop_words"]}
                  label={t("configEnvBadge", {
                    name: envOverrides["filter.stop_words"] ?? "",
                  })}
                />
              </div>

              <form
                onSubmit={handleAddStopWords}
                className="flex min-w-0 items-center gap-2 rounded-full border border-border/50 bg-surface-2/65 py-1 pr-1 pl-3.5 transition-colors duration-150 focus-within:border-accent focus-within:bg-surface/85 dark:bg-white/[0.06]"
              >
                <input
                  type="text"
                  value={stopWordInput}
                  onChange={(event) => setStopWordInput(event.target.value)}
                  placeholder={t("configFilterStopWordsPlaceholder")}
                  aria-label={t("configFilterStopWords")}
                  disabled={isFieldLocked("filter.stop_words")}
                  className="h-8 min-w-0 flex-1 bg-transparent text-[13px] text-text placeholder:text-text-secondary focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
                />
                <button
                  type="submit"
                  aria-label={t("confirm")}
                  disabled={
                    !stopWordInput.trim() || isFieldLocked("filter.stop_words")
                  }
                  className="tap-pressable inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full bg-[#3390EC] text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-[#766AC8]"
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                </button>
              </form>

              {draft.filter.stop_words.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {draft.filter.stop_words.map((word) => (
                    <span
                      key={word}
                      className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-border/50 bg-surface/75 py-1 pr-1.5 pl-3 text-[13px] text-text dark:bg-white/[0.08]"
                    >
                      <span className="truncate">{word}</span>
                      <button
                        type="button"
                        aria-label={`${t("remove")} ${word}`}
                        disabled={isFieldLocked("filter.stop_words")}
                        onClick={() =>
                          setDraft((current) =>
                            current
                              ? {
                                  ...current,
                                  filter: {
                                    ...current.filter,
                                    stop_words:
                                      current.filter.stop_words.filter(
                                        (item) => item !== word,
                                      ),
                                  },
                                }
                              : current,
                          )
                        }
                        className="inline-flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded-full text-text-secondary transition-colors hover:bg-danger-soft hover:text-danger-ink disabled:cursor-not-allowed disabled:opacity-35"
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </span>
                  ))}
                </div>
              ) : null}
            </div>

            <SettingRow
              label={t("configFilterStopRegex")}
              hint={t("configFilterStopRegexHint")}
              envName={envOverrides["filter.stop_regex"]}
              envBadgeText={t("configEnvBadge", {
                name: envOverrides["filter.stop_regex"] ?? "",
              })}
              control={
                <Input
                  value={draft.filter.stop_regex}
                  aria-label={t("configFilterStopRegex")}
                  disabled={isFieldLocked("filter.stop_regex")}
                  onChange={(event) =>
                    setDraft((current) =>
                      current
                        ? {
                            ...current,
                            filter: {
                              ...current.filter,
                              stop_regex: event.target.value,
                            },
                          }
                        : current,
                    )
                  }
                  className="font-mono text-[13px]"
                />
              }
            />
          </SettingCard>

          <SettingCard
            icon={ScanSearch}
            title={t("configDedupTitle")}
            subtitle={t("configDedupHint")}
          >
            <SettingRow
              label={t("configDedupEnabled")}
              envName={envOverrides["deduplication.enabled"]}
              envBadgeText={t("configEnvBadge", {
                name: envOverrides["deduplication.enabled"] ?? "",
              })}
              control={
                <div className="flex sm:justify-end">
                  <Switch
                    checked={draft.deduplication.enabled}
                    disabled={isFieldLocked("deduplication.enabled")}
                    aria-label={t("configDedupEnabled")}
                    onCheckedChange={(checked) =>
                      setDraft((current) =>
                        current
                          ? {
                              ...current,
                              deduplication: {
                                ...current.deduplication,
                                enabled: checked,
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
              label={t("configDedupThreshold")}
              hint={t("configDedupThresholdHint")}
              envName={envOverrides["deduplication.hamming_threshold"]}
              envBadgeText={t("configEnvBadge", {
                name: envOverrides["deduplication.hamming_threshold"] ?? "",
              })}
              control={
                <Input
                  type="number"
                  min={0}
                  max={32}
                  aria-label={t("configDedupThreshold")}
                  value={draft.deduplication.hamming_threshold}
                  disabled={isFieldLocked("deduplication.hamming_threshold")}
                  onChange={(event) => {
                    const value = Number(event.target.value);
                    if (Number.isNaN(value)) {
                      return;
                    }
                    setDraft((current) =>
                      current
                        ? {
                            ...current,
                            deduplication: {
                              ...current.deduplication,
                              hamming_threshold: Math.max(
                                0,
                                Math.min(32, Math.round(value)),
                              ),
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
            icon={Trash2}
            title={t("configBacklogTitle")}
            subtitle={t("configBacklogHint")}
          >
            <SettingRow
              label={t("configBacklogAutoTrashDays")}
              hint={t("configBacklogAutoTrashDaysHint")}
              envName={envOverrides["backlog.auto_trash_days"]}
              envBadgeText={t("configEnvBadge", {
                name: envOverrides["backlog.auto_trash_days"] ?? "",
              })}
              control={
                <Input
                  type="number"
                  min={0}
                  max={3650}
                  aria-label={t("configBacklogAutoTrashDays")}
                  value={draft.backlog.auto_trash_days}
                  disabled={isFieldLocked("backlog.auto_trash_days")}
                  onChange={(event) => {
                    const value = Number(event.target.value);
                    if (Number.isNaN(value)) {
                      return;
                    }
                    setDraft((current) =>
                      current
                        ? {
                            ...current,
                            backlog: {
                              auto_trash_days: Math.max(
                                0,
                                Math.min(3650, Math.round(value)),
                              ),
                            },
                          }
                        : current,
                    );
                  }}
                />
              }
            />
          </SettingCard>
        </TabsContent>

        {/* Tab 3: Branding & OCR */}
        <TabsContent value="media" className="mt-3.5 space-y-4">
          <SettingCard
            icon={Tag}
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
            icon={ScanText}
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
            icon={Upload}
            title={t("configWmUploadTitle")}
            subtitle={t("configWmUploadHint")}
          >
            <div className="flex flex-wrap items-center justify-between gap-3 px-2.5 py-2.5 sm:px-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[13px] font-medium text-text-secondary">
                  {t("configWmUploadTarget")}:
                </span>
                <div
                  role="group"
                  aria-label={t("configWmUploadTarget")}
                  className="inline-flex items-center gap-0.5 rounded-full bg-black/[0.05] p-0.5 dark:bg-white/[0.07]"
                >
                  {(
                    [
                      { value: "both", labelKey: "configWmTargetBoth" },
                      { value: "image", labelKey: "configWmTargetImage" },
                      { value: "video", labelKey: "configWmTargetVideo" },
                    ] as const
                  ).map((opt) => {
                    const active = wmUploadTarget === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        aria-pressed={active}
                        disabled={uploadWmMutation.isPending}
                        onClick={() => setWmUploadTarget(opt.value)}
                        className={cn(
                          "tap-pressable inline-flex h-7 cursor-pointer items-center justify-center rounded-full px-3 text-xs font-medium transition-colors duration-150",
                          active
                            ? "bg-surface text-tg-link shadow-[0_1px_3px_rgba(0,0,0,0.1)] dark:bg-white/[0.14] dark:text-white"
                            : "text-text/75 hover:text-text",
                        )}
                      >
                        {t(opt.labelKey)}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <input
                  ref={wmFileInputRef}
                  type="file"
                  data-testid="watermark-upload-input"
                  accept=".png,.webp,.jpg,.jpeg,image/png,image/webp,image/jpeg"
                  className="sr-only"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (!file) {
                      return;
                    }
                    const formData = new FormData();
                    formData.append("file", file);
                    formData.append("target", wmUploadTarget);
                    uploadWmMutation.mutate(formData);
                  }}
                />
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  disabled={!writable || uploadWmMutation.isPending}
                  onClick={() => wmFileInputRef.current?.click()}
                >
                  <Upload className="h-4 w-4" aria-hidden="true" />
                  <span>
                    {uploadWmMutation.isPending
                      ? t("uploadUploading")
                      : t("configWmUploadButton")}
                  </span>
                </Button>
              </div>
            </div>
          </SettingCard>

          <SettingCard
            icon={ImageIcon}
            title={t("configWmImageTitle")}
            badge={
              <span className="rounded-full bg-accent-soft px-2.5 py-0.5 font-mono text-[11.5px] font-semibold text-tg-link tabular-nums">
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

            <div className="grid grid-cols-1 gap-3 px-2.5 py-2.5 sm:grid-cols-2 sm:px-3">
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

            {/* Live 16:9 Watermark Preview */}
            <div className="space-y-2 px-2.5 py-2.5 sm:px-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-[15px] leading-[1.35] font-medium text-text">
                    {t("configWmPreviewTitle")}
                  </p>
                  <p className="text-[13px] leading-[1.4] text-text-secondary">
                    {t("configWmPreviewHint")}
                  </p>
                </div>
                <span className="font-mono text-[11.5px] text-text-secondary tabular-nums">
                  {Math.round(draft.watermark_image.size_ratio * 100)}% ·{" "}
                  {draft.watermark_image.opacity}/255
                </span>
              </div>

              <div
                data-testid="watermark-live-preview"
                className="relative aspect-video w-full overflow-hidden rounded-[16px] border border-border/50 bg-gradient-to-br from-[#3390ec]/35 via-[#8774e1]/30 to-[#4cc764]/35"
              >
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_25%_30%,rgba(255,255,255,0.28),transparent_55%),radial-gradient(circle_at_80%_75%,rgba(0,0,0,0.22),transparent_55%)]"
                />
                <div className="pointer-events-none absolute top-3 left-3 rounded-full bg-black/40 px-2.5 py-0.5 font-mono text-[11px] font-medium text-white/90 backdrop-blur-xs">
                  16:9
                </div>
                {wmPreviewError ? (
                  <div className="flex h-full w-full items-center justify-center px-4 text-center text-xs font-medium text-text-secondary">
                    {t("configWmPreviewUnavailable")}
                  </div>
                ) : (
                  <img
                    src={api.getWatermarkAssetUrl(
                      "image",
                      wmCacheBust || undefined,
                    )}
                    alt={t("configWmPreviewTitle")}
                    data-testid="watermark-live-preview-img"
                    onError={() => setWmPreviewError(true)}
                    style={{
                      width: `${Math.max(
                        1,
                        Math.min(100, draft.watermark_image.size_ratio * 100),
                      )}%`,
                      opacity: Math.max(
                        0,
                        Math.min(1, draft.watermark_image.opacity / 255),
                      ),
                    }}
                    className="pointer-events-none absolute right-3 bottom-3 max-h-[80%] object-contain select-none"
                  />
                )}
              </div>
            </div>
          </SettingCard>

          <SettingCard
            icon={Film}
            title={t("configWmVideoTitle")}
            badge={
              <span className="rounded-full bg-accent-soft px-2.5 py-0.5 font-mono text-[11.5px] font-semibold text-tg-link tabular-nums">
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

            <div className="grid grid-cols-1 gap-3 px-2.5 py-2.5 sm:grid-cols-2 sm:px-3">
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
