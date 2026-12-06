import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  DashboardSummary,
  MediaGroup,
  PaginatedResponse,
  QueueItem,
} from "@/lib/api";
import {
  formatMediaGroupToastDescription,
  formatMediaGroupToastPayload,
  formatQueueItemToastDescription,
  formatQueueItemToastPayload,
  getModerationDashboardDeltas,
  getOptimisticModerationSnapshot,
  getVisibleMediaGroups,
  resetOptimisticModerationStore,
  runOptimisticGroupRemoval,
  runOptimisticQueueReschedule,
  truncateToastText,
} from "@/lib/optimistic-moderation";
import { createAppQueryClient } from "@/lib/query-client";

const tgToastMock = vi.hoisted(() => ({
  action: vi.fn(),
  success: vi.fn(),
  info: vi.fn(),
  error: vi.fn(),
}));

vi.mock("@/lib/telegram-toast", () => ({
  tgToast: tgToastMock,
}));

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeGroup(
  id: string,
  caption?: string | null,
  source?: string | null,
  count = 1,
): MediaGroup {
  return {
    group_id: id,
    caption: caption ?? null,
    source: source ?? null,
    count,
    is_group: count > 1,
    items: Array.from({ length: count }, (_, idx) => ({
      path: `photos/${id}-${idx + 1}.jpg`,
      name: `${id}-${idx + 1}.jpg`,
      url: `https://example.com/${id}-${idx + 1}.jpg`,
      kind: "image",
      caption: idx === 0 ? (caption ?? null) : null,
      source: source ?? null,
    })),
  };
}

describe("optimistic-moderation engine", () => {
  beforeEach(() => {
    resetOptimisticModerationStore();
    tgToastMock.action.mockReset();
    tgToastMock.success.mockReset();
    tgToastMock.info.mockReset();
    tgToastMock.error.mockReset();
  });

  it("deduplicates concurrent submissions for identical paths and isolates scopes", async () => {
    const queryClient = createAppQueryClient();
    const group = makeGroup("dup-1", "Duplicate test", "@src");

    queryClient.setQueryData<PaginatedResponse<MediaGroup>>(["posts", 1], {
      items: [group],
      page: 1,
      per_page: 20,
      total_pages: 1,
      total_items: 1,
    });

    const d1 = createDeferred<void>();
    const request = vi.fn(() => d1.promise);

    const firstPromise = runOptimisticGroupRemoval({
      queryClient,
      scope: "posts",
      paths: ["photos/dup-1-1.jpg"],
      request,
      successToast: { title: "Sent to batch" },
      errorToastTitle: "Action failed",
    });

    // Duplicate click on same path in same scope must be ignored
    const duplicateResult = await runOptimisticGroupRemoval({
      queryClient,
      scope: "posts",
      paths: ["photos/dup-1-1.jpg"],
      request,
      successToast: { title: "Sent to batch" },
      errorToastTitle: "Action failed",
    });

    expect(duplicateResult).toBe(false);
    expect(request).toHaveBeenCalledTimes(1);

    // Same path is hidden in "posts" scope, NOT in "batch" scope
    const snap = getOptimisticModerationSnapshot();
    expect(snap.inFlightCount).toBe(1);
    expect(snap.inFlightPaths.has("photos/dup-1-1.jpg")).toBe(true);
    expect(
      getVisibleMediaGroups(
        { items: [group], page: 1, per_page: 20, total_pages: 1, total_items: 1 },
        snap,
        "posts",
      ).items,
    ).toHaveLength(0);
    expect(
      getVisibleMediaGroups(
        { items: [group], page: 1, per_page: 20, total_pages: 1, total_items: 1 },
        snap,
        "batch",
      ).items,
    ).toHaveLength(1);

    d1.resolve();
    expect(await firstPromise).toBe(true);
  });

  it("keeps settled paths hidden until post-settle invalidation finishes and never inflates zero dashboard counts on rollback", async () => {
    const queryClient = createAppQueryClient();
    const g1 = makeGroup("r1", "Item one");
    const g2 = makeGroup("r2", "Item two");

    queryClient.setQueryData<DashboardSummary>(["dashboard"], {
      posts_count: 0,
      suggestions_count: 0,
      batch_count: 0,
      scheduled_count: 0,
      trash_count: 0,
      daily: {},
      recent_events: [],
    });
    queryClient.setQueryData<PaginatedResponse<MediaGroup>>(["posts", 1], {
      items: [g1, g2],
      page: 1,
      per_page: 20,
      total_pages: 1,
      total_items: 2,
    });

    const d1 = createDeferred<void>();
    const d2 = createDeferred<void>();

    const p1 = runOptimisticGroupRemoval({
      queryClient,
      scope: "posts",
      paths: ["photos/r1-1.jpg"],
      dashboardDeltas: getModerationDashboardDeltas("posts", "ok"),
      request: () => d1.promise,
      successToast: { title: "Sent to batch" },
      errorToastTitle: "Action failed",
    });

    const p2 = runOptimisticGroupRemoval({
      queryClient,
      scope: "posts",
      paths: ["photos/r2-1.jpg"],
      dashboardDeltas: getModerationDashboardDeltas("posts", "notok"),
      request: () => d2.promise,
      successToast: { title: "Rejected" },
      errorToastTitle: "Action failed",
    });

    // Resolve #1 while #2 is still in flight -> #1 moves to settledHiddenPaths
    d1.resolve();
    expect(await p1).toBe(true);
    expect(
      getOptimisticModerationSnapshot().settledHiddenPaths.has("photos/r1-1.jpg"),
    ).toBe(true);
    expect(getOptimisticModerationSnapshot().inFlightCount).toBe(1);

    // Reject #2 -> dashboard posts_count was clamped at 0 so rollback keeps it 0 (never inflated to 1)
    d2.reject(new Error("Boom"));
    expect(await p2).toBe(false);

    const dash = queryClient.getQueryData<DashboardSummary>(["dashboard"]);
    expect(dash?.posts_count).toBe(0);
    expect(dash?.trash_count).toBe(0);
    expect(dash?.batch_count).toBe(1);

    // After invalidation settles, settledHiddenPaths clears cleanly
    await Promise.resolve();
    await Promise.resolve();
    expect(getOptimisticModerationSnapshot().settledHiddenPaths.size).toBe(0);
  });

  it("ignores late-resolving promises after resetOptimisticModerationStore", async () => {
    const queryClient = createAppQueryClient();
    const d = createDeferred<void>();

    const p = runOptimisticGroupRemoval({
      queryClient,
      scope: "posts",
      paths: ["photos/stale.jpg"],
      request: () => d.promise,
      successToast: { title: "Should not fire" },
      errorToastTitle: "Should not fire",
    });

    resetOptimisticModerationStore();
    expect(getOptimisticModerationSnapshot().inFlightCount).toBe(0);

    d.resolve();
    expect(await p).toBe(false);
    expect(tgToastMock.action).not.toHaveBeenCalled();
  });

  it("formats concise toast descriptions and clean human previews for auto-generated filenames", () => {
    expect(truncateToastText("  hello   world  ", 20)).toBe("hello world");
    expect(truncateToastText("a".repeat(80), 10)).toBe(`${"a".repeat(9)}…`);

    expect(
      formatMediaGroupToastDescription(
        makeGroup("g1", "Funny caption", "@channel"),
      ),
    ).toBe("Funny caption · @channel");

    expect(
      formatMediaGroupToastDescription(makeGroup("album", null, "@chan", 4)),
    ).toBe("album-1.jpg (+3) · @chan");

    expect(
      formatMediaGroupToastPayload(
        {
          group_id: "vid-1",
          caption: null,
          source: "rand2ch",
          count: 1,
          is_group: false,
          items: [
            {
              path: "videos/processed_video_103368.mp4",
              name: "processed_video_103368.mp4",
              url: "https://example.com/processed_video_103368.mp4",
              kind: "video",
              caption: null,
              source: "rand2ch",
            },
          ],
        },
        undefined,
        { photo: "Фото", video: "Видео", album: "Альбом" },
      ),
    ).toEqual({
      source: "rand2ch",
      description: "Видео",
    });

    expect(
      formatQueueItemToastPayload(
        {
          path: "photos/processed_photo_1001_99.jpg",
          name: "processed_photo_1001_99.jpg",
          url: "https://example.com/p.jpg",
          kind: "image",
          caption: null,
          source: "jopniytt",
          scheduled_at: "2026-08-15T12:00:00Z",
          scheduled_ts: 1786795200,
        },
        "Aug 15, 12:00",
        { photo: "Photo", video: "Video", album: "Album" },
      ),
    ).toEqual({
      source: "jopniytt",
      description: "Aug 15, 12:00 · Photo",
    });

    expect(
      formatQueueItemToastDescription(
        {
          path: "photos/q.jpg",
          name: "q.jpg",
          url: "https://example.com/q.jpg",
          kind: "image",
          caption: "Scheduled post",
          source: "@src",
          scheduled_at: "2026-08-15T12:00:00Z",
          scheduled_ts: 1786795200,
        },
        "Aug 15, 12:00",
      ),
    ).toBe("Aug 15, 12:00 · Scheduled post");
  });

  it("does not clear settledHiddenPaths prematurely when an earlier invalidation flush is superseded", async () => {
    const queryClient = createAppQueryClient();
    const g1 = makeGroup("gen-1", "First");
    const g2 = makeGroup("gen-2", "Second");

    queryClient.setQueryData<PaginatedResponse<MediaGroup>>(["posts", 1], {
      items: [g1, g2],
      page: 1,
      per_page: 20,
      total_pages: 1,
      total_items: 2,
    });

    const flush1Deferred = createDeferred<void>();
    const flush2Deferred = createDeferred<void>();
    let flushIndex = 0;

    vi.spyOn(queryClient, "invalidateQueries").mockImplementation((filters) => {
      const key = (filters?.queryKey as string[] | undefined)?.[0];
      if (key === "dashboard") {
        flushIndex += 1;
      }
      return flushIndex === 1 ? flush1Deferred.promise : flush2Deferred.promise;
    });

    const d1 = createDeferred<void>();
    const p1 = runOptimisticGroupRemoval({
      queryClient,
      scope: "posts",
      paths: ["photos/gen-1-1.jpg"],
      request: () => d1.promise,
      successToast: { title: "Sent to batch" },
      errorToastTitle: "Action failed",
    });

    // Action #1 settles -> flush #1 begins
    d1.resolve();
    await p1;
    expect(
      getOptimisticModerationSnapshot().settledHiddenPaths.has("photos/gen-1-1.jpg"),
    ).toBe(true);

    // Action #2 starts & settles while flush #1 is still running -> flush #2 supersedes flush #1
    const d2 = createDeferred<void>();
    const p2 = runOptimisticGroupRemoval({
      queryClient,
      scope: "posts",
      paths: ["photos/gen-2-1.jpg"],
      request: () => d2.promise,
      successToast: { title: "Rejected" },
      errorToastTitle: "Action failed",
    });
    d2.resolve();
    await p2;

    // Flush #1 finishes/cancels early -> gen-1 MUST stay hidden until flush #2 finishes!
    flush1Deferred.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(
      getOptimisticModerationSnapshot().settledHiddenPaths.has("photos/gen-1-1.jpg"),
    ).toBe(true);
    expect(
      getOptimisticModerationSnapshot().settledHiddenPaths.has("photos/gen-2-1.jpg"),
    ).toBe(true);

    // Flush #2 finishes -> both settled paths clear cleanly
    flush2Deferred.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(getOptimisticModerationSnapshot().settledHiddenPaths.size).toBe(0);
  });

  it("handles concurrent queue reschedules safely without clobbering newer optimistic timestamps or rolling back to failed intermediate values", async () => {
    const queryClient = createAppQueryClient();
    const t0 = "2026-08-15T12:00:00.000Z";
    const t1 = "2026-08-15T13:00:00.000Z";
    const t2 = "2026-08-15T14:00:00.000Z";

    const initialItem: QueueItem = {
      path: "photos/race-q.jpg",
      name: "race-q.jpg",
      url: "https://example.com/race-q.jpg",
      kind: "image",
      caption: "Race queue item",
      source: "@src",
      scheduled_at: t0,
      scheduled_ts: Math.floor(Date.parse(t0) / 1000),
    };

    queryClient.setQueryData<PaginatedResponse<QueueItem>>(["queue", 1], {
      items: [initialItem],
      page: 1,
      per_page: 20,
      total_pages: 1,
      total_items: 1,
    });

    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
    const rollback1 = vi.fn();
    const rollback2 = vi.fn();

    const d1 = createDeferred<void>();
    const d2 = createDeferred<void>();

    const p1 = runOptimisticQueueReschedule({
      queryClient,
      path: initialItem.path,
      scheduledAt: t1,
      request: () => d1.promise,
      successToast: { title: "Schedule updated" },
      errorToastTitle: "Failed to update schedule",
      onRollback: rollback1,
    });

    const p2 = runOptimisticQueueReschedule({
      queryClient,
      path: initialItem.path,
      scheduledAt: t2,
      request: () => d2.promise,
      successToast: { title: "Schedule updated" },
      errorToastTitle: "Failed to update schedule",
      onRollback: rollback2,
    });

    expect(
      queryClient.getQueryData<PaginatedResponse<QueueItem>>(["queue", 1])
        ?.items[0].scheduled_at,
    ).toBe(t2);

    // v1 fails while v2 is still pending -> MUST NOT clobber t2, fire stale toast, or invalidate!
    d1.reject(new Error("Stale v1 error"));
    expect(await p1).toBe(false);
    expect(
      queryClient.getQueryData<PaginatedResponse<QueueItem>>(["queue", 1])
        ?.items[0].scheduled_at,
    ).toBe(t2);
    expect(rollback1).not.toHaveBeenCalled();
    expect(tgToastMock.error).not.toHaveBeenCalled();
    expect(invalidateSpy).not.toHaveBeenCalled();

    // v2 also fails -> MUST roll back to original pre-flight baseline t0 (NOT failed t1!)
    d2.reject(new Error("Latest v2 error"));
    expect(await p2).toBe(false);
    expect(
      queryClient.getQueryData<PaginatedResponse<QueueItem>>(["queue", 1])
        ?.items[0].scheduled_at,
    ).toBe(t0);
    expect(rollback2).toHaveBeenCalledTimes(1);
    expect(tgToastMock.error).toHaveBeenCalledTimes(1);
    expect(tgToastMock.error).toHaveBeenCalledWith("Failed to update schedule", {
      description: "Latest v2 error",
    });

    // Scenario B: v1 succeeds while v2 is pending, then v2 fails -> restores confirmed t1
    tgToastMock.error.mockReset();
    const d3 = createDeferred<void>();
    const d4 = createDeferred<void>();

    const p3 = runOptimisticQueueReschedule({
      queryClient,
      path: initialItem.path,
      scheduledAt: t1,
      request: () => d3.promise,
      successToast: { title: "Schedule updated" },
      errorToastTitle: "Failed to update schedule",
    });
    const p4 = runOptimisticQueueReschedule({
      queryClient,
      path: initialItem.path,
      scheduledAt: t2,
      request: () => d4.promise,
      successToast: { title: "Schedule updated" },
      errorToastTitle: "Failed to update schedule",
    });

    d3.resolve();
    expect(await p3).toBe(true);
    d4.reject(new Error("v4 failed"));
    expect(await p4).toBe(false);
    expect(
      queryClient.getQueryData<PaginatedResponse<QueueItem>>(["queue", 1])
        ?.items[0].scheduled_at,
    ).toBe(t1);
  });
});
