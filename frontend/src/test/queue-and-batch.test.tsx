import { QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MediaGroup, QueueItem } from "@/lib/api";
import { resetOptimisticModerationStore } from "@/lib/optimistic-moderation";
import { createAppQueryClient } from "@/lib/query-client";
import { SessionProvider } from "@/providers/SessionProvider";
import { ThemeProvider } from "@/providers/ThemeProvider";
import { createAppRouter } from "@/router";

const apiMock = vi.hoisted(() => ({
  getSession: vi.fn(),
  getDashboard: vi.fn(),
  getQueue: vi.fn(),
  scheduleQueue: vi.fn(),
  unscheduleQueue: vi.fn(),
  getQueuePause: vi.fn(),
  setQueuePause: vi.fn(),
  reorderQueue: vi.fn(),
  getBatch: vi.fn(),
  sendBatch: vi.fn(),
  scheduleAllBatch: vi.fn(),
  manualSchedule: vi.fn(),
  postAction: vi.fn(),
  getTrash: vi.fn(),
  restoreTrash: vi.fn(),
  deleteTrash: vi.fn(),
}));

const tgToastMock = vi.hoisted(() => ({
  action: vi.fn(),
  success: vi.fn(),
  info: vi.fn(),
  error: vi.fn(),
}));

vi.mock("sonner", () => ({
  Toaster: () => null,
}));

vi.mock("@/lib/telegram-toast", () => ({
  tgToast: tgToastMock,
}));

vi.mock("@/lib/api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api")>("@/lib/api");
  return {
    ...actual,
    api: {
      ...actual.api,
      getSession: apiMock.getSession,
      getDashboard: apiMock.getDashboard,
      getQueue: apiMock.getQueue,
      scheduleQueue: apiMock.scheduleQueue,
      unscheduleQueue: apiMock.unscheduleQueue,
      getQueuePause: apiMock.getQueuePause,
      setQueuePause: apiMock.setQueuePause,
      reorderQueue: apiMock.reorderQueue,
      getBatch: apiMock.getBatch,
      sendBatch: apiMock.sendBatch,
      scheduleAllBatch: apiMock.scheduleAllBatch,
      manualSchedule: apiMock.manualSchedule,
      postAction: apiMock.postAction,
      getTrash: apiMock.getTrash,
      restoreTrash: apiMock.restoreTrash,
      deleteTrash: apiMock.deleteTrash,
    },
  };
});

const ISO_UTC_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function renderAtRoute(initialPath: string) {
  const queryClient = createAppQueryClient();
  const router = createAppRouter(
    createMemoryHistory({ initialEntries: [initialPath] }),
  );
  const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");

  const view = render(
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <SessionProvider>
          <RouterProvider router={router} />
        </SessionProvider>
      </QueryClientProvider>
    </ThemeProvider>,
  );

  return { ...view, queryClient, router, invalidateSpy };
}

describe("QueuePage, BatchPage, and TrashPage", () => {
  beforeEach(() => {
    resetOptimisticModerationStore();
    vi.clearAllMocks();

    apiMock.getSession.mockResolvedValue({
      user_id: 1,
      username: "admin_ops",
      language: "en",
      languages: { en: "English", ru: "Русский" },
      default_language: "en",
      bot_username: "meme_bot",
    });

    apiMock.getDashboard.mockResolvedValue({
      suggestions_count: 1,
      batch_count: 2,
      posts_count: 4,
      trash_count: 1,
      scheduled_count: 1,
      daily: {},
      recent_events: [],
    });

    apiMock.getQueuePause.mockResolvedValue({
      paused: false,
      paused_until: null,
      indefinite: false,
    });
  });

  it("optimistically updates QueuePage schedule, disables Save immediately, confirms via toast, and rolls back on error", async () => {
    const queueItem: QueueItem = {
      path: "photos/scheduled-cat.jpg",
      name: "scheduled-cat.jpg",
      url: "https://example.com/scheduled-cat.jpg",
      mime_type: "image/jpeg",
      kind: "image",
      caption: "Morning cat meme",
      source: "@cats_daily",
      scheduled_at: "2026-08-15T12:00:00Z",
      scheduled_ts: 1786795200,
    };

    apiMock.getQueue.mockResolvedValue({
      items: [queueItem],
      page: 1,
      per_page: 20,
      total_pages: 1,
      total_items: 1,
    });

    const dSaveOk = createDeferred<{ status: string }>();
    const dSaveErr = createDeferred<{ status: string }>();
    apiMock.scheduleQueue
      .mockImplementationOnce(() => dSaveOk.promise)
      .mockImplementationOnce(() => dSaveErr.promise);

    renderAtRoute("/queue");

    expect(await screen.findByText("Morning cat meme")).toBeInTheDocument();
    expect(screen.getAllByTestId("queue-day-divider")).toHaveLength(1);
    const forwardedLabel = screen.getByText("Forwarded from @cats_daily");
    const queueImg = screen.getByRole("img");
    expect(forwardedLabel).toBeInTheDocument();
    expect(
      forwardedLabel.compareDocumentPosition(queueImg) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(queueImg).toHaveClass("object-contain");

    const saveButton = screen.getByRole("button", { name: "Save" });
    expect(saveButton).toHaveClass("tg-inline-btn");
    expect(saveButton).toBeDisabled();

    // Open DateTimePicker popover and select "+1 hour" preset to change datetime
    const pickerTrigger = screen
      .getAllByRole("button")
      .find((btn) => btn.getAttribute("aria-haspopup") === "dialog");
    expect(pickerTrigger).toBeDefined();
    fireEvent.click(pickerTrigger!);

    const presetBtn = await screen.findByRole("button", { name: "+1 hour" });
    fireEvent.click(presetBtn);

    expect(saveButton).toBeEnabled();
    fireEvent.click(saveButton);

    // Optimistic update: Save disables immediately BEFORE backend resolves
    expect(saveButton).toBeDisabled();
    expect(apiMock.scheduleQueue).toHaveBeenCalledTimes(1);
    const [submittedPath, submittedIso] = apiMock.scheduleQueue.mock.calls[0];
    expect(submittedPath).toBe("photos/scheduled-cat.jpg");
    expect(submittedIso).toMatch(ISO_UTC_RE);
    expect(tgToastMock.action).not.toHaveBeenCalled();

    await act(async () => {
      dSaveOk.resolve({ status: "ok" });
      await dSaveOk.promise;
    });

    await waitFor(() => {
      expect(tgToastMock.action).toHaveBeenCalledWith(
        "Schedule updated",
        expect.objectContaining({
          description: expect.stringContaining("Morning cat meme"),
          source: "@cats_daily",
          intent: "schedule",
        }),
      );
    });

    // Trigger a second reschedule that fails -> rolls back draft and fires tgToast.error
    fireEvent.click(pickerTrigger!);
    fireEvent.click(await screen.findByRole("button", { name: "+3 hours" }));
    expect(saveButton).toBeEnabled();
    fireEvent.click(saveButton);
    expect(saveButton).toBeDisabled();

    await act(async () => {
      dSaveErr.reject(new Error("Invalid schedule slot"));
    });

    await waitFor(() => {
      expect(tgToastMock.error).toHaveBeenCalledWith("Failed to update schedule", {
        description: "Invalid schedule slot",
      });
      expect(saveButton).toBeEnabled();
    });
  });

  it("optimistically removes QueuePage row on unschedule, invalidates caches on success, and rolls back on failure", async () => {
    let queueItems: QueueItem[] = [
      {
        path: "photos/return-me.jpg",
        name: "return-me.jpg",
        url: "https://example.com/return-me.jpg",
        kind: "image",
        caption: "Return to posts test",
        source: "@source_chan",
        scheduled_at: "2026-08-15T12:00:00Z",
        scheduled_ts: 1786795200,
      },
    ];

    apiMock.getQueue.mockImplementation(async () => ({
      items: queueItems,
      page: 1,
      per_page: 20,
      total_pages: 1,
      total_items: queueItems.length,
    }));

    const dFail = createDeferred<{ status: string }>();
    const dOk = createDeferred<{ status: string }>();
    apiMock.unscheduleQueue
      .mockImplementationOnce(() => dFail.promise)
      .mockImplementationOnce(() => dOk.promise);

    const { invalidateSpy } = renderAtRoute("/queue");

    expect(await screen.findByText("Return to posts test")).toBeInTheDocument();

    // First click -> row disappears immediately, then backend fails -> row restores!
    fireEvent.click(screen.getByRole("button", { name: "Return to posts" }));
    expect(screen.queryByText("Return to posts test")).not.toBeInTheDocument();

    await act(async () => {
      dFail.reject(new Error("Redis timeout"));
    });

    await waitFor(() => {
      expect(tgToastMock.error).toHaveBeenCalledWith("Action failed", {
        description: "Redis timeout",
      });
    });
    expect(await screen.findByText("Return to posts test")).toBeInTheDocument();

    // Retry -> disappears immediately, then succeeds -> toast + full cache invalidation
    fireEvent.click(screen.getByRole("button", { name: "Return to posts" }));
    expect(screen.queryByText("Return to posts test")).not.toBeInTheDocument();

    queueItems = [];
    await act(async () => {
      dOk.resolve({ status: "ok" });
      await dOk.promise;
    });

    await waitFor(() => {
      expect(apiMock.unscheduleQueue).toHaveBeenCalledWith("photos/return-me.jpg");
      expect(tgToastMock.action).toHaveBeenCalledWith("Returned to posts", {
        description: "Return to posts test",
        source: "@source_chan",
        intent: "restore",
      });
    });

    const invalidatedKeys = invalidateSpy.mock.calls.map(
      (call) => (call[0]?.queryKey as string[] | undefined)?.[0],
    );
    expect(invalidatedKeys).toEqual(
      expect.arrayContaining([
        "queue",
        "dashboard",
        "posts",
        "batch",
        "swipe-review",
        "stats",
        "events",
        "leaderboard",
      ]),
    );
  });

  it("wraps BatchPage Send batch in AlertDialog and optimistically handles manual schedule, push, remove, and rollback", async () => {
    const makeBatchGroup = (id: string, caption: string): MediaGroup => ({
      items: [
        {
          path: `photos/${id}.jpg`,
          name: `${id}.jpg`,
          url: `https://example.com/${id}.jpg`,
          kind: "image",
          caption,
          source: "@batch_source",
        },
      ],
      count: 1,
      is_group: false,
      caption,
      source: "@batch_source",
      submitter: {
        is_admin: false,
        is_suggestion: false,
        source: "@batch_source",
      },
    });

    const g1 = makeBatchGroup("batch-1", "Batch meme one");
    const g2 = makeBatchGroup("batch-2", "Batch meme two");
    const g3 = makeBatchGroup("batch-3", "Batch meme three");
    let serverBatch = [g1, g2, g3];

    apiMock.getBatch.mockImplementation(async () => ({
      items: serverBatch,
      page: 1,
      per_page: 20,
      total_pages: 1,
      total_items: serverBatch.length,
    }));

    const dSchedule = createDeferred<{ status: string; scheduled: number }>();
    const dPush = createDeferred<{ status: string }>();
    const dRemoveFail = createDeferred<{ status: string }>();

    apiMock.manualSchedule.mockImplementationOnce(() => dSchedule.promise);
    apiMock.postAction
      .mockImplementationOnce(() => dPush.promise)
      .mockImplementationOnce(() => dRemoveFail.promise);
    apiMock.sendBatch.mockResolvedValue({ status: "ok", processed_groups: 1 });

    renderAtRoute("/batch");

    expect(await screen.findByText("Batch meme one")).toBeInTheDocument();
    expect(screen.getByText("Batch meme two")).toBeInTheDocument();
    expect(screen.getByText("Batch meme three")).toBeInTheDocument();
    // Guarded submitter: channel post should not display "Suggested by"
    expect(screen.queryByText(/Suggested by/i)).not.toBeInTheDocument();

    // Schedule card 1 -> disappears immediately BEFORE manualSchedule resolves
    const scheduleButtons = screen.getAllByRole("button", { name: "Schedule" });
    expect(scheduleButtons[0]).toBeDisabled();

    fireEvent.click(
      screen.getAllByRole("button", { name: "Pick date and time" })[0],
    );
    fireEvent.click(await screen.findByRole("button", { name: "+3 hours" }));
    expect(scheduleButtons[0]).toBeEnabled();
    fireEvent.click(scheduleButtons[0]);

    expect(screen.queryByText("Batch meme one")).not.toBeInTheDocument();
    expect(apiMock.manualSchedule).toHaveBeenCalledTimes(1);
    expect(apiMock.manualSchedule.mock.calls[0][0]).toMatchObject({
      origin: "batch",
      paths: ["photos/batch-1.jpg"],
    });
    expect(apiMock.manualSchedule.mock.calls[0][0].scheduled_at).toMatch(
      ISO_UTC_RE,
    );

    // Immediately click Push now on card 2 while card 1 schedule is still pending!
    fireEvent.click(screen.getAllByRole("button", { name: "Push now" })[0]);
    expect(screen.queryByText("Batch meme two")).not.toBeInTheDocument();
    expect(apiMock.postAction).toHaveBeenNthCalledWith(1, {
      action: "push",
      origin: "batch",
      paths: ["photos/batch-2.jpg"],
    });

    // Immediately click Remove on card 3 while first two are still pending!
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(screen.queryByText("Batch meme three")).not.toBeInTheDocument();
    expect(apiMock.postAction).toHaveBeenNthCalledWith(2, {
      action: "remove_batch",
      origin: "batch",
      paths: ["photos/batch-3.jpg"],
    });

    // Resolve card 1 & card 2, fail card 3 -> card 3 restores while 1 & 2 stay removed!
    serverBatch = [g3];
    await act(async () => {
      dSchedule.resolve({ status: "ok", scheduled: 1 });
      dPush.resolve({ status: "ok" });
      dRemoveFail.reject(new Error("MinIO delete failed"));
      await Promise.allSettled([
        dSchedule.promise,
        dPush.promise,
        dRemoveFail.promise,
      ]);
    });

    await waitFor(() => {
      expect(tgToastMock.action).toHaveBeenCalledWith(
        "Scheduled",
        expect.objectContaining({
          description: expect.stringContaining("Batch meme one"),
          source: "@batch_source",
          intent: "schedule",
        }),
      );
      expect(tgToastMock.action).toHaveBeenCalledWith("Published", {
        description: "Batch meme two",
        source: "@batch_source",
        intent: "publish",
      });
      expect(tgToastMock.error).toHaveBeenCalledWith("Action failed", {
        description: "MinIO delete failed",
      });
    });

    expect(await screen.findByText("Batch meme three")).toBeInTheDocument();
    expect(screen.queryByText("Batch meme one")).not.toBeInTheDocument();
    expect(screen.queryByText("Batch meme two")).not.toBeInTheDocument();

    // Send batch requires AlertDialog confirmation
    fireEvent.click(screen.getByRole("button", { name: "Send batch" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("Send current batch?")).toBeInTheDocument();
    expect(apiMock.sendBatch).not.toHaveBeenCalled();

    // Cancel does not fire sendBatch
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });
    expect(apiMock.sendBatch).not.toHaveBeenCalled();

    // Reopen and confirm
    fireEvent.click(screen.getByRole("button", { name: "Send batch" }));
    const confirmedDialog = await screen.findByRole("alertdialog");
    fireEvent.click(
      within(confirmedDialog).getByRole("button", { name: "Send batch" }),
    );

    await waitFor(() => {
      expect(apiMock.sendBatch).toHaveBeenCalledTimes(1);
    });
    expect(tgToastMock.action).toHaveBeenCalledWith("Batch sent", {
      description: "1 item",
      intent: "publish",
    });
  });

  it("renders TrashPage badges, optimistically removes on Restore & confirmed Delete forever, invalidates caches, and rolls back on failure", async () => {
    const t1: MediaGroup = {
      items: [
        {
          path: "trash/old-meme.jpg",
          name: "old-meme.jpg",
          url: "https://example.com/old-meme.jpg",
          kind: "image",
          caption: "Trashed meme one",
          source: "@old_source",
        },
      ],
      count: 1,
      is_group: false,
      caption: "Trashed meme one",
      source: "@old_source",
      trashed_at: "2026-08-10T10:00:00Z",
      expires_at: "2026-08-17T10:00:00Z",
    };
    const t2: MediaGroup = {
      items: [
        {
          path: "trash/second-meme.jpg",
          name: "second-meme.jpg",
          url: "https://example.com/second-meme.jpg",
          kind: "image",
          caption: "Trashed meme two",
          source: "@old_source",
        },
      ],
      count: 1,
      is_group: false,
      caption: "Trashed meme two",
      source: "@old_source",
      trashed_at: "2026-08-10T11:00:00Z",
      expires_at: "2026-08-17T11:00:00Z",
    };

    let trashItems = [t1, t2];

    apiMock.getTrash.mockImplementation(async () => ({
      items: trashItems,
      page: 1,
      per_page: 20,
      total_pages: 1,
      total_items: trashItems.length,
    }));

    const dRestore = createDeferred<{ status: string; restored: number }>();
    const dDeleteFail = createDeferred<{ status: string; deleted: number }>();

    apiMock.restoreTrash.mockImplementationOnce(() => dRestore.promise);
    apiMock.deleteTrash.mockImplementationOnce(() => dDeleteFail.promise);

    const { invalidateSpy } = renderAtRoute("/trash");

    expect(await screen.findByText("Trashed meme one")).toBeInTheDocument();
    expect(screen.getByText("Trashed meme two")).toBeInTheDocument();
    expect(screen.getAllByText(/Trashed at /).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Expires at /).length).toBeGreaterThan(0);

    // Restore card 1 -> immediately disappears BEFORE restoreTrash resolves
    fireEvent.click(screen.getAllByRole("button", { name: "Restore" })[0]);
    expect(screen.queryByText("Trashed meme one")).not.toBeInTheDocument();
    expect(screen.getByText("Trashed meme two")).toBeInTheDocument();
    expect(apiMock.restoreTrash).toHaveBeenCalledWith(["trash/old-meme.jpg"]);

    // Delete forever on card 2 opens AlertDialog confirmation (even while card 1 restore is pending!)
    fireEvent.click(screen.getByRole("button", { name: "Delete forever" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("Delete permanently?")).toBeInTheDocument();
    expect(apiMock.deleteTrash).not.toHaveBeenCalled();

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Delete forever" }),
    );
    expect(screen.queryByText("Trashed meme two")).not.toBeInTheDocument();
    expect(apiMock.deleteTrash).toHaveBeenCalledWith(["trash/second-meme.jpg"]);

    // Card 1 restore succeeds, card 2 delete fails -> card 2 restores + toast.error!
    trashItems = [t2];
    await act(async () => {
      dRestore.resolve({ status: "ok", restored: 1 });
      dDeleteFail.reject(new Error("Bucket read-only"));
      await Promise.allSettled([dRestore.promise, dDeleteFail.promise]);
    });

    await waitFor(() => {
      expect(tgToastMock.action).toHaveBeenCalledWith("Restored from trash", {
        description: "Trashed meme one",
        source: "@old_source",
        intent: "restore",
      });
      expect(tgToastMock.error).toHaveBeenCalledWith("Failed to delete", {
        description: "Bucket read-only",
      });
    });

    expect(await screen.findByText("Trashed meme two")).toBeInTheDocument();
    expect(screen.queryByText("Trashed meme one")).not.toBeInTheDocument();

    const invalidatedKeys = invalidateSpy.mock.calls.map(
      (call) => (call[0]?.queryKey as string[] | undefined)?.[0],
    );
    expect(invalidatedKeys).toEqual(
      expect.arrayContaining([
        "trash",
        "posts",
        "suggestions",
        "batch",
        "swipe-review",
        "dashboard",
        "events",
        "leaderboard",
      ]),
    );
  });

  it("supports QueuePage auto-posting pause bar and queue item reorder controls", async () => {
    const q1: QueueItem = {
      path: "scheduled/first.jpg",
      name: "first.jpg",
      url: "https://example.com/first.jpg",
      kind: "image",
      caption: "First queued",
      scheduled_at: "2026-08-15T10:00:00Z",
      scheduled_ts: 1786788000,
    };
    const q2: QueueItem = {
      path: "scheduled/second.jpg",
      name: "second.jpg",
      url: "https://example.com/second.jpg",
      kind: "image",
      caption: "Second queued",
      scheduled_at: "2026-08-15T12:00:00Z",
      scheduled_ts: 1786795200,
    };

    apiMock.getQueue.mockResolvedValue({
      items: [q1, q2],
      page: 1,
      per_page: 20,
      total_pages: 1,
      total_items: 2,
    });
    apiMock.getQueuePause
      .mockResolvedValueOnce({
        paused: false,
        paused_until: null,
        indefinite: false,
      })
      .mockResolvedValueOnce({
        paused: true,
        paused_until: 1786802400,
        indefinite: false,
      })
      .mockResolvedValueOnce({
        paused: false,
        paused_until: null,
        indefinite: false,
      });
    apiMock.setQueuePause
      .mockResolvedValueOnce({
        status: "ok",
        paused: true,
        paused_until: 1786802400,
        indefinite: false,
      })
      .mockResolvedValueOnce({
        status: "ok",
        paused: false,
        paused_until: null,
        indefinite: false,
      });
    apiMock.reorderQueue.mockResolvedValue({ status: "ok", count: 2 });

    renderAtRoute("/queue");
    expect(await screen.findByText("First queued")).toBeInTheDocument();

    const pauseBar = screen.getByTestId("queue-pause-bar");
    expect(within(pauseBar).getByText("Active")).toBeInTheDocument();

    fireEvent.click(within(pauseBar).getByRole("button", { name: "Pause 2h" }));
    await waitFor(() => {
      expect(apiMock.setQueuePause).toHaveBeenCalledWith({
        paused: true,
        duration_hours: 2,
      });
      expect(tgToastMock.info).toHaveBeenCalledWith("Auto-posting paused");
    });

    const resumeBtn = await within(pauseBar).findByRole("button", {
      name: "Resume",
    });
    fireEvent.click(resumeBtn);
    await waitFor(() => {
      expect(apiMock.setQueuePause).toHaveBeenCalledWith({ paused: false });
      expect(tgToastMock.success).toHaveBeenCalledWith("Auto-posting resumed");
    });

    // Move first item down -> calls reorderQueue with swapped order
    const moveDownButtons = screen.getAllByRole("button", { name: "Move down" });
    fireEvent.click(moveDownButtons[0]);

    await waitFor(() => {
      expect(apiMock.reorderQueue).toHaveBeenCalledWith([
        "scheduled/second.jpg",
        "scheduled/first.jpg",
      ]);
      expect(tgToastMock.success).toHaveBeenCalledWith("Queue order updated");
    });
  });

  it("supports BatchPage 'Schedule entire batch' confirmation and invalidates batch, queue, and dashboard", async () => {
    const g1: MediaGroup = {
      items: [
        {
          path: "photos/b1.jpg",
          name: "b1.jpg",
          url: "https://example.com/b1.jpg",
          kind: "image",
          caption: "Batch auto-schedule item",
        },
      ],
      count: 1,
      is_group: false,
      caption: "Batch auto-schedule item",
    };

    apiMock.getBatch.mockResolvedValue({
      items: [g1],
      page: 1,
      per_page: 20,
      total_pages: 1,
      total_items: 1,
    });
    apiMock.scheduleAllBatch.mockResolvedValue({
      status: "ok",
      scheduled_count: 3,
    });

    const { invalidateSpy } = renderAtRoute("/batch");
    expect(
      await screen.findByText("Batch auto-schedule item"),
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "Schedule entire batch" }),
    );
    const dialog = await screen.findByRole("alertdialog");
    expect(
      within(dialog).getByText("Schedule entire batch?"),
    ).toBeInTheDocument();

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Schedule entire batch" }),
    );

    await waitFor(() => {
      expect(apiMock.scheduleAllBatch).toHaveBeenCalledTimes(1);
      expect(tgToastMock.action).toHaveBeenCalledWith("Scheduled 3 batch items", {
        intent: "schedule",
      });
    });

    const invalidatedKeys = invalidateSpy.mock.calls.map(
      (call) => (call[0]?.queryKey as string[] | undefined)?.[0],
    );
    expect(invalidatedKeys).toEqual(
      expect.arrayContaining(["batch", "queue", "dashboard"]),
    );
  });
});
