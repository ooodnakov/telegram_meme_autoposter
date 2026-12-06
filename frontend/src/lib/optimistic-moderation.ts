import { useSyncExternalStore } from "react";
import type { QueryClient, QueryKey } from "@tanstack/react-query";
import {
  api,
  type DashboardSummary,
  type MediaGroup,
  type PaginatedResponse,
  type QueueItem,
} from "@/lib/api";
import type { TranslationKey } from "@/lib/i18n";
import {
  tgToast,
  type TelegramToastAction,
  type TelegramToastIntent,
} from "@/lib/telegram-toast";

export type OptimisticScope =
  | "posts"
  | "suggestions"
  | "batch"
  | "queue"
  | "trash";

export type ModerationActionKind =
  | "ok"
  | "notok"
  | "push"
  | "schedule"
  | "remove_batch";

export type DashboardCountKey = keyof Pick<
  DashboardSummary,
  | "posts_count"
  | "suggestions_count"
  | "batch_count"
  | "scheduled_count"
  | "trash_count"
>;

export type DashboardCountDeltas = Partial<Record<DashboardCountKey, number>>;

export const ALL_MODERATION_INVALIDATION_KEYS = [
  "dashboard",
  "posts",
  "suggestions",
  "swipe-review",
  "batch",
  "queue",
  "trash",
  "stats",
  "events",
  "leaderboard",
] as const;

export const UNDO_INVALIDATION_KEYS = [
  "posts",
  "suggestions",
  "swipe-review",
  "batch",
  "queue",
  "trash",
  "dashboard",
  "stats",
  "events",
] as const;

export const UNDO_TOAST_DURATION_MS = 6000;

export type UndoableModerationAction = "ok" | "schedule" | "notok";

export interface ModerationUndoConfig {
  action: UndoableModerationAction;
  label: string;
  successTitle: string;
  errorTitle: string;
  description?: string;
  source?: string;
}

const ALL_SCOPES: readonly OptimisticScope[] = [
  "posts",
  "suggestions",
  "batch",
  "queue",
  "trash",
];

const SCOPE_QUERY_PREFIXES: Record<
  OptimisticScope,
  ReadonlyArray<readonly unknown[]>
> = {
  posts: [["posts"], ["swipe-review", "posts"]],
  suggestions: [["suggestions"], ["swipe-review", "suggestions"]],
  batch: [["batch"]],
  queue: [["queue"]],
  trash: [["trash"]],
};

export interface OptimisticModerationSnapshot {
  inFlightPaths: ReadonlySet<string>;
  settledHiddenPaths: ReadonlySet<string>;
  inFlightByScope: Readonly<Record<OptimisticScope, ReadonlySet<string>>>;
  settledHiddenByScope: Readonly<Record<OptimisticScope, ReadonlySet<string>>>;
  inFlightCount: number;
  scopeCounts: Readonly<Record<OptimisticScope, number>>;
  updatingQueuePaths: ReadonlySet<string>;
}

function createScopeSets(): Record<OptimisticScope, Set<string>> {
  return {
    posts: new Set<string>(),
    suggestions: new Set<string>(),
    batch: new Set<string>(),
    queue: new Set<string>(),
    trash: new Set<string>(),
  };
}

function createScopeCounts(): Record<OptimisticScope, number> {
  return {
    posts: 0,
    suggestions: 0,
    batch: 0,
    queue: 0,
    trash: 0,
  };
}

let inFlightByScope = createScopeSets();
let settledHiddenByScope = createScopeSets();
let scopeCounts = createScopeCounts();
let inFlightCount = 0;
let updatingQueuePaths = new Set<string>();
const rescheduleVersionByPath = new Map<string, number>();
const rescheduleInFlightByPath = new Map<string, number>();
const rescheduleBaselineByPath = new Map<
  string,
  Array<{
    queryKey: QueryKey;
    scheduled_at: string;
    scheduled_ts: number;
  }>
>();
const pendingInvalidationKeys = new Set<string>();
let invalidationGeneration = 0;
let storeEpoch = 0;
const listeners = new Set<() => void>();

function buildSnapshot(): OptimisticModerationSnapshot {
  const flatInFlight = new Set<string>();
  const flatSettled = new Set<string>();
  const clonedInFlight = {} as Record<OptimisticScope, ReadonlySet<string>>;
  const clonedSettled = {} as Record<OptimisticScope, ReadonlySet<string>>;

  for (const scope of ALL_SCOPES) {
    const scopeInFlight = new Set(inFlightByScope[scope]);
    const scopeSettled = new Set(settledHiddenByScope[scope]);
    clonedInFlight[scope] = scopeInFlight;
    clonedSettled[scope] = scopeSettled;
    for (const path of scopeInFlight) {
      flatInFlight.add(path);
    }
    for (const path of scopeSettled) {
      flatSettled.add(path);
    }
  }

  return {
    inFlightPaths: flatInFlight,
    settledHiddenPaths: flatSettled,
    inFlightByScope: clonedInFlight,
    settledHiddenByScope: clonedSettled,
    inFlightCount,
    scopeCounts: { ...scopeCounts },
    updatingQueuePaths: new Set(updatingQueuePaths),
  };
}

let currentSnapshot: OptimisticModerationSnapshot = buildSnapshot();

function notifyListeners() {
  currentSnapshot = buildSnapshot();
  for (const listener of listeners) {
    listener();
  }
}

export function subscribeOptimisticModeration(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getOptimisticModerationSnapshot(): OptimisticModerationSnapshot {
  return currentSnapshot;
}

export function useOptimisticModeration(): OptimisticModerationSnapshot {
  return useSyncExternalStore(
    subscribeOptimisticModeration,
    getOptimisticModerationSnapshot,
    getOptimisticModerationSnapshot,
  );
}

/**
 * Cleanly resets all optimistic moderation tracking state.
 * Exported for deterministic Vitest teardown so tests never leak state.
 */
export function resetOptimisticModerationStore(): void {
  storeEpoch += 1;
  invalidationGeneration = 0;
  inFlightByScope = createScopeSets();
  settledHiddenByScope = createScopeSets();
  scopeCounts = createScopeCounts();
  inFlightCount = 0;
  updatingQueuePaths = new Set<string>();
  rescheduleVersionByPath.clear();
  rescheduleInFlightByPath.clear();
  rescheduleBaselineByPath.clear();
  pendingInvalidationKeys.clear();
  notifyListeners();
}

export function truncateToastText(raw: string, maxLength = 64): string {
  const normalized = raw.replace(/\s+/g, " ").trim();
  if (!normalized) {
    return "";
  }
  if (normalized.length <= maxLength) {
    return normalized;
  }
  return `${normalized.slice(0, Math.max(1, maxLength - 1)).trimEnd()}…`;
}

function getPathBasename(path?: string | null): string {
  if (!path) {
    return "";
  }
  const normalized = path.replace(/\\/g, "/");
  const segments = normalized.split("/").filter(Boolean);
  return segments[segments.length - 1] ?? path;
}

const AUTO_GENERATED_FILENAME_RE =
  /^(?:batch_)?processed_(?:photo|video|media|animation)_/i;

export interface ToastMediaLabels {
  photo: string;
  video: string;
  album: string;
}

export interface FormattedToastPayload {
  description?: string;
  source?: string;
}

function getReadableFallbackLabel(
  firstName: string,
  kind?: string | null,
  extraCount = 0,
  mediaLabels?: ToastMediaLabels,
): string | undefined {
  if (!firstName || AUTO_GENERATED_FILENAME_RE.test(firstName)) {
    const isVideo = kind === "video" || /video/i.test(firstName);
    if (extraCount > 0) {
      const albumLabel = mediaLabels?.album ?? "Album";
      return `${albumLabel} (${extraCount + 1})`;
    }
    return isVideo
      ? (mediaLabels?.video ?? "Video")
      : (mediaLabels?.photo ?? "Photo");
  }

  const truncatedName = truncateToastText(firstName, 44);
  return extraCount > 0 ? `${truncatedName} (+${extraCount})` : truncatedName;
}

export function formatMediaGroupToastPayload(
  group?: MediaGroup | null,
  fallbackPaths?: readonly string[],
  mediaLabels?: ToastMediaLabels,
): FormattedToastPayload {
  const rawCaption = group?.caption || group?.items[0]?.caption || "";
  const caption = truncateToastText(rawCaption, 60);
  const firstItem = group?.items[0];
  const firstName =
    firstItem?.name || getPathBasename(fallbackPaths?.[0]);
  const source = (group?.source || firstItem?.source || "").trim() || undefined;
  const extraCount =
    group && group.items.length > 1 ? group.items.length - 1 : 0;

  const description =
    caption ||
    (firstItem || firstName
      ? getReadableFallbackLabel(firstName, firstItem?.kind, extraCount, mediaLabels)
      : undefined);

  return {
    description: description && description !== source ? description : undefined,
    source,
  };
}

export function formatMediaGroupToastDescription(
  group?: MediaGroup | null,
  fallbackPaths?: readonly string[],
  mediaLabels?: ToastMediaLabels,
): string | undefined {
  const { description, source } = formatMediaGroupToastPayload(
    group,
    fallbackPaths,
    mediaLabels,
  );
  if (description && source) {
    return `${description} · ${source}`;
  }
  return description ?? source;
}

export function formatQueueItemToastPayload(
  item?: QueueItem | null,
  prefix?: string,
  mediaLabels?: ToastMediaLabels,
): FormattedToastPayload {
  const rawCaption = item?.caption || "";
  const caption = truncateToastText(rawCaption, 52);
  const rawName = item?.name || getPathBasename(item?.path);
  const label =
    caption ||
    (item || rawName
      ? getReadableFallbackLabel(rawName, item?.kind, 0, mediaLabels)
      : undefined);
  const source = item?.source?.trim() || undefined;

  const parts: string[] = [];
  if (prefix?.trim()) {
    parts.push(prefix.trim());
  }
  if (label && label !== source) {
    parts.push(label);
  }

  return {
    description: parts.length > 0 ? parts.join(" · ") : undefined,
    source,
  };
}

export function formatQueueItemToastDescription(
  item?: QueueItem | null,
  prefix?: string,
  mediaLabels?: ToastMediaLabels,
): string | undefined {
  const { description, source } = formatQueueItemToastPayload(
    item,
    prefix,
    mediaLabels,
  );
  if (description && source && !prefix) {
    return `${description} · ${source}`;
  }
  return description ?? source;
}

export function getModerationActionToastIntent(
  action: ModerationActionKind,
): TelegramToastIntent {
  switch (action) {
    case "ok":
      return "batch";
    case "schedule":
      return "schedule";
    case "push":
      return "publish";
    case "notok":
      return "reject";
    case "remove_batch":
      return "delete";
  }
}

export function getModerationActionToastKey(
  action: ModerationActionKind,
): TranslationKey {
  switch (action) {
    case "ok":
      return "toastSentToBatch";
    case "schedule":
      return "toastScheduled";
    case "push":
      return "toastPublished";
    case "notok":
      return "toastRejected";
    case "remove_batch":
      return "toastRemovedFromBatch";
  }
}

export function getModerationDashboardDeltas(
  origin: "posts" | "suggestions" | "batch",
  action: ModerationActionKind,
): DashboardCountDeltas {
  if (origin === "posts") {
    switch (action) {
      case "ok":
        return { posts_count: -1, batch_count: 1 };
      case "schedule":
        return { posts_count: -1, scheduled_count: 1 };
      case "push":
        return { posts_count: -1 };
      case "notok":
        return { posts_count: -1, trash_count: 1 };
      case "remove_batch":
        return {};
    }
  }

  if (origin === "suggestions") {
    switch (action) {
      case "ok":
        return { suggestions_count: -1, batch_count: 1 };
      case "schedule":
        return { suggestions_count: -1, scheduled_count: 1 };
      case "push":
        return { suggestions_count: -1 };
      case "notok":
        return { suggestions_count: -1, trash_count: 1 };
      case "remove_batch":
        return {};
    }
  }

  // origin === "batch"
  switch (action) {
    case "push":
      return { batch_count: -1 };
    case "remove_batch":
      return { batch_count: -1, posts_count: 1 };
    case "schedule":
      return { batch_count: -1, scheduled_count: 1 };
    default:
      return { batch_count: -1 };
  }
}

export function scaleDashboardDeltas(
  deltas: DashboardCountDeltas,
  factor: number,
): DashboardCountDeltas {
  const safeFactor = Math.max(0, Math.trunc(factor));
  if (safeFactor === 1) {
    return deltas;
  }
  const scaled: DashboardCountDeltas = {};
  for (const key of Object.keys(deltas) as DashboardCountKey[]) {
    const value = deltas[key];
    if (typeof value === "number" && value !== 0) {
      scaled[key] = value * safeFactor;
    }
  }
  return scaled;
}

export function isPathHiddenInScope(
  snapshot: OptimisticModerationSnapshot,
  scope: OptimisticScope,
  path: string,
): boolean {
  return (
    snapshot.inFlightByScope[scope].has(path) ||
    snapshot.settledHiddenByScope[scope].has(path)
  );
}

export function isMediaGroupHidden(
  snapshot: OptimisticModerationSnapshot,
  scope: Exclude<OptimisticScope, "queue">,
  group: MediaGroup,
): boolean {
  return group.items.some((item) => isPathHiddenInScope(snapshot, scope, item.path));
}

export function getVisibleMediaGroups<T extends PaginatedResponse<MediaGroup>>(
  data: T | undefined,
  snapshot: OptimisticModerationSnapshot,
  scope: Exclude<OptimisticScope, "queue">,
): {
  items: MediaGroup[];
  totalItems: number;
  hiddenCount: number;
} {
  if (!data) {
    return { items: [], totalItems: 0, hiddenCount: 0 };
  }
  const visible = data.items.filter(
    (group) => !isMediaGroupHidden(snapshot, scope, group),
  );
  const hiddenCount = data.items.length - visible.length;
  return {
    items: visible,
    totalItems: Math.max(0, data.total_items - hiddenCount),
    hiddenCount,
  };
}

export function getVisibleQueueItems(
  data: PaginatedResponse<QueueItem> | undefined,
  snapshot: OptimisticModerationSnapshot,
): {
  items: QueueItem[];
  totalItems: number;
  hiddenCount: number;
} {
  if (!data) {
    return { items: [], totalItems: 0, hiddenCount: 0 };
  }
  const visible = data.items.filter(
    (item) => !isPathHiddenInScope(snapshot, "queue", item.path),
  );
  const hiddenCount = data.items.length - visible.length;
  return {
    items: visible,
    totalItems: Math.max(0, data.total_items - hiddenCount),
    hiddenCount,
  };
}

function groupMatchesPathSet(group: MediaGroup, pathSet: ReadonlySet<string>): boolean {
  return group.items.some((item) => pathSet.has(item.path));
}

function getGroupPathSet(group: MediaGroup): Set<string> {
  return new Set(group.items.map((item) => item.path));
}

function applyDashboardDeltas(
  queryClient: QueryClient,
  deltas?: DashboardCountDeltas,
): DashboardCountDeltas {
  const applied: DashboardCountDeltas = {};
  if (!deltas) {
    return applied;
  }

  const current = queryClient.getQueryData<DashboardSummary>(["dashboard"]);
  if (!current) {
    return applied;
  }

  const next: DashboardSummary = { ...current };
  let changed = false;

  for (const key of Object.keys(deltas) as DashboardCountKey[]) {
    const delta = deltas[key];
    if (typeof delta !== "number" || delta === 0) {
      continue;
    }
    const prevValue = typeof current[key] === "number" ? current[key] : 0;
    const nextValue = Math.max(0, prevValue + delta);
    const actualDelta = nextValue - prevValue;
    if (actualDelta !== 0) {
      next[key] = nextValue;
      applied[key] = actualDelta;
      changed = true;
    }
  }

  if (changed) {
    queryClient.setQueryData<DashboardSummary>(["dashboard"], next);
  }
  return applied;
}

function negateDashboardDeltas(deltas: DashboardCountDeltas): DashboardCountDeltas {
  const negated: DashboardCountDeltas = {};
  for (const key of Object.keys(deltas) as DashboardCountKey[]) {
    const value = deltas[key];
    if (typeof value === "number" && value !== 0) {
      negated[key] = -value;
    }
  }
  return negated;
}

function collectSettledSnapshot(): Record<OptimisticScope, string[]> {
  return {
    posts: Array.from(settledHiddenByScope.posts),
    suggestions: Array.from(settledHiddenByScope.suggestions),
    batch: Array.from(settledHiddenByScope.batch),
    queue: Array.from(settledHiddenByScope.queue),
    trash: Array.from(settledHiddenByScope.trash),
  };
}

function removeSettledSnapshot(
  settledSnapshot: Record<OptimisticScope, string[]>,
): boolean {
  let removedAny = false;
  for (const scope of ALL_SCOPES) {
    for (const path of settledSnapshot[scope]) {
      if (settledHiddenByScope[scope].delete(path)) {
        removedAny = true;
      }
    }
  }
  return removedAny;
}

async function flushPostSettleInvalidation(
  queryClient: QueryClient,
  epoch: number,
  extraKeys?: ReadonlyArray<string>,
): Promise<void> {
  if (epoch !== storeEpoch) {
    return;
  }

  const generation = ++invalidationGeneration;

  if (extraKeys) {
    for (const key of extraKeys) {
      pendingInvalidationKeys.add(key);
    }
  }

  const keysToInvalidate =
    pendingInvalidationKeys.size > 0
      ? Array.from(pendingInvalidationKeys)
      : [...ALL_MODERATION_INVALIDATION_KEYS];
  pendingInvalidationKeys.clear();

  const settledSnapshot = collectSettledSnapshot();

  try {
    await Promise.all(
      keysToInvalidate.map((key) =>
        queryClient.invalidateQueries({ queryKey: [key] }),
      ),
    );
  } finally {
    if (
      epoch === storeEpoch &&
      generation === invalidationGeneration &&
      removeSettledSnapshot(settledSnapshot)
    ) {
      notifyListeners();
    }
  }
}

function recordPendingInvalidationKeys(keys?: ReadonlyArray<string>) {
  const list = keys && keys.length > 0 ? keys : ALL_MODERATION_INVALIDATION_KEYS;
  for (const key of list) {
    pendingInvalidationKeys.add(key);
  }
}

function formatErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim()) {
    return error.message;
  }
  return typeof error === "string" && error.trim() ? error : "Request failed";
}

function invokeSafely<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return Promise.resolve(fn());
  } catch (error) {
    return Promise.reject(error);
  }
}

function isDuplicateSubmission(
  scope: OptimisticScope,
  uniquePaths: readonly string[],
): boolean {
  return uniquePaths.some(
    (path) =>
      inFlightByScope[scope].has(path) || settledHiddenByScope[scope].has(path),
  );
}

interface RemovedEntry<T> {
  item: T;
  index: number;
}

interface QueryRemovalRecord<T> {
  queryKey: QueryKey;
  entries: RemovedEntry<T>[];
}

interface QueryCountAdjustment {
  queryKey: QueryKey;
  delta: number;
}

interface CacheRemovalResult<T> {
  records: QueryRemovalRecord<T>[];
  siblingCountAdjustments: QueryCountAdjustment[];
}

function removeMatchingGroupsFromCaches(
  queryClient: QueryClient,
  scope: Exclude<OptimisticScope, "queue">,
  pathSet: ReadonlySet<string>,
): CacheRemovalResult<MediaGroup> {
  const records: QueryRemovalRecord<MediaGroup>[] = [];
  const siblingCountAdjustments: QueryCountAdjustment[] = [];
  const touchedSwipeKeys = new Set<string>();
  let removedSwipeGroupCount = 0;

  for (const prefix of SCOPE_QUERY_PREFIXES[scope]) {
    const isSwipePrefix = prefix[0] === "swipe-review";
    const matched = queryClient.getQueriesData<PaginatedResponse<MediaGroup>>({
      queryKey: prefix,
    });

    for (const [queryKey, data] of matched) {
      if (!data || !Array.isArray(data.items) || data.items.length === 0) {
        continue;
      }

      const removedEntries: RemovedEntry<MediaGroup>[] = [];
      const remaining: MediaGroup[] = [];

      data.items.forEach((group, index) => {
        if (groupMatchesPathSet(group, pathSet)) {
          removedEntries.push({ item: group, index });
        } else {
          remaining.push(group);
        }
      });

      if (removedEntries.length === 0) {
        continue;
      }

      records.push({ queryKey, entries: removedEntries });
      if (isSwipePrefix) {
        removedSwipeGroupCount += removedEntries.length;
        touchedSwipeKeys.add(JSON.stringify(queryKey));
      }

      const nextTotalItems = Math.max(0, data.total_items - removedEntries.length);
      const perPage = Math.max(1, data.per_page || 20);
      const nextTotalPages = Math.max(1, Math.ceil(nextTotalItems / perPage));

      queryClient.setQueryData<PaginatedResponse<MediaGroup>>(queryKey, {
        ...data,
        items: remaining,
        total_items: nextTotalItems,
        total_pages: nextTotalPages,
      });
    }
  }

  // Keep total_items synchronized across sibling swipe-review pages (e.g., removing a Page 2 card
  // decrements Page 1's total_items so the deck counter ticks down accurately to 0).
  if (
    removedSwipeGroupCount > 0 &&
    (scope === "posts" || scope === "suggestions")
  ) {
    const swipeQueries = queryClient.getQueriesData<
      PaginatedResponse<MediaGroup>
    >({
      queryKey: ["swipe-review", scope],
    });
    for (const [queryKey, data] of swipeQueries) {
      if (!data || touchedSwipeKeys.has(JSON.stringify(queryKey))) {
        continue;
      }
      const nextTotalItems = Math.max(0, data.total_items - removedSwipeGroupCount);
      const actualDelta = nextTotalItems - data.total_items;
      if (actualDelta === 0) {
        continue;
      }
      const perPage = Math.max(1, data.per_page || 20);
      siblingCountAdjustments.push({ queryKey, delta: actualDelta });
      queryClient.setQueryData<PaginatedResponse<MediaGroup>>(queryKey, {
        ...data,
        total_items: nextTotalItems,
        total_pages: Math.max(1, Math.ceil(nextTotalItems / perPage)),
      });
    }
  }

  return { records, siblingCountAdjustments };
}

function restoreRemovedGroupsToCaches(
  queryClient: QueryClient,
  removal: CacheRemovalResult<MediaGroup>,
): void {
  for (const record of removal.records) {
    const current = queryClient.getQueryData<PaginatedResponse<MediaGroup>>(
      record.queryKey,
    );
    if (!current || !Array.isArray(current.items)) {
      continue;
    }

    const nextItems = [...current.items];
    let restoredCount = 0;

    const sortedEntries = [...record.entries].sort((a, b) => a.index - b.index);
    for (const { item, index } of sortedEntries) {
      const itemPaths = getGroupPathSet(item);
      const alreadyPresent = nextItems.some((existing) =>
        groupMatchesPathSet(existing, itemPaths),
      );
      if (alreadyPresent) {
        continue;
      }
      const insertAt = Math.max(0, Math.min(index, nextItems.length));
      nextItems.splice(insertAt, 0, item);
      restoredCount += 1;
    }

    if (restoredCount === 0) {
      continue;
    }

    const nextTotalItems = current.total_items + restoredCount;
    const perPage = Math.max(1, current.per_page || 20);
    const nextTotalPages = Math.max(1, Math.ceil(nextTotalItems / perPage));

    queryClient.setQueryData<PaginatedResponse<MediaGroup>>(record.queryKey, {
      ...current,
      items: nextItems,
      total_items: nextTotalItems,
      total_pages: nextTotalPages,
    });
  }

  for (const adjustment of removal.siblingCountAdjustments) {
    const current = queryClient.getQueryData<PaginatedResponse<MediaGroup>>(
      adjustment.queryKey,
    );
    if (!current) {
      continue;
    }
    const nextTotalItems = Math.max(0, current.total_items - adjustment.delta);
    const perPage = Math.max(1, current.per_page || 20);
    queryClient.setQueryData<PaginatedResponse<MediaGroup>>(adjustment.queryKey, {
      ...current,
      total_items: nextTotalItems,
      total_pages: Math.max(1, Math.ceil(nextTotalItems / perPage)),
    });
  }
}

export interface OptimisticToastConfig {
  title: string;
  description?: string;
  source?: string;
  intent?: TelegramToastIntent;
}

export interface OptimisticGroupRemovalOptions {
  queryClient: QueryClient;
  scope: Exclude<OptimisticScope, "queue">;
  paths: string[];
  dashboardDeltas?: DashboardCountDeltas;
  request: () => Promise<unknown>;
  successToast: OptimisticToastConfig;
  resolveSuccessToast?: (result: unknown) => Partial<OptimisticToastConfig> | void;
  undo?: ModerationUndoConfig;
  errorToastTitle: string;
  onRollback?: () => void;
  invalidationKeys?: ReadonlyArray<string>;
}

function extractResultPaths(result: unknown): string[] {
  if (!result || typeof result !== "object") {
    return [];
  }
  const record = result as {
    result_paths?: unknown;
    result_groups?: unknown;
  };
  if (Array.isArray(record.result_paths)) {
    return record.result_paths.filter(
      (item): item is string => typeof item === "string" && item.trim().length > 0,
    );
  }
  if (Array.isArray(record.result_groups)) {
    const flattened: string[] = [];
    for (const group of record.result_groups) {
      if (Array.isArray(group)) {
        for (const item of group) {
          if (typeof item === "string" && item.trim().length > 0) {
            flattened.push(item);
          }
        }
      }
    }
    return flattened;
  }
  return [];
}

function buildUndoToastAction(
  queryClient: QueryClient,
  undo: ModerationUndoConfig,
  resultPaths: string[],
  fallbackToast: OptimisticToastConfig,
): TelegramToastAction {
  let triggered = false;
  return {
    label: undo.label,
    onClick: async () => {
      if (triggered) {
        return;
      }
      triggered = true;
      try {
        if (undo.action === "ok") {
          await api.undoBatch(resultPaths);
        } else if (undo.action === "schedule") {
          await Promise.all(resultPaths.map((itemPath) => api.unscheduleQueue(itemPath)));
        } else if (undo.action === "notok") {
          await api.restoreTrash(resultPaths);
        }
        await Promise.all(
          UNDO_INVALIDATION_KEYS.map((key) =>
            queryClient.invalidateQueries({ queryKey: [key] }),
          ),
        );
        tgToast.action(undo.successTitle, {
          description: undo.description ?? fallbackToast.description,
          source: undo.source ?? fallbackToast.source,
          intent: "restore",
        });
      } catch (error) {
        tgToast.error(undo.errorTitle, {
          description: formatErrorMessage(error),
        });
      }
    },
  };
}

/**
 * Optimistically removes a MediaGroup immediately (0ms), runs the backend
 * request in the background, emits a richColors toast once the backend settles,
 * restores cleanly on error without resurrecting concurrent sibling actions,
 * and coordinates cache invalidation once all in-flight actions finish.
 */
export function runOptimisticGroupRemoval(
  options: OptimisticGroupRemovalOptions,
): Promise<boolean> {
  const {
    queryClient,
    scope,
    paths,
    dashboardDeltas,
    request,
    successToast,
    resolveSuccessToast,
    undo,
    errorToastTitle,
    onRollback,
    invalidationKeys,
  } = options;

  const uniquePaths = Array.from(new Set(paths.filter(Boolean)));
  if (uniquePaths.length === 0 || isDuplicateSubmission(scope, uniquePaths)) {
    return Promise.resolve(false);
  }

  const epoch = storeEpoch;
  const pathSet = new Set(uniquePaths);

  for (const path of uniquePaths) {
    inFlightByScope[scope].add(path);
  }
  inFlightCount += 1;
  scopeCounts[scope] += 1;
  recordPendingInvalidationKeys(invalidationKeys);

  const removedRecords = removeMatchingGroupsFromCaches(
    queryClient,
    scope,
    pathSet,
  );
  const appliedDashboardDeltas = applyDashboardDeltas(
    queryClient,
    dashboardDeltas,
  );

  notifyListeners();

  return invokeSafely(request)
    .then((result) => {
      if (epoch !== storeEpoch) {
        return false;
      }

      for (const path of uniquePaths) {
        inFlightByScope[scope].delete(path);
        settledHiddenByScope[scope].add(path);
      }
      inFlightCount = Math.max(0, inFlightCount - 1);
      scopeCounts[scope] = Math.max(0, scopeCounts[scope] - 1);
      notifyListeners();

      const resolvedOverride = resolveSuccessToast?.(result);
      const resolvedToast: OptimisticToastConfig = resolvedOverride
        ? { ...successToast, ...resolvedOverride }
        : successToast;

      const resultPaths = undo ? extractResultPaths(result) : [];
      if (undo && resultPaths.length > 0) {
        tgToast.action(resolvedToast.title, {
          description: resolvedToast.description,
          source: resolvedToast.source,
          intent: resolvedToast.intent ?? "success",
          duration: UNDO_TOAST_DURATION_MS,
          action: buildUndoToastAction(queryClient, undo, resultPaths, resolvedToast),
        });
      } else {
        tgToast.action(resolvedToast.title, {
          description: resolvedToast.description,
          source: resolvedToast.source,
          intent: resolvedToast.intent ?? "success",
        });
      }

      if (inFlightCount === 0) {
        void flushPostSettleInvalidation(queryClient, epoch, invalidationKeys);
      }

      return true;
    })
    .catch((error: unknown) => {
      if (epoch !== storeEpoch) {
        return false;
      }

      for (const path of uniquePaths) {
        inFlightByScope[scope].delete(path);
        settledHiddenByScope[scope].delete(path);
      }
      inFlightCount = Math.max(0, inFlightCount - 1);
      scopeCounts[scope] = Math.max(0, scopeCounts[scope] - 1);

      restoreRemovedGroupsToCaches(queryClient, removedRecords);
      applyDashboardDeltas(
        queryClient,
        negateDashboardDeltas(appliedDashboardDeltas),
      );
      onRollback?.();
      notifyListeners();

      tgToast.error(errorToastTitle, {
        description: formatErrorMessage(error),
      });

      if (inFlightCount === 0) {
        void flushPostSettleInvalidation(queryClient, epoch, invalidationKeys);
      } else {
        const immediateKeys = new Set<string>(["dashboard", scope]);
        if (scope === "posts" || scope === "suggestions") {
          immediateKeys.add("swipe-review");
        }
        void Promise.all(
          Array.from(immediateKeys).map((key) =>
            queryClient.invalidateQueries({ queryKey: [key] }),
          ),
        );
      }

      return false;
    });
}

export interface OptimisticQueueRemovalOptions {
  queryClient: QueryClient;
  path: string;
  dashboardDeltas?: DashboardCountDeltas;
  request: () => Promise<unknown>;
  successToast: OptimisticToastConfig;
  errorToastTitle: string;
  onRollback?: () => void;
  invalidationKeys?: ReadonlyArray<string>;
}

export function runOptimisticQueueRemoval(
  options: OptimisticQueueRemovalOptions,
): Promise<boolean> {
  const {
    queryClient,
    path,
    dashboardDeltas,
    request,
    successToast,
    errorToastTitle,
    onRollback,
    invalidationKeys,
  } = options;

  if (!path || isDuplicateSubmission("queue", [path])) {
    return Promise.resolve(false);
  }

  const epoch = storeEpoch;
  inFlightByScope.queue.add(path);
  inFlightCount += 1;
  scopeCounts.queue += 1;
  recordPendingInvalidationKeys(invalidationKeys);

  const removedRecords: QueryRemovalRecord<QueueItem>[] = [];
  const matched = queryClient.getQueriesData<PaginatedResponse<QueueItem>>({
    queryKey: ["queue"],
  });

  for (const [queryKey, data] of matched) {
    if (!data || !Array.isArray(data.items) || data.items.length === 0) {
      continue;
    }

    const removedEntries: RemovedEntry<QueueItem>[] = [];
    const remaining: QueueItem[] = [];

    data.items.forEach((item, index) => {
      if (item.path === path) {
        removedEntries.push({ item, index });
      } else {
        remaining.push(item);
      }
    });

    if (removedEntries.length === 0) {
      continue;
    }

    removedRecords.push({ queryKey, entries: removedEntries });

    const nextTotalItems = Math.max(0, data.total_items - removedEntries.length);
    const perPage = Math.max(1, data.per_page || 20);
    const nextTotalPages = Math.max(1, Math.ceil(nextTotalItems / perPage));

    queryClient.setQueryData<PaginatedResponse<QueueItem>>(queryKey, {
      ...data,
      items: remaining,
      total_items: nextTotalItems,
      total_pages: nextTotalPages,
    });
  }

  const appliedDashboardDeltas = applyDashboardDeltas(
    queryClient,
    dashboardDeltas,
  );
  notifyListeners();

  return invokeSafely(request)
    .then(() => {
      if (epoch !== storeEpoch) {
        return false;
      }

      inFlightByScope.queue.delete(path);
      settledHiddenByScope.queue.add(path);
      inFlightCount = Math.max(0, inFlightCount - 1);
      scopeCounts.queue = Math.max(0, scopeCounts.queue - 1);
      notifyListeners();

      tgToast.action(successToast.title, {
        description: successToast.description,
        source: successToast.source,
        intent: successToast.intent ?? "success",
      });

      if (inFlightCount === 0) {
        void flushPostSettleInvalidation(queryClient, epoch, invalidationKeys);
      }

      return true;
    })
    .catch((error: unknown) => {
      if (epoch !== storeEpoch) {
        return false;
      }

      inFlightByScope.queue.delete(path);
      settledHiddenByScope.queue.delete(path);
      inFlightCount = Math.max(0, inFlightCount - 1);
      scopeCounts.queue = Math.max(0, scopeCounts.queue - 1);

      for (const record of removedRecords) {
        const current = queryClient.getQueryData<PaginatedResponse<QueueItem>>(
          record.queryKey,
        );
        if (!current || !Array.isArray(current.items)) {
          continue;
        }
        const nextItems = [...current.items];
        let restoredCount = 0;

        for (const { item, index } of [...record.entries].sort(
          (a, b) => a.index - b.index,
        )) {
          if (nextItems.some((existing) => existing.path === item.path)) {
            continue;
          }
          nextItems.splice(Math.max(0, Math.min(index, nextItems.length)), 0, item);
          restoredCount += 1;
        }

        if (restoredCount > 0) {
          const nextTotalItems = current.total_items + restoredCount;
          const perPage = Math.max(1, current.per_page || 20);
          queryClient.setQueryData<PaginatedResponse<QueueItem>>(record.queryKey, {
            ...current,
            items: nextItems,
            total_items: nextTotalItems,
            total_pages: Math.max(1, Math.ceil(nextTotalItems / perPage)),
          });
        }
      }

      applyDashboardDeltas(
        queryClient,
        negateDashboardDeltas(appliedDashboardDeltas),
      );
      onRollback?.();
      notifyListeners();

      tgToast.error(errorToastTitle, {
        description: formatErrorMessage(error),
      });

      if (inFlightCount === 0) {
        void flushPostSettleInvalidation(queryClient, epoch, invalidationKeys);
      } else {
        void Promise.all([
          queryClient.invalidateQueries({ queryKey: ["queue"] }),
          queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
        ]);
      }

      return false;
    });
}

export interface OptimisticQueueRescheduleOptions {
  queryClient: QueryClient;
  path: string;
  scheduledAt: string;
  request: () => Promise<unknown>;
  successToast: OptimisticToastConfig;
  errorToastTitle: string;
  onRollback?: () => void;
  invalidationKeys?: ReadonlyArray<string>;
}

export function runOptimisticQueueReschedule(
  options: OptimisticQueueRescheduleOptions,
): Promise<boolean> {
  const {
    queryClient,
    path,
    scheduledAt,
    request,
    successToast,
    errorToastTitle,
    onRollback,
    invalidationKeys,
  } = options;

  if (!path) {
    return Promise.resolve(false);
  }

  const epoch = storeEpoch;
  const version = (rescheduleVersionByPath.get(path) ?? 0) + 1;
  rescheduleVersionByPath.set(path, version);
  rescheduleInFlightByPath.set(
    path,
    (rescheduleInFlightByPath.get(path) ?? 0) + 1,
  );

  updatingQueuePaths.add(path);
  inFlightCount += 1;
  scopeCounts.queue += 1;
  recordPendingInvalidationKeys(invalidationKeys);

  const parsedMs = Date.parse(scheduledAt);
  const nextScheduledTsFallback = Number.isNaN(parsedMs)
    ? null
    : Math.floor(parsedMs / 1000);
  const captureBaseline = !rescheduleBaselineByPath.has(path);
  const capturedBaseline: Array<{
    queryKey: QueryKey;
    scheduled_at: string;
    scheduled_ts: number;
  }> = [];

  const matched = queryClient.getQueriesData<PaginatedResponse<QueueItem>>({
    queryKey: ["queue"],
  });

  for (const [queryKey, data] of matched) {
    if (!data || !Array.isArray(data.items)) {
      continue;
    }

    let updated = false;
    const nextItems = data.items.map((item) => {
      if (item.path !== path) {
        return item;
      }
      updated = true;
      if (captureBaseline) {
        capturedBaseline.push({
          queryKey,
          scheduled_at: item.scheduled_at,
          scheduled_ts: item.scheduled_ts,
        });
      }
      return {
        ...item,
        scheduled_at: scheduledAt,
        scheduled_ts: nextScheduledTsFallback ?? item.scheduled_ts,
      };
    });

    if (updated) {
      queryClient.setQueryData<PaginatedResponse<QueueItem>>(queryKey, {
        ...data,
        items: nextItems,
      });
    }
  }

  if (captureBaseline) {
    rescheduleBaselineByPath.set(path, capturedBaseline);
  }

  notifyListeners();

  const finalizePathInFlight = () => {
    const remaining = Math.max(0, (rescheduleInFlightByPath.get(path) ?? 1) - 1);
    if (remaining === 0) {
      rescheduleInFlightByPath.delete(path);
      rescheduleBaselineByPath.delete(path);
      updatingQueuePaths.delete(path);
    } else {
      rescheduleInFlightByPath.set(path, remaining);
    }
  };

  return invokeSafely(request)
    .then(() => {
      if (epoch !== storeEpoch) {
        return false;
      }

      const isLatestVersion = rescheduleVersionByPath.get(path) === version;
      if (!isLatestVersion && rescheduleBaselineByPath.has(path)) {
        // An earlier reschedule succeeded while a newer one is still in flight;
        // advance the rollback baseline to this confirmed server timestamp.
        const currentBaseline = rescheduleBaselineByPath.get(path) ?? [];
        rescheduleBaselineByPath.set(
          path,
          currentBaseline.map((entry) => ({
            ...entry,
            scheduled_at: scheduledAt,
            scheduled_ts: nextScheduledTsFallback ?? entry.scheduled_ts,
          })),
        );
      }

      finalizePathInFlight();
      if (isLatestVersion) {
        updatingQueuePaths.delete(path);
      }
      inFlightCount = Math.max(0, inFlightCount - 1);
      scopeCounts.queue = Math.max(0, scopeCounts.queue - 1);
      notifyListeners();

      if (isLatestVersion) {
        tgToast.action(successToast.title, {
          description: successToast.description,
          source: successToast.source,
          intent: successToast.intent ?? "schedule",
        });
      }

      if (inFlightCount === 0) {
        void flushPostSettleInvalidation(queryClient, epoch, invalidationKeys);
      }

      return true;
    })
    .catch((error: unknown) => {
      if (epoch !== storeEpoch) {
        return false;
      }

      const isLatestVersion = rescheduleVersionByPath.get(path) === version;
      const baselineToRestore = isLatestVersion
        ? (rescheduleBaselineByPath.get(path) ?? [])
        : [];

      finalizePathInFlight();
      if (isLatestVersion) {
        updatingQueuePaths.delete(path);
      }
      inFlightCount = Math.max(0, inFlightCount - 1);
      scopeCounts.queue = Math.max(0, scopeCounts.queue - 1);

      if (isLatestVersion) {
        for (const prev of baselineToRestore) {
          const current = queryClient.getQueryData<PaginatedResponse<QueueItem>>(
            prev.queryKey,
          );
          if (!current || !Array.isArray(current.items)) {
            continue;
          }
          queryClient.setQueryData<PaginatedResponse<QueueItem>>(prev.queryKey, {
            ...current,
            items: current.items.map((item) =>
              item.path === path
                ? {
                    ...item,
                    scheduled_at: prev.scheduled_at,
                    scheduled_ts: prev.scheduled_ts,
                  }
                : item,
            ),
          });
        }
        onRollback?.();
        notifyListeners();

        tgToast.error(errorToastTitle, {
          description: formatErrorMessage(error),
        });

        if (inFlightCount === 0) {
          void flushPostSettleInvalidation(queryClient, epoch, invalidationKeys);
        } else {
          void Promise.all([
            queryClient.invalidateQueries({ queryKey: ["queue"] }),
            queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
          ]);
        }
      } else {
        // Superseded by a newer in-flight reschedule on the same path:
        // do not clobber the newer optimistic value or show a stale error toast.
        notifyListeners();
        if (inFlightCount === 0) {
          void flushPostSettleInvalidation(queryClient, epoch, invalidationKeys);
        }
      }

      return false;
    });
}

export interface OptimisticCaptionUpdateOptions {
  queryClient: QueryClient;
  paths: string[];
  caption: string | null;
  includeAttribution?: boolean;
  successToastTitle: string;
  errorToastTitle: string;
}

const CAPTION_MEDIA_GROUP_PREFIXES: ReadonlyArray<readonly unknown[]> = [
  ["posts"],
  ["suggestions"],
  ["swipe-review"],
  ["batch"],
];

function patchCaptionInCaches(
  queryClient: QueryClient,
  pathSet: ReadonlySet<string>,
  caption: string | null,
  includeAttribution: boolean | undefined,
): {
  groupSnapshots: Array<{ queryKey: QueryKey; data: PaginatedResponse<MediaGroup> }>;
  queueSnapshots: Array<{ queryKey: QueryKey; data: PaginatedResponse<QueueItem> }>;
} {
  const groupSnapshots: Array<{
    queryKey: QueryKey;
    data: PaginatedResponse<MediaGroup>;
  }> = [];
  const queueSnapshots: Array<{
    queryKey: QueryKey;
    data: PaginatedResponse<QueueItem>;
  }> = [];

  for (const prefix of CAPTION_MEDIA_GROUP_PREFIXES) {
    const matched = queryClient.getQueriesData<PaginatedResponse<MediaGroup>>({
      queryKey: prefix,
    });
    for (const [queryKey, data] of matched) {
      if (!data || !Array.isArray(data.items)) {
        continue;
      }
      let changed = false;
      const nextItems = data.items.map((group) => {
        if (!groupMatchesPathSet(group, pathSet)) {
          return group;
        }
        changed = true;
        return {
          ...group,
          caption,
          ...(includeAttribution !== undefined
            ? { include_attribution: includeAttribution }
            : {}),
          items: group.items.map((item) =>
            pathSet.has(item.path)
              ? {
                  ...item,
                  caption,
                  ...(includeAttribution !== undefined
                    ? { include_attribution: includeAttribution }
                    : {}),
                }
              : item,
          ),
        };
      });
      if (changed) {
        groupSnapshots.push({ queryKey, data });
        queryClient.setQueryData<PaginatedResponse<MediaGroup>>(queryKey, {
          ...data,
          items: nextItems,
        });
      }
    }
  }

  const queueMatched = queryClient.getQueriesData<PaginatedResponse<QueueItem>>({
    queryKey: ["queue"],
  });
  for (const [queryKey, data] of queueMatched) {
    if (!data || !Array.isArray(data.items)) {
      continue;
    }
    let changed = false;
    const nextItems = data.items.map((item) => {
      if (!pathSet.has(item.path)) {
        return item;
      }
      changed = true;
      return {
        ...item,
        caption,
        ...(includeAttribution !== undefined
          ? { include_attribution: includeAttribution }
          : {}),
      };
    });
    if (changed) {
      queueSnapshots.push({ queryKey, data });
      queryClient.setQueryData<PaginatedResponse<QueueItem>>(queryKey, {
        ...data,
        items: nextItems,
      });
    }
  }

  return { groupSnapshots, queueSnapshots };
}

export async function runOptimisticCaptionUpdate(
  options: OptimisticCaptionUpdateOptions,
): Promise<boolean> {
  const {
    queryClient,
    paths,
    caption,
    includeAttribution,
    successToastTitle,
    errorToastTitle,
  } = options;

  const uniquePaths = Array.from(new Set(paths.filter(Boolean)));
  if (uniquePaths.length === 0) {
    return false;
  }

  const normalizedCaption = caption?.trim() ? caption.trim() : null;
  const pathSet = new Set(uniquePaths);
  const snapshots = patchCaptionInCaches(
    queryClient,
    pathSet,
    normalizedCaption,
    includeAttribution,
  );

  try {
    const response = await api.updateCaption({
      paths: uniquePaths,
      caption: normalizedCaption,
      ...(includeAttribution !== undefined
        ? { include_attribution: includeAttribution }
        : {}),
    });
    const confirmedCaption =
      response && "caption" in response ? response.caption : normalizedCaption;
    const confirmedAttribution =
      response && typeof response.include_attribution === "boolean"
        ? response.include_attribution
        : includeAttribution;
    patchCaptionInCaches(
      queryClient,
      pathSet,
      confirmedCaption,
      confirmedAttribution,
    );
    tgToast.success(successToastTitle, {
      description: confirmedCaption
        ? truncateToastText(confirmedCaption, 60)
        : undefined,
      intent: "success",
    });
    void Promise.all([
      queryClient.invalidateQueries({ queryKey: ["posts"] }),
      queryClient.invalidateQueries({ queryKey: ["suggestions"] }),
      queryClient.invalidateQueries({ queryKey: ["swipe-review"] }),
      queryClient.invalidateQueries({ queryKey: ["batch"] }),
      queryClient.invalidateQueries({ queryKey: ["queue"] }),
    ]);
    return true;
  } catch (error) {
    for (const snap of snapshots.groupSnapshots) {
      queryClient.setQueryData(snap.queryKey, snap.data);
    }
    for (const snap of snapshots.queueSnapshots) {
      queryClient.setQueryData(snap.queryKey, snap.data);
    }
    tgToast.error(errorToastTitle, {
      description: formatErrorMessage(error),
    });
    return false;
  }
}
