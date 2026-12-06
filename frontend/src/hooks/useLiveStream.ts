import { useEffect, useRef, useSyncExternalStore } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { DashboardSummary, StreamSnapshot } from "@/lib/api";
import { getOptimisticModerationSnapshot } from "@/lib/optimistic-moderation";

const INITIAL_BACKOFF_MS = 1_000;
const MAX_BACKOFF_MS = 30_000;
const MAX_RECONNECT_ATTEMPTS = 8;

export interface LiveStreamState {
  connected: boolean;
  newPostsCount: number;
  lastSnapshot: StreamSnapshot | null;
}

let state: LiveStreamState = {
  connected: false,
  newPostsCount: 0,
  lastSnapshot: null,
};
let baselinePostsCount: number | null = null;
const listeners = new Set<() => void>();

function emitState(patch: Partial<LiveStreamState>) {
  const next: LiveStreamState = {
    connected: patch.connected ?? state.connected,
    newPostsCount: patch.newPostsCount ?? state.newPostsCount,
    lastSnapshot:
      patch.lastSnapshot !== undefined ? patch.lastSnapshot : state.lastSnapshot,
  };
  if (
    next.connected === state.connected &&
    next.newPostsCount === state.newPostsCount &&
    next.lastSnapshot === state.lastSnapshot
  ) {
    return;
  }
  state = next;
  for (const listener of listeners) {
    listener();
  }
}

function subscribeLiveStream(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getLiveStreamSnapshot(): LiveStreamState {
  return state;
}

export function acknowledgeNewPosts(): void {
  if (state.newPostsCount === 0) {
    return;
  }
  emitState({ newPostsCount: 0 });
}

export function resetLiveStreamStore(): void {
  baselinePostsCount = null;
  state = {
    connected: false,
    newPostsCount: 0,
    lastSnapshot: null,
  };
  for (const listener of listeners) {
    listener();
  }
}

export function useLiveStreamState(): LiveStreamState & {
  acknowledgeNewPosts: () => void;
} {
  const snapshot = useSyncExternalStore(
    subscribeLiveStream,
    getLiveStreamSnapshot,
    getLiveStreamSnapshot,
  );
  return {
    ...snapshot,
    acknowledgeNewPosts,
  };
}

function parseStreamSnapshot(raw: unknown): StreamSnapshot | null {
  if (typeof raw !== "string" || !raw.trim()) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") {
      return null;
    }
    const suggestions_count = Number(parsed.suggestions_count);
    const posts_count = Number(parsed.posts_count);
    const batch_count = Number(parsed.batch_count);
    const scheduled_count = Number(parsed.scheduled_count);
    const trash_count = Number(parsed.trash_count);
    if (
      !Number.isFinite(suggestions_count) ||
      !Number.isFinite(posts_count) ||
      !Number.isFinite(batch_count) ||
      !Number.isFinite(scheduled_count) ||
      !Number.isFinite(trash_count)
    ) {
      return null;
    }
    const latestRaw = parsed.latest_event_ts;
    const latest_event_ts =
      typeof latestRaw === "number" || typeof latestRaw === "string"
        ? latestRaw
        : null;
    return {
      suggestions_count: Math.max(0, Math.trunc(suggestions_count)),
      posts_count: Math.max(0, Math.trunc(posts_count)),
      batch_count: Math.max(0, Math.trunc(batch_count)),
      scheduled_count: Math.max(0, Math.trunc(scheduled_count)),
      trash_count: Math.max(0, Math.trunc(trash_count)),
      latest_event_ts,
    };
  } catch {
    return null;
  }
}

export interface UseLiveStreamOptions {
  isOnPostsPage?: boolean;
  url?: string;
}

export function useLiveStream(
  enabled: boolean,
  options?: UseLiveStreamOptions,
): LiveStreamState & { acknowledgeNewPosts: () => void } {
  const queryClient = useQueryClient();
  const isOnPostsPage = Boolean(options?.isOnPostsPage);
  const streamUrl = options?.url ?? "/api/stream";
  const isOnPostsPageRef = useRef(isOnPostsPage);

  useEffect(() => {
    isOnPostsPageRef.current = isOnPostsPage;
    if (!isOnPostsPage && state.newPostsCount > 0) {
      acknowledgeNewPosts();
    }
  }, [isOnPostsPage]);

  useEffect(() => {
    if (!enabled) {
      baselinePostsCount = null;
      emitState({ connected: false, newPostsCount: 0, lastSnapshot: null });
      return;
    }
    if (typeof EventSource === "undefined") {
      emitState({ connected: false });
      return;
    }

    let disposed = false;
    let source: EventSource | null = null;
    let reconnectTimer: number | null = null;
    let attempt = 0;

    const clearTimer = () => {
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
    };

    const closeSource = () => {
      if (source) {
        source.close();
        source = null;
      }
    };

    const connect = () => {
      if (disposed) {
        return;
      }
      closeSource();

      let es: EventSource;
      try {
        es = new EventSource(streamUrl);
      } catch {
        emitState({ connected: false });
        return;
      }
      source = es;

      const handleOpen = () => {
        if (disposed || source !== es) {
          return;
        }
        attempt = 0;
        emitState({ connected: true });
      };

      const handleSnapshot = (event: Event) => {
        if (disposed || source !== es) {
          return;
        }
        const messageEvent = event as MessageEvent<unknown>;
        const snapshot = parseStreamSnapshot(messageEvent.data);
        if (!snapshot) {
          return;
        }

        // Never fight active optimistic swipes / moderations.
        if (getOptimisticModerationSnapshot().inFlightCount > 0) {
          return;
        }

        const cachedDashboard = queryClient.getQueryData<DashboardSummary>([
          "dashboard",
        ]);
        const prevPostsCount =
          baselinePostsCount !== null
            ? baselinePostsCount
            : typeof cachedDashboard?.posts_count === "number"
              ? cachedDashboard.posts_count
              : null;

        let nextNewPostsCount = state.newPostsCount;
        if (
          isOnPostsPageRef.current &&
          prevPostsCount !== null &&
          snapshot.posts_count > prevPostsCount
        ) {
          nextNewPostsCount += snapshot.posts_count - prevPostsCount;
        }

        baselinePostsCount = snapshot.posts_count;

        if (cachedDashboard) {
          const changed =
            cachedDashboard.suggestions_count !== snapshot.suggestions_count ||
            cachedDashboard.posts_count !== snapshot.posts_count ||
            cachedDashboard.batch_count !== snapshot.batch_count ||
            cachedDashboard.scheduled_count !== snapshot.scheduled_count ||
            cachedDashboard.trash_count !== snapshot.trash_count;

          if (changed) {
            queryClient.setQueryData<DashboardSummary>(["dashboard"], {
              ...cachedDashboard,
              suggestions_count: snapshot.suggestions_count,
              posts_count: snapshot.posts_count,
              batch_count: snapshot.batch_count,
              scheduled_count: snapshot.scheduled_count,
              trash_count: snapshot.trash_count,
            });
          }
        }

        emitState({
          connected: true,
          newPostsCount: nextNewPostsCount,
          lastSnapshot: snapshot,
        });
      };

      const handleError = (event: Event) => {
        if (disposed || source !== es) {
          return;
        }
        emitState({ connected: false });
        closeSource();

        const status = (event as { status?: number }).status;
        if (status === 401 || status === 403) {
          return;
        }
        if (attempt >= MAX_RECONNECT_ATTEMPTS) {
          return;
        }
        const delay = Math.min(MAX_BACKOFF_MS, INITIAL_BACKOFF_MS * 2 ** attempt);
        attempt += 1;
        clearTimer();
        reconnectTimer = window.setTimeout(() => {
          reconnectTimer = null;
          connect();
        }, delay);
      };

      es.addEventListener("open", handleOpen);
      es.addEventListener("snapshot", handleSnapshot);
      es.addEventListener("error", handleError);
    };

    connect();

    return () => {
      disposed = true;
      clearTimer();
      closeSource();
      emitState({ connected: false });
    };
  }, [enabled, queryClient, streamUrl]);

  return useLiveStreamState();
}
