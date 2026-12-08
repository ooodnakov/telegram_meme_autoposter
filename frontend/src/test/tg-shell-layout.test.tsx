import { QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppShell } from "@/components/layout/AppShell";
import { PageHeader } from "@/components/ui/PageHeader";
import { createAppQueryClient } from "@/lib/query-client";
import { SessionProvider } from "@/providers/SessionProvider";
import { ThemeProvider } from "@/providers/ThemeProvider";

const apiMock = vi.hoisted(() => ({
  getSession: vi.fn(),
  getDashboard: vi.fn(),
  setLanguage: vi.fn(),
  logout: vi.fn(),
}));

vi.mock("sonner", () => ({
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
      setLanguage: apiMock.setLanguage,
      logout: apiMock.logout,
    },
  };
});

function renderShellRoute(initialPath: string, pageNode: React.ReactNode) {
  const queryClient = createAppQueryClient();
  const root = createRootRoute({ component: () => <Outlet /> });
  const shellLayout = createRoute({
    getParentRoute: () => root,
    id: "_shell",
    component: () => (
      <AppShell>
        <Outlet />
      </AppShell>
    ),
  });
  const postsRoute = createRoute({
    getParentRoute: () => shellLayout,
    path: "/posts",
    component: () => pageNode,
  });
  const settingsRoute = createRoute({
    getParentRoute: () => shellLayout,
    path: "/settings",
    component: () => pageNode,
  });
  const queueRoute = createRoute({
    getParentRoute: () => shellLayout,
    path: "/queue",
    component: () => pageNode,
  });

  const router = createRouter({
    routeTree: root.addChildren([
      shellLayout.addChildren([postsRoute, settingsRoute, queueRoute]),
    ]),
    history: createMemoryHistory({ initialEntries: [initialPath] }),
  });

  return render(
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <SessionProvider>
          <RouterProvider router={router} />
        </SessionProvider>
      </QueryClientProvider>
    </ThemeProvider>,
  );
}

describe("Telegram Web A AppShell & PageHeader layout", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    apiMock.getSession.mockResolvedValue({
      user_id: 42,
      username: "tg_admin",
      language: "en",
      languages: { en: "English", ru: "Russian" },
      default_language: "en",
      bot_username: "meme_bot",
    });
    apiMock.getDashboard.mockResolvedValue({
      suggestions_count: 12,
      posts_count: 4418,
      batch_count: 5,
      scheduled_count: 3,
      trash_count: 2,
      next_scheduled_at: "2026-12-08T14:30:00Z",
      daily: {},
      recent_events: [],
    });
  });

  it("renders Telegram Web A LeftColumn, underline folder tabs, 54px chat rows, and inverted active badge", async () => {
    renderShellRoute(
      "/posts",
      <PageHeader
        title="Posts"
        count={4418}
        description="4418 items"
        actions={<button type="button">Refresh</button>}
      />,
    );

    const aside = await screen.findByRole("complementary");
    expect(aside).toHaveClass("lg:w-[340px]", "lg:border-r", "lg:shadow-none");

    // Folder underline tabs (44px, role="group" with aria-pressed so page tablists stay unique)
    const folderBar = within(aside).getByRole("group", { name: "Chat folders" });
    expect(folderBar).toHaveClass("h-[44px]", "border-b");
    const moderationTab = within(folderBar).getByRole("button", {
      name: /Moderation/,
    });
    expect(moderationTab).toHaveAttribute("aria-pressed", "false");

    // Clicking folder tab filters the chat rows cleanly
    fireEvent.click(moderationTab);
    expect(moderationTab).toHaveAttribute("aria-pressed", "true");
    expect(within(aside).getByRole("link", { name: /Posts/ })).toBeInTheDocument();
    expect(within(aside).queryByRole("link", { name: /Settings/ })).not.toBeInTheDocument();

    // Active chat row has authentic 72px height, 54px avatar, solid Web A active fill & inverted white badge
    const activeRow = within(aside).getByRole("link", { name: /Posts/ });
    expect(activeRow).toHaveAttribute("aria-current", "page");
    expect(activeRow).toHaveClass(
      "min-h-[72px]",
      "rounded-[12px]",
      "bg-[#3390EC]",
      "dark:bg-[#766AC8]",
    );
    expect(activeRow.querySelector(".h-\\[54px\\].w-\\[54px\\]")).not.toBeNull();
    const badge = within(activeRow).getByText("999+");
    expect(badge).toHaveClass("h-[24px]", "min-w-[24px]", "bg-white", "text-[#3390EC]");
  });

  it("eliminates mobile double-header repetition in PageHeader while keeping <h1> accessible and actions single-mounted", async () => {
    const { unmount } = renderShellRoute(
      "/posts",
      <PageHeader
        title="Posts"
        count={4418}
        description="4418 items"
        actions={<button type="button">Select</button>}
      />,
    );

    const postsHeading = await screen.findByRole("heading", { name: "Posts" });
    expect(postsHeading.closest(".sr-only.lg\\:not-sr-only")).not.toBeNull();
    // Action button exists exactly once (never duplicated for mobile vs desktop)
    expect(screen.getAllByRole("button", { name: "Select" })).toHaveLength(1);
    const headerBar = postsHeading.closest("header")?.querySelector(".weba-glass");
    expect(headerBar).toHaveClass(
      "rounded-[20px]",
      "px-3",
      "py-2",
      "lg:min-h-[56px]",
      "lg:rounded-[28px]",
    );

    unmount();

    // Without actions (e.g. SettingsPage): zero duplicate box on mobile, sr-only heading inside <header>
    renderShellRoute(
      "/settings",
      <PageHeader title="Settings" description="Channels and appearance" count={4} />,
    );

    const settingsHeading = await screen.findByRole("heading", { name: "Settings" });
    const settingsHeader = settingsHeading.closest("header");
    expect(settingsHeader).not.toBeNull();
    const srOnlyWrapper = settingsHeader?.firstElementChild;
    expect(srOnlyWrapper).toHaveClass("sr-only", "lg:not-sr-only");
    expect(srOnlyWrapper?.querySelector(".weba-glass")).toHaveClass(
      "min-h-[56px]",
      "rounded-[28px]",
    );
  });

  it("opens and closes CommandPalette via search trigger and Escape", async () => {
    renderShellRoute("/posts", <PageHeader title="Posts" />);

    const aside = await screen.findByRole("complementary");
    fireEvent.click(within(aside).getByRole("button", { name: "Quick jump" }));

    const dialog = await screen.findByRole("dialog", { name: "Command palette" });
    expect(dialog).toBeInTheDocument();

    fireEvent.keyDown(within(dialog).getByRole("textbox"), { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Command palette" })).not.toBeInTheDocument();
  });
});
