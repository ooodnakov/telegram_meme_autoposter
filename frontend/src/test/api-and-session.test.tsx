import { QueryClientProvider, useQuery } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, ApiError, formatErrorDetail } from "@/lib/api";
import { normalizeLanguage } from "@/lib/i18n";
import { createAppQueryClient } from "@/lib/query-client";
import LoginPage from "@/pages/LoginPage";
import { SessionProvider, useSession } from "@/providers/SessionProvider";
import { ThemeProvider } from "@/providers/ThemeProvider";
import {
  LoginGuard,
  ProtectedLayout,
} from "@/components/layout/RouteGuards";
import {
  validateEventsSearch,
  validatePaginatedSearch,
  validatePostsSearch,
  validateSuggestionsSearch,
} from "@/router";

const apiMock = vi.hoisted(() => ({
  getSession: vi.fn(),
  getPublicConfig: vi.fn(),
  getDashboard: vi.fn(),
  setLanguage: vi.fn(),
  logout: vi.fn(),
  getPosts: vi.fn(),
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
      getPublicConfig: apiMock.getPublicConfig,
      getDashboard: apiMock.getDashboard,
      setLanguage: apiMock.setLanguage,
      logout: apiMock.logout,
      getPosts: apiMock.getPosts,
    },
  };
});

function DashboardStub() {
  const { logout, session } = useSession();
  const postsQuery = useQuery({
    queryKey: ["posts", 1],
    queryFn: () => apiMock.getPosts(1),
  });

  return (
    <div>
      <p>Dashboard for {session?.username}</p>
      <p>Posts status: {postsQuery.status}</p>
      <button type="button" onClick={() => void logout().catch(() => undefined)}>
        Trigger logout
      </button>
    </div>
  );
}

function buildTestRouter(initialEntry: string) {
  const root = createRootRoute({ component: () => <Outlet /> });
  const login = createRoute({
    getParentRoute: () => root,
    path: "/login",
    component: () => (
      <LoginGuard>
        <LoginPage />
      </LoginGuard>
    ),
  });
  const guarded = createRoute({
    getParentRoute: () => root,
    id: "_protected",
    component: ProtectedLayout,
  });
  const index = createRoute({
    getParentRoute: () => guarded,
    path: "/",
    component: DashboardStub,
  });

  const tree = root.addChildren([login, guarded.addChildren([index])]);
  return createRouter({
    routeTree: tree,
    history: createMemoryHistory({ initialEntries: [initialEntry] }),
  });
}

describe("api client & search validation", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("normalizes FastAPI 422 validation error arrays into readable strings", () => {
    const detail = formatErrorDetail({
      detail: [
        { loc: ["body", "scheduled_at"], msg: "Field required", type: "missing" },
        { loc: ["body", "path"], msg: "String should have at least 1 character" },
      ],
    });
    expect(detail).toBe(
      "body.scheduled_at: Field required; body.path: String should have at least 1 character",
    );
  });

  it("throws ApiError with normalized message on 422 JSON responses", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          detail: [{ loc: ["body", "scheduled_at"], msg: "Invalid datetime" }],
        }),
        {
          status: 422,
          headers: { "content-type": "application/json" },
        },
      ),
    );

    await expect(api.scheduleQueue("photos/a.jpg", "bad")).rejects.toMatchObject({
      status: 422,
      detail: "body.scheduled_at: Invalid datetime",
      message: "body.scheduled_at: Invalid datetime",
    });
  });

  it("rejects unexpected non-JSON 200 HTML responses", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("<!doctype html><html><body>SPA</body></html>", {
        status: 200,
        headers: { "content-type": "text/html" },
      }),
    );

    await expect(api.getStats()).rejects.toBeInstanceOf(ApiError);
  });

  it("passes q and origin query params for getEvents and preserves JSON headers", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          items: [],
          page: 2,
          per_page: 50,
          total_pages: 2,
          total_items: 1,
          origins: ["queue", "batch"],
        }),
        {
          status: 200,
          headers: { "content-type": "application/json" },
        },
      ),
    );

    const payload = await api.getEvents(2, { q: "  batch  ", origin: "queue" });
    expect(payload.origins).toEqual(["queue", "batch"]);

    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toBe("/api/events?page=2&q=batch&origin=queue");
    expect(new Headers(init?.headers).get("Content-Type")).toBe("application/json");
    expect(init?.credentials).toBe("same-origin");
  });

  it("supports Wave 2 API methods and omits JSON Content-Type for FormData uploads", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      new Response(JSON.stringify({ status: "ok" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );

    const mediaForm = new FormData();
    mediaForm.append("destination", "posts");
    await api.uploadMedia(mediaForm);

    const [uploadUrl, uploadInit] = fetchSpy.mock.calls[0];
    expect(uploadUrl).toBe("/api/upload");
    expect(new Headers(uploadInit?.headers).has("Content-Type")).toBe(false);

    const wmForm = new FormData();
    wmForm.append("target", "both");
    await api.uploadWatermark(wmForm);

    const [wmUrl, wmInit] = fetchSpy.mock.calls[1];
    expect(wmUrl).toBe("/api/settings/watermark");
    expect(new Headers(wmInit?.headers).has("Content-Type")).toBe(false);

    const actualApi = (
      await vi.importActual<typeof import("@/lib/api")>("@/lib/api")
    ).api;
    await actualApi.getPosts(1, { age: "7d" });
    expect(fetchSpy.mock.calls[2][0]).toBe("/api/posts?page=1&age=7d");

    await api.purgeStalePosts(14);
    expect(fetchSpy.mock.calls[3][0]).toBe("/api/posts/purge-stale");

    await api.getQueuePause();
    expect(fetchSpy.mock.calls[4][0]).toBe("/api/queue/pause");

    await api.setQueuePause({ paused: true, duration_hours: 2 });
    expect(fetchSpy.mock.calls[5][0]).toBe("/api/queue/pause");

    await api.reorderQueue(["scheduled/a.jpg", "scheduled/b.jpg"]);
    expect(fetchSpy.mock.calls[6][0]).toBe("/api/queue/reorder");

    await api.scheduleAllBatch();
    expect(fetchSpy.mock.calls[7][0]).toBe("/api/batch/schedule-all");

    expect(api.getWatermarkAssetUrl("image", 1234)).toBe(
      "/api/settings/watermark/asset?kind=image&t=1234",
    );
  });

  it("validates URL search parameters with safe defaults", () => {
    expect(validatePaginatedSearch({ page: "3" })).toEqual({ page: 3 });
    expect(validatePaginatedSearch({ page: "-5" })).toEqual({ page: 1 });
    expect(validateSuggestionsSearch({ page: "2", sort: "oldest" })).toEqual({
      page: 2,
      sort: "oldest",
    });
    expect(validatePostsSearch({ kind: "video", layout: "group", q: "cat" })).toEqual({
      page: 1,
      q: "cat",
      kind: "video",
      layout: "group",
      source: "all",
      sort: "newest",
      age: "all",
    });
    expect(validatePostsSearch({ age: "7d" })).toEqual({
      page: 1,
      q: "",
      kind: "all",
      layout: "all",
      source: "all",
      sort: "newest",
      age: "7d",
    });
    expect(validateEventsSearch({ origin: "queue", q: "push" })).toEqual({
      page: 1,
      q: "push",
      origin: "queue",
    });
  });

  it("normalizes unsupported and locale-qualified language codes safely", () => {
    expect(normalizeLanguage("ru")).toBe("ru");
    expect(normalizeLanguage("ru_RU")).toBe("ru");
    expect(normalizeLanguage("en-US")).toBe("en");
    expect(normalizeLanguage("de")).toBe("en");
    expect(normalizeLanguage(undefined)).toBe("en");
  });
});

describe("SessionProvider, TanStack Router guards, and LoginPage", () => {
  beforeEach(() => {
    delete window.__TELEGRAM_AUTO_POSTER__;
    apiMock.getSession.mockReset();
    apiMock.getPublicConfig.mockReset();
    apiMock.getDashboard.mockReset();
    apiMock.setLanguage.mockReset();
    apiMock.logout.mockReset();
    apiMock.getPosts.mockReset();
    tgToastMock.action.mockReset();
    tgToastMock.success.mockReset();
    tgToastMock.info.mockReset();
    tgToastMock.error.mockReset();

    apiMock.getDashboard.mockResolvedValue({
      suggestions_count: 2,
      batch_count: 1,
      posts_count: 5,
      trash_count: 0,
      scheduled_count: 3,
      daily: {},
      recent_events: [],
    });
  });

  afterEach(() => {
    delete window.__TELEGRAM_AUTO_POSTER__;
  });

  it("clears cached queries and redirects to /login on logout", async () => {
    apiMock.getSession.mockResolvedValue({
      user_id: 1,
      username: "admin_user",
      language: "en_US",
      languages: { en: "English", ru: "Russian" },
      default_language: "en",
      bot_username: "demo_bot",
    });
    apiMock.getPosts.mockResolvedValue({
      items: [],
      page: 1,
      per_page: 20,
      total_pages: 1,
      total_items: 0,
    });
    apiMock.logout.mockResolvedValue({ status: "ok" });
    apiMock.getPublicConfig.mockResolvedValue({ botUsername: "demo_bot" });

    const queryClient = createAppQueryClient();
    const router = buildTestRouter("/");

    render(
      <ThemeProvider>
        <QueryClientProvider client={queryClient}>
          <SessionProvider>
            <RouterProvider router={router} />
          </SessionProvider>
        </QueryClientProvider>
      </ThemeProvider>,
    );

    expect(await screen.findByText("Dashboard for admin_user")).toBeInTheDocument();
    await waitFor(() => {
      expect(queryClient.getQueryData(["posts", 1])).toBeDefined();
    });

    fireEvent.click(screen.getByRole("button", { name: "Trigger logout" }));

    expect(await screen.findByText("Sign in to Meme Autoposter")).toBeInTheDocument();
    expect(queryClient.getQueryData(["posts", 1])).toBeUndefined();
    expect(queryClient.getQueryData(["session"])).toBeNull();
  });

  it("shows ErrorState with retry instead of redirecting when /api/session fails with 500", async () => {
    apiMock.getSession
      .mockRejectedValueOnce(new ApiError(500, "Backend unavailable"))
      .mockResolvedValueOnce({
        user_id: 2,
        username: "recovered_admin",
        language: "de",
        languages: { en: "English", ru: "Russian" },
        default_language: "en",
        bot_username: "demo_bot",
      });
    apiMock.getPosts.mockResolvedValue({
      items: [],
      page: 1,
      per_page: 20,
      total_pages: 1,
      total_items: 0,
    });

    const queryClient = createAppQueryClient();
    const router = buildTestRouter("/");

    render(
      <ThemeProvider>
        <QueryClientProvider client={queryClient}>
          <SessionProvider>
            <RouterProvider router={router} />
          </SessionProvider>
        </QueryClientProvider>
      </ThemeProvider>,
    );

    expect(await screen.findByText("Error: Backend unavailable")).toBeInTheDocument();
    expect(screen.queryByText("Sign in to Meme Autoposter")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Dashboard for recovered_admin")).toBeInTheDocument();
  });

  it("clears session and redirects when an authenticated API query returns 401", async () => {
    apiMock.getSession.mockResolvedValue({
      user_id: 1,
      username: "admin_user",
      language: "en",
      languages: { en: "English", ru: "Russian" },
      default_language: "en",
      bot_username: "demo_bot",
    });
    apiMock.getPosts.mockRejectedValue(new ApiError(401, "Unauthorized"));
    apiMock.getPublicConfig.mockResolvedValue({ botUsername: "demo_bot" });

    const queryClient = createAppQueryClient();
    const router = buildTestRouter("/");

    render(
      <ThemeProvider>
        <QueryClientProvider client={queryClient}>
          <SessionProvider>
            <RouterProvider router={router} />
          </SessionProvider>
        </QueryClientProvider>
      </ThemeProvider>,
    );

    expect(await screen.findByText("Sign in to Meme Autoposter")).toBeInTheDocument();
    expect(queryClient.getQueryData(["session"])).toBeNull();
  });

  it("fetches /api/config fallback in LoginPage when window config is missing", async () => {
    apiMock.getSession.mockRejectedValue(new ApiError(401, "Unauthorized"));
    apiMock.getPublicConfig.mockResolvedValue({
      botUsername: "dev_fallback_bot",
      defaultLanguage: "en",
    });

    const queryClient = createAppQueryClient();
    const router = buildTestRouter("/login");

    const { container } = render(
      <ThemeProvider>
        <QueryClientProvider client={queryClient}>
          <SessionProvider>
            <RouterProvider router={router} />
          </SessionProvider>
        </QueryClientProvider>
      </ThemeProvider>,
    );

    await waitFor(() => {
      const script = container.querySelector("script[data-telegram-login]");
      expect(script?.getAttribute("data-telegram-login")).toBe("dev_fallback_bot");
    });
  });
});
