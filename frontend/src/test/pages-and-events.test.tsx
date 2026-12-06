import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import EventFeed from "@/components/EventFeed";
import EventsPage from "@/pages/EventsPage";
import QueuePage from "@/pages/QueuePage";
import TrashPage from "@/pages/TrashPage";
import { translations, type TranslationKey } from "@/lib/i18n";

const apiMock = vi.hoisted(() => ({
  getQueue: vi.fn(),
  scheduleQueue: vi.fn(),
  unscheduleQueue: vi.fn(),
  getEvents: vi.fn(),
  resetEvents: vi.fn(),
  getTrash: vi.fn(),
  restoreTrash: vi.fn(),
  deleteTrash: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn(),
  },
}));

vi.mock("@/lib/api", () => ({
  api: apiMock,
}));

vi.mock("@/components/SessionProvider", () => ({
  useSession: () => ({
    language: "en" as const,
    t: (key: TranslationKey, params?: Record<string, string | number>) => {
      const template: string = translations.en[key];
      if (!params) {
        return template;
      }
      return Object.entries(params).reduce<string>(
        (acc, [name, val]) => acc.replace(`{${name}}`, String(val)),
        template,
      );
    },
  }),
}));

function renderWithQuery(ui: React.ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
    },
  });
  return render(
    <QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>,
  );
}

describe("EventFeed, QueuePage, EventsPage, and TrashPage fixes", () => {
  beforeEach(() => {
    Object.values(apiMock).forEach((mockFn) => mockFn.mockReset());
  });

  it("does not mangle non-date strings in EventFeed extra metadata", () => {
    render(
      <EventFeed
        emptyMessage="Empty"
        events={[
          {
            timestamp: "2026-03-08T14:00:00+00:00",
            action: "batch_action",
            origin: "batch",
            actor: "admin",
            items: [],
            extra: {
              count_label: "42",
              batch_name: "batch 2",
              note: "post 5",
              label: "test 2025",
            },
          },
        ]}
      />,
    );

    expect(screen.getByText("42")).toBeInTheDocument();
    expect(screen.getByText("batch 2")).toBeInTheDocument();
    expect(screen.getByText("post 5")).toBeInTheDocument();
    expect(screen.getByText("test 2025")).toBeInTheDocument();
  });

  it("disables Save on unchanged queue items and submits UTC ISO-8601 when edited", async () => {
    apiMock.getQueue.mockResolvedValue({
      items: [
        {
          path: "photos/scheduled.jpg",
          name: "scheduled.jpg",
          url: "https://example.com/scheduled.jpg",
          kind: "image",
          caption: "Scheduled meme",
          scheduled_at: "2026-03-08T14:00:00+00:00",
          scheduled_ts: 1772978400,
        },
      ],
      page: 1,
      per_page: 20,
      total_pages: 1,
      total_items: 1,
    });
    apiMock.scheduleQueue.mockResolvedValue({ status: "ok" });

    renderWithQuery(<QueuePage />);

    expect(await screen.findByText("Scheduled meme")).toBeInTheDocument();
    const saveButton = screen.getByRole("button", { name: "Save" });
    expect(saveButton).toBeDisabled();

    // Open picker and click "+1 hour" to change scheduled_at
    const pickerTrigger = saveButton.previousElementSibling as HTMLButtonElement;
    fireEvent.click(pickerTrigger);
    fireEvent.click(await screen.findByRole("button", { name: "+1 hour" }));

    expect(saveButton).not.toBeDisabled();
    fireEvent.click(saveButton);

    await waitFor(() => {
      expect(apiMock.scheduleQueue).toHaveBeenCalledTimes(1);
    });
    const [path, scheduledAt] = apiMock.scheduleQueue.mock.calls[0];
    expect(path).toBe("photos/scheduled.jpg");
    expect(scheduledAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  });

  it("passes search query to api.getEvents and confirms before clearing history", async () => {
    apiMock.getEvents.mockResolvedValue({
      items: [],
      origins: ["queue", "batch"],
      page: 1,
      per_page: 50,
      total_pages: 1,
      total_items: 0,
    });
    apiMock.resetEvents.mockResolvedValue({ status: "ok" });

    renderWithQuery(<EventsPage />);

    const searchInput = await screen.findByPlaceholderText(
      "Search by action, actor, file, or metadata",
    );
    fireEvent.change(searchInput, { target: { value: "schedule" } });

    await waitFor(() => {
      expect(apiMock.getEvents).toHaveBeenCalledWith(1, {
        q: "schedule",
        origin: "all",
      });
    });

    // Clicking Clear history opens AlertDialog confirmation instead of immediately resetting
    fireEvent.click(screen.getByRole("button", { name: "Clear history" }));
    expect(apiMock.resetEvents).not.toHaveBeenCalled();

    const confirmButtons = await screen.findAllByRole("button", { name: "Clear history" });
    fireEvent.click(confirmButtons[confirmButtons.length - 1]);

    await waitFor(() => {
      expect(apiMock.resetEvents).toHaveBeenCalledTimes(1);
    });
  });

  it("requires confirmation before permanently deleting trash items", async () => {
    apiMock.getTrash.mockResolvedValue({
      items: [
        {
          items: [
            {
              path: "trash/meme.jpg",
              name: "meme.jpg",
              url: "https://example.com/meme.jpg",
              kind: "image",
              caption: "Trashed meme",
            },
          ],
          count: 1,
          is_group: false,
          caption: "Trashed meme",
        },
      ],
      page: 1,
      per_page: 20,
      total_pages: 1,
      total_items: 1,
    });
    apiMock.deleteTrash.mockResolvedValue({ status: "ok", deleted: 1 });

    renderWithQuery(<TrashPage />);

    expect(await screen.findByText("Trashed meme")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Delete forever" }));
    expect(apiMock.deleteTrash).not.toHaveBeenCalled();

    const confirmButtons = await screen.findAllByRole("button", { name: "Delete forever" });
    fireEvent.click(confirmButtons[confirmButtons.length - 1]);

    await waitFor(() => {
      expect(apiMock.deleteTrash).toHaveBeenCalledWith(["trash/meme.jpg"]);
    });
  });
});
