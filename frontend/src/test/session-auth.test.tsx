import { QueryClientProvider, useQuery } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LoginGuard, ProtectedLayout } from "@/components/RouteGuards";
import { SessionProvider, useSession } from "@/components/SessionProvider";
import { ApiError } from "@/lib/api";
import { normalizeLanguage } from "@/lib/i18n";
import { createAppQueryClient } from "@/lib/query-client";
import LoginPage from "@/pages/LoginPage";

const apiMock = vi.hoisted(() => ({
  getSession: vi.fn(),
  getPublicConfig: vi.fn(),
  setLanguage: vi.fn(),
  logout: vi.fn(),
  getPosts: vi.fn(),
}));

const toastMock = vi.hoisted(() => ({
  error: vi.fn(),
  success: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: toastMock,
}));

vi.mock("@/lib/api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api")>("@/lib/api");
  return {
    ...actual,
    api: {
      ...actual.api,
      getSession: apiMock.getSession,
      getPublicConfig: apiMock.getPublicConfig,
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

describe("SessionProvider, RouteGuards, and LoginPage", () => {
  beforeEach(() => {
    delete window.__TELEGRAM_AUTO_POSTER__;
    apiMock.getSession.mockReset();
    apiMock.getPublicConfig.mockReset();
    apiMock.setLanguage.mockReset();
    apiMock.logout.mockReset();
    apiMock.getPosts.mockReset();
    toastMock.error.mockReset();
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
    apiMock.getPosts.mockResolvedValue({ items: [], page: 1, per_page: 20, total_pages: 1, total_items: 0 });
    apiMock.logout.mockResolvedValue({ status: "ok" });
    apiMock.getPublicConfig.mockResolvedValue({ botUsername: "demo_bot" });

    const queryClient = createAppQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <SessionProvider>
          <MemoryRouter initialEntries={["/"]}>
            <Routes>
              <Route
                path="/login"
                element={
                  <LoginGuard>
                    <LoginPage />
                  </LoginGuard>
                }
              />
              <Route element={<ProtectedLayout />}>
                <Route path="/" element={<DashboardStub />} />
              </Route>
            </Routes>
          </MemoryRouter>
        </SessionProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByText("Dashboard for admin_user")).toBeInTheDocument();
    await waitFor(() => {
      expect(queryClient.getQueryData(["posts", 1])).toBeDefined();
    });

    fireEvent.click(screen.getByRole("button", { name: "Trigger logout" }));

    expect(await screen.findByText("Admin Login")).toBeInTheDocument();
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
    apiMock.getPosts.mockResolvedValue({ items: [], page: 1, per_page: 20, total_pages: 1, total_items: 0 });

    const queryClient = createAppQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <SessionProvider>
          <MemoryRouter initialEntries={["/"]}>
            <Routes>
              <Route path="/login" element={<div>Login screen</div>} />
              <Route element={<ProtectedLayout />}>
                <Route path="/" element={<DashboardStub />} />
              </Route>
            </Routes>
          </MemoryRouter>
        </SessionProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByText("Error: Backend unavailable")).toBeInTheDocument();
    expect(screen.queryByText("Login screen")).not.toBeInTheDocument();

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

    const queryClient = createAppQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <SessionProvider>
          <MemoryRouter initialEntries={["/"]}>
            <Routes>
              <Route path="/login" element={<div>Login screen</div>} />
              <Route element={<ProtectedLayout />}>
                <Route path="/" element={<DashboardStub />} />
              </Route>
            </Routes>
          </MemoryRouter>
        </SessionProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByText("Login screen")).toBeInTheDocument();
    expect(queryClient.getQueryData(["session"])).toBeNull();
  });

  it("fetches /api/config fallback in LoginPage when window config is missing", async () => {
    apiMock.getSession.mockRejectedValue(new ApiError(401, "Unauthorized"));
    apiMock.getPublicConfig.mockResolvedValue({
      botUsername: "dev_fallback_bot",
      defaultLanguage: "en",
    });

    const queryClient = createAppQueryClient();
    const { container } = render(
      <QueryClientProvider client={queryClient}>
        <SessionProvider>
          <MemoryRouter initialEntries={["/login"]}>
            <Routes>
              <Route
                path="/login"
                element={
                  <LoginGuard>
                    <LoginPage />
                  </LoginGuard>
                }
              />
            </Routes>
          </MemoryRouter>
        </SessionProvider>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      const script = container.querySelector("script[data-telegram-login]");
      expect(script?.getAttribute("data-telegram-login")).toBe("dev_fallback_bot");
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
