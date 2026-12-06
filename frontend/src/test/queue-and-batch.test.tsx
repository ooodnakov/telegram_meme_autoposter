import { QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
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
  getBatch: vi.fn(),
  sendBatch: vi.fn(),
  manualSchedule: vi.fn(),
  postAction: vi.fn(),
  getTrash: vi.fn(),
  restoreTrash: vi.fn(),
  deleteTrash: vi.fn(),
}));

const toastMock = vi.hoisted(() => ({
  error: vi.fn(),
  success: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: toastMock,
  Toaster: () => null,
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
      getBatch: apiMock.getBatch,
      sendBatch: apiMock.sendBatch,
      manualSchedule: apiMock.manualSchedule,
      postAction: apiMock.postAction,
      getTrash: apiMock.getTrash,
      restoreTrash: apiMock.restoreTrash,
      deleteTrash: apiMock.deleteTrash,
    },
  };
});

const ISO_UTC_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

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
  });

  it("disables Save on QueuePage when schedule is unchanged and submits UTC ISO-8601 when edited", async () => {
    apiMock.getQueue.mockResolvedValue({
      items: [
        {
          path: "photos/scheduled-cat.jpg",
          name: "scheduled-cat.jpg",
          url: "https://example.com/scheduled-cat.jpg",
          mime_type: "image/jpeg",
          kind: "image",
          caption: "Morning cat meme",
          source: "@cats_daily",
          scheduled_at: "2026-08-15T12:00:00Z",
          scheduled_ts: 1786795200,
        },
      ],
      page: 1,
      per_page: 20,
      total_pages: 1,
      total_items: 1,
    });
    apiMock.scheduleQueue.mockResolvedValue({ status: "ok" });

    renderAtRoute("/queue");

    expect(await screen.findByText("Morning cat meme")).toBeInTheDocument();

    const saveButton = screen.getByRole("button", { name: "Save" });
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

    await waitFor(() => {
      expect(apiMock.scheduleQueue).toHaveBeenCalledTimes(1);
    });
    const [submittedPath, submittedIso] = apiMock.scheduleQueue.mock.calls[0];
    expect(submittedPath).toBe("photos/scheduled-cat.jpg");
    expect(submittedIso).toMatch(ISO_UTC_RE);
  });

  it("invalidates all required caches when unscheduling an item on QueuePage", async () => {
    apiMock.getQueue.mockResolvedValue({
      items: [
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
      ],
      page: 1,
      per_page: 20,
      total_pages: 1,
      total_items: 1,
    });
    apiMock.unscheduleQueue.mockResolvedValue({ status: "ok" });

    const { invalidateSpy } = renderAtRoute("/queue");

    expect(await screen.findByText("Return to posts test")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Return to posts" }));

    await waitFor(() => {
      expect(apiMock.unscheduleQueue).toHaveBeenCalledWith("photos/return-me.jpg");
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
      ]),
    );
  });

  it("wraps BatchPage Send batch in AlertDialog and supports manual UTC ISO-8601 scheduling & actions", async () => {
    apiMock.getBatch.mockResolvedValue({
      items: [
        {
          items: [
            {
              path: "photos/batch-1.jpg",
              name: "batch-1.jpg",
              url: "https://example.com/batch-1.jpg",
              kind: "image",
              caption: "Batch meme one",
              source: "@batch_source",
            },
          ],
          count: 1,
          is_group: false,
          caption: "Batch meme one",
          source: "@batch_source",
          submitter: {
            is_admin: false,
            is_suggestion: false,
            source: "@batch_source",
          },
        },
      ],
      page: 1,
      per_page: 20,
      total_pages: 1,
      total_items: 1,
    });
    apiMock.manualSchedule.mockResolvedValue({ status: "ok", scheduled: 1 });
    apiMock.sendBatch.mockResolvedValue({ status: "ok", processed_groups: 1 });
    apiMock.postAction.mockResolvedValue({ status: "ok" });

    renderAtRoute("/batch");

    expect(await screen.findByText("Batch meme one")).toBeInTheDocument();
    // Guarded submitter: channel post should not display "Suggested by"
    expect(screen.queryByText(/Suggested by/i)).not.toBeInTheDocument();

    // Schedule button starts disabled until a date is chosen
    const scheduleBtn = screen.getByRole("button", { name: "Schedule" });
    expect(scheduleBtn).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Pick date and time" }));
    fireEvent.click(await screen.findByRole("button", { name: "+3 hours" }));

    expect(scheduleBtn).toBeEnabled();
    fireEvent.click(scheduleBtn);

    await waitFor(() => {
      expect(apiMock.manualSchedule).toHaveBeenCalledTimes(1);
    });
    expect(apiMock.manualSchedule.mock.calls[0][0]).toMatchObject({
      origin: "batch",
      paths: ["photos/batch-1.jpg"],
    });
    expect(apiMock.manualSchedule.mock.calls[0][0].scheduled_at).toMatch(ISO_UTC_RE);

    // Push now & Remove actions
    fireEvent.click(screen.getByRole("button", { name: "Push now" }));
    await waitFor(() => {
      expect(apiMock.postAction).toHaveBeenCalledWith({
        action: "push",
        origin: "batch",
        paths: ["photos/batch-1.jpg"],
      });
    });

    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    await waitFor(() => {
      expect(apiMock.postAction).toHaveBeenCalledWith({
        action: "remove_batch",
        origin: "batch",
        paths: ["photos/batch-1.jpg"],
      });
    });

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
    expect(toastMock.success).toHaveBeenCalledWith("Batch sent");
  });

  it("renders TrashPage badges, invalidates caches on Restore, and guards Delete forever with AlertDialog", async () => {
    apiMock.getTrash.mockResolvedValue({
      items: [
        {
          items: [
            {
              path: "trash/old-meme.jpg",
              name: "old-meme.jpg",
              url: "https://example.com/old-meme.jpg",
              kind: "image",
              caption: "Trashed meme",
              source: "@old_source",
            },
          ],
          count: 1,
          is_group: false,
          caption: "Trashed meme",
          source: "@old_source",
          trashed_at: "2026-08-10T10:00:00Z",
          expires_at: "2026-08-17T10:00:00Z",
        },
      ],
      page: 1,
      per_page: 20,
      total_pages: 1,
      total_items: 1,
    });
    apiMock.restoreTrash.mockResolvedValue({ status: "ok", restored: 1 });
    apiMock.deleteTrash.mockResolvedValue({ status: "ok", deleted: 1 });

    const { invalidateSpy } = renderAtRoute("/trash");

    expect(await screen.findByText("Trashed meme")).toBeInTheDocument();
    expect(screen.getByText(/Trashed at /)).toBeInTheDocument();
    expect(screen.getByText(/Expires at /)).toBeInTheDocument();

    // Restore invalidates full set of caches
    fireEvent.click(screen.getByRole("button", { name: "Restore" }));
    await waitFor(() => {
      expect(apiMock.restoreTrash).toHaveBeenCalledWith(["trash/old-meme.jpg"]);
    });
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
      ]),
    );

    // Delete forever opens AlertDialog confirmation
    fireEvent.click(screen.getByRole("button", { name: "Delete forever" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("Delete permanently?")).toBeInTheDocument();
    expect(apiMock.deleteTrash).not.toHaveBeenCalled();

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Delete forever" }),
    );
    await waitFor(() => {
      expect(apiMock.deleteTrash).toHaveBeenCalledWith(["trash/old-meme.jpg"]);
    });
  });
});
