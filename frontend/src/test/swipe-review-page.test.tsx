import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import SwipeReviewPage from "@/pages/SwipeReviewPage";

const apiMock = vi.hoisted(() => ({
  getSuggestions: vi.fn(),
  getPosts: vi.fn(),
  postAction: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: {
    error: vi.fn(),
  },
}));

vi.mock("@/lib/api", () => ({
  api: apiMock,
}));

vi.mock("@/components/SessionProvider", () => ({
  useSession: () => ({
    t: (key: string, params?: Record<string, string | number>) => {
      if (params?.count !== undefined) {
        return `${key}:${params.count}`;
      }
      if (params?.source) {
        return `Source: ${params.source}`;
      }
      if (params?.id) {
        return `User #${params.id}`;
      }
      return key;
    },
  }),
}));

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
    },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <SwipeReviewPage />
    </QueryClientProvider>,
  );
}

describe("SwipeReviewPage", () => {
  beforeEach(() => {
    apiMock.getSuggestions.mockReset();
    apiMock.getPosts.mockReset();
    apiMock.postAction.mockReset();
    apiMock.getSuggestions.mockResolvedValue({
      items: [
        {
          items: [
            {
              path: "photos/processed_suggestion.jpg",
              name: "processed_suggestion.jpg",
              url: "https://example.com/suggestion.jpg",
              kind: "image",
              caption: "Suggestion card",
            },
          ],
          count: 1,
          is_group: false,
          caption: "Suggestion card",
        },
      ],
      page: 1,
      per_page: 20,
      total_pages: 1,
      total_items: 1,
    });
    apiMock.getPosts.mockResolvedValue({
      items: [
        {
          items: [
            {
              path: "photos/processed_post.jpg",
              name: "processed_post.jpg",
              url: "https://example.com/post.jpg",
              kind: "image",
              caption: "Post card",
            },
          ],
          count: 1,
          is_group: false,
          caption: "Post card",
        },
      ],
      page: 1,
      per_page: 20,
      total_pages: 1,
      total_items: 1,
      filters: {
        q: "",
        kind: "all",
        layout: "all",
        source: "all",
        sources: [],
      },
    });
    apiMock.postAction.mockResolvedValue({ status: "ok" });
  });

  it("sends the reject action for suggestions", async () => {
    renderPage();

    expect(await screen.findByText("Suggestion card")).toBeInTheDocument();

    fireEvent.click(screen.getAllByRole("button", { name: "reject" })[0]);

    await waitFor(() => {
      expect(apiMock.postAction).toHaveBeenCalledWith({
        action: "notok",
        origin: "suggestions",
        paths: ["photos/processed_suggestion.jpg"],
      });
    });
  });

  it("sends the schedule action for posts", async () => {
    renderPage();

    expect(await screen.findByText("Suggestion card")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "posts" }));
    expect(await screen.findByText("Post card")).toBeInTheDocument();

    fireEvent.click(screen.getAllByRole("button", { name: "schedule" })[0]);

    await waitFor(() => {
      expect(apiMock.postAction).toHaveBeenCalledWith({
        action: "schedule",
        origin: "posts",
        paths: ["photos/processed_post.jpg"],
      });
    });
  });

  it("recovers controls and card state when an action mutation fails", async () => {
    apiMock.postAction
      .mockRejectedValueOnce(new Error("Server unavailable"))
      .mockResolvedValueOnce({ status: "ok" });

    renderPage();
    expect(await screen.findByText("Suggestion card")).toBeInTheDocument();

    const rejectButton = screen.getAllByRole("button", { name: "reject" })[0];
    fireEvent.click(rejectButton);

    await waitFor(() => {
      expect(apiMock.postAction).toHaveBeenCalledTimes(1);
    });

    await waitFor(() => {
      expect(screen.getAllByRole("button", { name: "reject" })[0]).not.toBeDisabled();
    });

    fireEvent.click(screen.getAllByRole("button", { name: "reject" })[0]);

    await waitFor(() => {
      expect(apiMock.postAction).toHaveBeenCalledTimes(2);
    });
  });

  it("cancels drag on pointercancel, suppresses preview click after aborted drag, and shows all album thumbnails", async () => {
    apiMock.getSuggestions.mockResolvedValue({
      items: [
        {
          items: Array.from({ length: 6 }, (_, index) => ({
            path: `photos/album_${index + 1}.jpg`,
            name: `album_${index + 1}.jpg`,
            url: `https://example.com/album_${index + 1}.jpg`,
            kind: "image",
            caption: `Album item ${index + 1}`,
          })),
          count: 6,
          is_group: true,
          caption: "Big album",
        },
      ],
      page: 1,
      per_page: 20,
      total_pages: 1,
      total_items: 1,
    });

    renderPage();
    expect(await screen.findByText("Big album")).toBeInTheDocument();

    // All 6 album thumbnails are accessible (not capped at 4)
    expect(screen.getByAltText("Album item 6")).toBeInTheDocument();

    const card = screen.getByText("Big album").closest("article");
    expect(card).not.toBeNull();

    // pointerCancel after dragging > 120px must NOT trigger postAction
    fireEvent.pointerDown(card!, { button: 0, pointerId: 1, clientX: 200, clientY: 200 });
    fireEvent.pointerMove(card!, { pointerId: 1, clientX: 20, clientY: 200 });
    fireEvent.pointerCancel(card!, { pointerId: 1, clientX: 20, clientY: 200 });

    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(apiMock.postAction).not.toHaveBeenCalled();

    // Aborted short drag (<120px, >8px) followed by click on image must NOT open preview dialog
    const mainImage = screen.getAllByAltText("Album item 1")[0];
    fireEvent.pointerDown(card!, { button: 0, pointerId: 2, clientX: 200, clientY: 200 });
    fireEvent.pointerMove(card!, { pointerId: 2, clientX: 240, clientY: 200 });
    fireEvent.pointerUp(card!, { pointerId: 2, clientX: 240, clientY: 200 });
    fireEvent.click(mainImage);

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
