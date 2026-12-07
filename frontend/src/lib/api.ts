import type { TranslationKey } from "@/lib/i18n";

export class ApiError extends Error {
  status: number;
  detail: string;

  constructor(status: number, detail: string) {
    super(detail);
    this.status = status;
    this.detail = detail;
  }
}

export interface SessionPayload {
  user_id: number;
  username?: string | null;
  language: string;
  languages: Record<string, string>;
  default_language: string;
  bot_username: string;
}

export interface SubmitterInfo {
  is_admin: boolean;
  is_suggestion: boolean;
  user_id?: number;
  source?: string;
}

export interface MediaAsset {
  path: string;
  name: string;
  url: string;
  poster_url?: string | null;
  mime_type?: string | null;
  kind: "image" | "video";
  caption?: string | null;
  include_attribution?: boolean | null;
  source?: string | null;
  group_id?: string | null;
  trashed_at?: string | null;
  expires_at?: string | null;
}

export type MediaItem = MediaAsset;

export interface MediaGroup {
  items: MediaAsset[];
  count: number;
  is_group: boolean;
  caption?: string | null;
  include_attribution?: boolean | null;
  source?: string | null;
  submitter?: SubmitterInfo | null;
  group_id?: string | null;
  trashed_at?: string | null;
  expires_at?: string | null;
}

export interface PaginatedResponse<T> {
  items: T[];
  page: number;
  per_page: number;
  total_pages: number;
  total_items: number;
}

export type PostsAgeFilter = "all" | "24h" | "7d" | "30d" | "older_30d";

export interface PostsFilters {
  q: string;
  kind: "all" | "image" | "video";
  layout: "all" | "single" | "group";
  source: string;
  sort: "newest" | "oldest";
  age?: PostsAgeFilter;
}

export interface PostsFiltersPayload extends PostsFilters {
  sources: string[];
}

export interface PostsResponse extends PaginatedResponse<MediaGroup> {
  filters: PostsFiltersPayload;
}

export interface DashboardSummary {
  suggestions_count: number;
  batch_count: number;
  posts_count: number;
  trash_count: number;
  scheduled_count: number;
  next_scheduled_at?: string | null;
  daily: Record<string, number | string>;
  recent_events: EventEntry[];
}

export interface QueueItem {
  path: string;
  name: string;
  url: string;
  poster_url?: string | null;
  mime_type?: string | null;
  kind: "image" | "video";
  caption?: string | null;
  include_attribution?: boolean | null;
  source?: string | null;
  scheduled_at: string;
  scheduled_ts: number;
}

export interface QueuePauseState {
  paused: boolean;
  paused_until: number | null;
  indefinite: boolean;
}

export interface QueuePauseUpdatePayload {
  paused: boolean;
  duration_hours?: number | null;
  until_tomorrow?: boolean;
  indefinite?: boolean;
}

export interface PurgeStalePostsResponse {
  status: string;
  trashed_count: number;
  older_than_days: number;
}

export interface UploadMediaResponse {
  status: string;
  path: string;
  kind: "image" | "video";
  destination: string;
}

export interface WatermarkUploadResponse {
  status: string;
  path: string;
  target: string;
}

export interface StreamSnapshot {
  suggestions_count: number;
  posts_count: number;
  batch_count: number;
  scheduled_count: number;
  trash_count: number;
  latest_event_ts?: number | string | null;
}

export type BulkModerationAction = "ok" | "schedule" | "notok" | "push";

export interface PostActionResponse {
  status: string;
  result_paths?: string[];
}

export interface BulkActionResponse {
  status: string;
  processed: number;
  failed: number;
  result_groups: string[][];
}

export interface UndoBatchResponse {
  status: string;
  restored_paths: string[];
}

export interface UpdateCaptionResponse {
  status: string;
  caption: string | null;
  include_attribution?: boolean | null;
}

export interface EventEntry {
  timestamp?: string | null;
  action?: string | null;
  origin?: string | null;
  actor?: string | number | null;
  items: Array<{
    path: string;
    name: string;
    media_type?: string | null;
    submitter?: SubmitterInfo | null;
  }>;
  extra: Record<string, unknown>;
}

export interface JobRuntime {
  can_run: boolean;
  reason?: string | null;
  progress?: {
    current_key: string;
    total_key: string;
    label?: string | null;
    label_key?: TranslationKey | null;
  } | null;
  details?: Array<{
    label: string;
    label_key?: TranslationKey | null;
    value: string | number | boolean | null;
    value_key?: TranslationKey | null;
  }> | null;
  ocr_enabled?: boolean;
  languages?: string | null;
  tesseract_available?: boolean;
  tesseract_version?: string | null;
  tesseract_error?: string | null;
}

export interface JobRecord {
  name: string;
  title: string;
  description: string;
  status: "idle" | "running" | "paused" | "succeeded" | "failed";
  status_detail?: string | null;
  pause_requested?: boolean;
  current_run_started_at?: string | null;
  current_run_duration_seconds?: number | null;
  current_stats: Record<string, number | string>;
  last_run_started_at?: string | null;
  last_run_finished_at?: string | null;
  last_run_duration_seconds?: number | null;
  last_run_status?: "idle" | "running" | "paused" | "succeeded" | "failed" | null;
  last_run_stats: Record<string, number | string>;
  last_error?: string | null;
  can_run: boolean;
  can_pause?: boolean;
  can_resume?: boolean;
  runtime: JobRuntime;
}

export interface JobsPayload {
  items: JobRecord[];
}

export interface StatsPayload {
  daily: Record<string, number | string>;
  total: Record<string, number>;
  performance: Record<string, number>;
  approval_24h: number;
  approval_total: number;
  success_24h: number;
  busiest_hour: number | null;
  busiest_count: number;
  daily_errors: number;
  total_errors: number;
  source_acceptance: Array<Record<string, number | string>>;
  processing_histogram: Record<
    string,
    Array<{ label: string; count: number }>
  >;
  daily_post_counts: Array<{ date: string; count: number }>;
  activity_series: Array<{
    date: string;
    received: number;
    processed: number;
    approved: number;
    rejected: number;
    published: number;
    deliveries: number;
    scheduled: number;
    rescheduled: number;
    unscheduled: number;
    errors: number;
  }>;
  hourly_activity: Array<{
    hour: number;
    approved: number;
    rejected: number;
    published: number;
    decisions: number;
  }>;
  schedule_health: {
    avg_schedule_lead_hours: number;
    avg_schedule_delay_minutes: number;
    scheduled_publish_count: number;
    on_time_publish_rate: number;
  };
  schedule_delay_distribution: Array<{ label: string; count: number }>;
  current_batch_count: number;
  current_scheduled_count: number;
  decision_total_24h: number;
  rejection_rate_24h: number;
  error_rate_24h: number;
  publish_per_approval_24h: number;
  deliveries_per_post_24h: number;
  filtered_ads?: number;
  telegram_channel_analytics?: {
    fetched_at: string;
    expires_at: string;
    channels: Array<{
      peer: string;
      id?: number | null;
      title: string;
      username?: string | null;
      kind: string;
      error?: string;
      period?: {
        start?: string | null;
        end?: string | null;
      };
      summary_metrics: Array<{
        key: string;
        current: number;
        previous: number;
        delta: number;
        delta_pct: number;
      }>;
      ratio_metrics: Array<{
        key: string;
        part: number;
        total: number;
        percentage: number;
      }>;
      graphs: Array<{
        key: string;
        title_key: string;
        error?: string;
        stacked?: boolean;
        percentage?: boolean;
        series?: Array<{
          key: string;
          label: string;
          color?: string | null;
          type: string;
        }>;
        points?: Array<Record<string, string | number | null>>;
      }>;
      recent_posts: Array<{
        message_id: number;
        views: number;
        forwards: number;
        reactions: number;
        link?: string | null;
      }>;
    }>;
  } | null;
}

export interface LeaderboardEntry {
  source: string;
  submissions: number;
  approved: number;
  rejected: number;
  approved_pct: number;
  rejected_pct: number;
}

export interface LeaderboardPayload {
  submissions: LeaderboardEntry[];
  approved: LeaderboardEntry[];
  rejected: LeaderboardEntry[];
}

export interface EventsFilters {
  q?: string;
  origin?: string;
}

export interface EventsPayload extends PaginatedResponse<EventEntry> {
  origins?: string[];
}

export interface PublicConfigPayload {
  botUsername?: string;
  defaultLanguage?: string;
  bot_username?: string;
  default_language?: string;
}

export interface ChannelSettingsPayload {
  selected_chats: string[];
  config_path: string;
  writable: boolean;
  writable_error: string | null;
}

export interface EditableAppConfig {
  telegram: {
    target_channels: string[];
  };
  chats: {
    selected_chats: string[];
    luba_chat: string;
  };
  bot: {
    admin_ids: number[];
    prompt_target_channel: boolean;
  };
  schedule: {
    quiet_hours_start: number;
    quiet_hours_end: number;
    interval_minutes: number;
    jitter_minutes: number;
    low_queue_threshold: number;
    low_queue_alert_enabled: boolean;
  };
  filter: {
    enabled: boolean;
    stop_words: string[];
    stop_regex: string;
    skip_links: boolean;
    skip_buttons: boolean;
    skip_erid: boolean;
  };
  deduplication: {
    enabled: boolean;
    hamming_threshold: number;
  };
  backlog: {
    auto_trash_days: number;
  };
  analytics: {
    enabled: boolean;
    refresh_interval_minutes: number;
  };
  trash: {
    retention_hours: number;
  };
  rate_limit: {
    rate: number;
    capacity: number;
  };
  branding: {
    attribution: string;
    suggestion_caption: string;
  };
  ocr: {
    enabled: boolean;
    languages: string;
  };
  watermark_image: {
    path: string;
    size_ratio: number;
    opacity: number;
  };
  watermark_video: {
    path: string;
    min_size_percent: number;
    max_size_percent: number;
    min_speed: number;
    max_speed: number;
  };
  i18n: {
    default: string;
  };
  timezone: string;
}

export interface ConfigSettingsPayload {
  status?: string;
  config_path: string;
  writable: boolean;
  writable_error: string | null;
  env_overrides: Record<string, string>;
  config: EditableAppConfig;
  updated_sections?: string[];
}

export interface ConfigSettingsUpdatePayload {
  telegram?: {
    target_channels?: string[];
  };
  chats?: {
    selected_chats?: string[];
    luba_chat?: string;
  };
  bot?: {
    admin_ids?: number[];
    prompt_target_channel?: boolean;
  };
  schedule?: {
    quiet_hours_start?: number;
    quiet_hours_end?: number;
    interval_minutes?: number;
    jitter_minutes?: number;
    low_queue_threshold?: number;
    low_queue_alert_enabled?: boolean;
  };
  filter?: {
    enabled?: boolean;
    stop_words?: string[];
    stop_regex?: string;
    skip_links?: boolean;
    skip_buttons?: boolean;
    skip_erid?: boolean;
  };
  deduplication?: {
    enabled?: boolean;
    hamming_threshold?: number;
  };
  backlog?: {
    auto_trash_days?: number;
  };
  analytics?: {
    enabled?: boolean;
    refresh_interval_minutes?: number;
  };
  trash?: {
    retention_hours?: number;
  };
  rate_limit?: {
    rate?: number;
    capacity?: number;
  };
  branding?: {
    attribution?: string;
    suggestion_caption?: string;
  };
  ocr?: {
    enabled?: boolean;
    languages?: string;
  };
  watermark_image?: {
    path?: string;
    size_ratio?: number;
    opacity?: number;
  };
  watermark_video?: {
    path?: string;
    min_size_percent?: number;
    max_size_percent?: number;
    min_speed?: number;
    max_speed?: number;
  };
  i18n?: {
    default?: string;
  };
}

export function formatErrorDetail(data: unknown, fallback = "Request failed"): string {
  if (typeof data === "string") {
    return data.trim() || fallback;
  }
  if (data && typeof data === "object") {
    const record = data as Record<string, unknown>;
    const rawDetail = record.detail ?? record.message;
    if (typeof rawDetail === "string") {
      return rawDetail.trim() || fallback;
    }
    if (Array.isArray(rawDetail)) {
      const messages = rawDetail
        .map((entry) => {
          if (typeof entry === "string") {
            return entry.trim();
          }
          if (entry && typeof entry === "object") {
            const item = entry as Record<string, unknown>;
            const msg = typeof item.msg === "string" ? item.msg.trim() : "";
            const loc = Array.isArray(item.loc)
              ? item.loc
                  .filter((part) => typeof part === "string" || typeof part === "number")
                  .join(".")
              : "";
            if (msg && loc) {
              return `${loc}: ${msg}`;
            }
            if (msg) {
              return msg;
            }
          }
          return "";
        })
        .filter(Boolean);
      if (messages.length > 0) {
        return messages.join("; ");
      }
    }
    if (rawDetail && typeof rawDetail === "object") {
      try {
        return JSON.stringify(rawDetail);
      } catch {
        return fallback;
      }
    }
  }
  return fallback;
}

async function apiRequest<T>(
  input: string,
  init?: RequestInit,
): Promise<T> {
  const headers = new Headers(init?.headers);
  const isFormData =
    typeof FormData !== "undefined" && init?.body instanceof FormData;
  if (!isFormData && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const response = await fetch(input, {
    ...init,
    credentials: init?.credentials ?? "same-origin",
    headers,
  });

  if (response.status === 204) {
    return undefined as T;
  }

  const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
  const isJson = contentType.includes("application/json");
  let data: unknown;

  if (isJson) {
    try {
      data = await response.json();
    } catch {
      throw new ApiError(response.status, "Invalid JSON response from server");
    }
  } else {
    data = await response.text();
  }

  if (!response.ok) {
    const detail = formatErrorDetail(data, response.statusText || "Request failed");
    throw new ApiError(response.status, detail);
  }

  if (!isJson) {
    throw new ApiError(response.status, "Unexpected non-JSON response from server");
  }

  return data as T;
}

export const api = {
  getPublicConfig: () => apiRequest<PublicConfigPayload>("/api/config"),
  getSession: () => apiRequest<SessionPayload>("/api/session"),
  setLanguage: (language: string) =>
    apiRequest<{ status: string; language: string }>("/api/session/language", {
      method: "POST",
      body: JSON.stringify({ language }),
    }),
  logout: () => apiRequest<{ status: string }>("/logout", { method: "POST" }),
  getDashboard: () => apiRequest<DashboardSummary>("/api/dashboard"),
  getSuggestions: (page: number, sort: "newest" | "oldest" = "newest") =>
    apiRequest<PaginatedResponse<MediaGroup>>(`/api/suggestions?page=${page}&sort=${sort}`),
  getPosts: (page: number, filters?: Partial<PostsFilters>) => {
    const params = new URLSearchParams({ page: String(page) });
    if (filters?.q) {
      params.set("q", filters.q);
    }
    if (filters?.kind && filters.kind !== "all") {
      params.set("kind", filters.kind);
    }
    if (filters?.layout && filters.layout !== "all") {
      params.set("layout", filters.layout);
    }
    if (filters?.source && filters.source !== "all") {
      params.set("source", filters.source);
    }
    if (filters?.sort) {
      params.set("sort", filters.sort);
    }
    if (filters?.age && filters.age !== "all") {
      params.set("age", filters.age);
    }
    return apiRequest<PostsResponse>(`/api/posts?${params.toString()}`);
  },
  purgeStalePosts: (older_than_days: number) =>
    apiRequest<PurgeStalePostsResponse>("/api/posts/purge-stale", {
      method: "POST",
      body: JSON.stringify({ older_than_days }),
    }),
  getBatch: (page: number) =>
    apiRequest<PaginatedResponse<MediaGroup>>(`/api/batch?page=${page}`),
  getTrash: (page: number) =>
    apiRequest<PaginatedResponse<MediaGroup>>(`/api/trash?page=${page}`),
  getQueue: (page: number) =>
    apiRequest<PaginatedResponse<QueueItem>>(`/api/queue?page=${page}`),
  getEvents: (page: number, filters?: EventsFilters) => {
    const params = new URLSearchParams({ page: String(page) });
    const q = filters?.q?.trim();
    if (q) {
      params.set("q", q);
    }
    if (filters?.origin && filters.origin !== "all") {
      params.set("origin", filters.origin);
    }
    return apiRequest<EventsPayload>(`/api/events?${params.toString()}`);
  },
  getStats: () => apiRequest<StatsPayload>("/api/stats"),
  getJobs: () => apiRequest<JobsPayload>("/api/jobs"),
  getChannelSettings: () =>
    apiRequest<ChannelSettingsPayload>("/api/settings/channels"),
  updateChannelSettings: (selected_chats: string[]) =>
    apiRequest<ChannelSettingsPayload>("/api/settings/channels", {
      method: "POST",
      body: JSON.stringify({ selected_chats }),
    }),
  getConfigSettings: () =>
    apiRequest<ConfigSettingsPayload>("/api/settings/config"),
  updateConfigSettings: (payload: ConfigSettingsUpdatePayload) =>
    apiRequest<ConfigSettingsPayload>("/api/settings/config", {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  uploadWatermark: (formData: FormData) =>
    apiRequest<WatermarkUploadResponse>("/api/settings/watermark", {
      method: "POST",
      body: formData,
    }),
  getWatermarkAssetUrl: (kind: "image" | "video", cacheBust?: number) =>
    `/api/settings/watermark/asset?kind=${kind}${cacheBust ? `&t=${cacheBust}` : ""}`,
  runJob: (jobName: string) =>
    apiRequest<JobRecord>(`/api/jobs/${jobName}/run`, {
      method: "POST",
      body: JSON.stringify({}),
    }),
  pauseJob: (jobName: string) =>
    apiRequest<JobRecord>(`/api/jobs/${jobName}/pause`, {
      method: "POST",
      body: JSON.stringify({}),
    }),
  resumeJob: (jobName: string) =>
    apiRequest<JobRecord>(`/api/jobs/${jobName}/resume`, {
      method: "POST",
      body: JSON.stringify({}),
    }),
  getLeaderboard: () => apiRequest<LeaderboardPayload>("/api/leaderboard"),
  postAction: (payload: {
    action: string;
    origin: string;
    path?: string;
    paths?: string[];
  }) =>
    apiRequest<PostActionResponse>("/api/actions", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  bulkAction: (payload: {
    action: BulkModerationAction;
    origin: string;
    groups: string[][];
  }) =>
    apiRequest<BulkActionResponse>("/api/actions/bulk", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  undoBatch: (paths: string[]) =>
    apiRequest<UndoBatchResponse>("/api/batch/undo", {
      method: "POST",
      body: JSON.stringify({ paths }),
    }),
  updateCaption: (payload: {
    paths: string[];
    caption?: string | null;
    include_attribution?: boolean;
  }) =>
    apiRequest<UpdateCaptionResponse>("/api/media/caption", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  sendBatch: () =>
    apiRequest<{ status: string; processed_groups: number }>("/api/batch/send", {
      method: "POST",
      body: JSON.stringify({}),
    }),
  scheduleAllBatch: () =>
    apiRequest<{ status: string; scheduled_count: number }>(
      "/api/batch/schedule-all",
      {
        method: "POST",
        body: JSON.stringify({}),
      },
    ),
  uploadMedia: (formData: FormData) =>
    apiRequest<UploadMediaResponse>("/api/upload", {
      method: "POST",
      body: formData,
    }),
  manualSchedule: (payload: {
    scheduled_at: string;
    origin: string;
    path?: string;
    paths?: string[];
  }) =>
    apiRequest<{ status: string; scheduled: number }>(
      "/api/batch/manual-schedule",
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    ),
  scheduleQueue: (path: string, scheduled_at: string) =>
    apiRequest<{ status: string }>("/api/queue/schedule", {
      method: "POST",
      body: JSON.stringify({ path, scheduled_at }),
    }),
  unscheduleQueue: (path: string) =>
    apiRequest<{ status: string }>("/api/queue/unschedule", {
      method: "POST",
      body: JSON.stringify({ path }),
    }),
  getQueuePause: () => apiRequest<QueuePauseState>("/api/queue/pause"),
  setQueuePause: (payload: QueuePauseUpdatePayload) =>
    apiRequest<{ status: string } & QueuePauseState>("/api/queue/pause", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  reorderQueue: (paths: string[]) =>
    apiRequest<{ status: string; count: number }>("/api/queue/reorder", {
      method: "POST",
      body: JSON.stringify({ paths }),
    }),
  restoreTrash: (paths: string[]) =>
    apiRequest<{ status: string; restored: number }>("/api/trash/restore", {
      method: "POST",
      body: JSON.stringify({ paths }),
    }),
  deleteTrash: (paths: string[]) =>
    apiRequest<{ status: string; deleted: number }>("/api/trash/delete", {
      method: "POST",
      body: JSON.stringify({ paths }),
    }),
  resetEvents: () =>
    apiRequest<{ status: string }>("/api/events/reset", {
      method: "POST",
      body: JSON.stringify({}),
    }),
  resetStats: () =>
    apiRequest<{ status: string; message: string }>("/api/stats/reset", {
      method: "POST",
      body: JSON.stringify({}),
    }),
  resetLeaderboard: () =>
    apiRequest<{ status: string; message: string }>("/api/leaderboard/reset", {
      method: "POST",
      body: JSON.stringify({}),
    }),
};
