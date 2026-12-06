import { lazy, Suspense, type ReactNode } from "react";
import {
  createBrowserHistory,
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  Navigate,
  Outlet,
  type RouterHistory,
} from "@tanstack/react-router";
import { AppShell } from "@/components/layout/AppShell";
import { ErrorState } from "@/components/ui/PageState";
import { ApiError } from "@/lib/api";
import { useSession } from "@/providers/SessionProvider";

const LoginPage = lazy(() => import("@/pages/LoginPage"));
const DashboardPage = lazyRouteComponent(() => import("@/pages/DashboardPage"));
const SwipeReviewPage = lazyRouteComponent(
  () => import("@/pages/SwipeReviewPage"),
);
const SuggestionsPage = lazyRouteComponent(
  () => import("@/pages/SuggestionsPage"),
);
const PostsPage = lazyRouteComponent(() => import("@/pages/PostsPage"));
const BatchPage = lazyRouteComponent(() => import("@/pages/BatchPage"));
const QueuePage = lazyRouteComponent(() => import("@/pages/QueuePage"));
const TrashPage = lazyRouteComponent(() => import("@/pages/TrashPage"));
const StatsPage = lazyRouteComponent(() => import("@/pages/StatsPage"));
const LeaderboardPage = lazyRouteComponent(
  () => import("@/pages/LeaderboardPage"),
);
const JobsPage = lazyRouteComponent(() => import("@/pages/JobsPage"));
const EventsPage = lazyRouteComponent(() => import("@/pages/EventsPage"));
const SettingsPage = lazyRouteComponent(() => import("@/pages/SettingsPage"));
const NotFoundPage = lazy(() => import("@/pages/NotFoundPage"));

export interface PaginatedSearch {
  page: number;
}

export interface SuggestionsSearch extends PaginatedSearch {
  sort: "newest" | "oldest";
}

export interface PostsSearch extends PaginatedSearch {
  q: string;
  kind: "all" | "image" | "video";
  layout: "all" | "single" | "group";
  source: string;
  sort: "newest" | "oldest";
}

export interface EventsSearch extends PaginatedSearch {
  q: string;
  origin: string;
}

function parsePage(value: unknown): number {
  const num = typeof value === "number" ? value : Number(value);
  return Number.isInteger(num) && num >= 1 ? num : 1;
}

function parseSort(value: unknown): "newest" | "oldest" {
  return value === "oldest" ? "oldest" : "newest";
}

function parseKind(value: unknown): "all" | "image" | "video" {
  return value === "image" || value === "video" ? value : "all";
}

function parseLayout(value: unknown): "all" | "single" | "group" {
  return value === "single" || value === "group" ? value : "all";
}

function parseString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

export function validatePaginatedSearch(
  search: Record<string, unknown>,
): PaginatedSearch {
  return { page: parsePage(search.page) };
}

export function validateSuggestionsSearch(
  search: Record<string, unknown>,
): SuggestionsSearch {
  return {
    page: parsePage(search.page),
    sort: parseSort(search.sort),
  };
}

export function validatePostsSearch(search: Record<string, unknown>): PostsSearch {
  return {
    page: parsePage(search.page),
    q: parseString(search.q, ""),
    kind: parseKind(search.kind),
    layout: parseLayout(search.layout),
    source: parseString(search.source, "all") || "all",
    sort: parseSort(search.sort),
  };
}

export function validateEventsSearch(
  search: Record<string, unknown>,
): EventsSearch {
  return {
    page: parsePage(search.page),
    q: parseString(search.q, ""),
    origin: parseString(search.origin, "all") || "all",
  };
}

function FullscreenLoading() {
  const { t } = useSession();
  return (
    <div
      role="status"
      className="flex min-h-dvh items-center justify-center bg-bg text-sm text-text-secondary"
    >
      {t("loading")}
    </div>
  );
}

export function LoginGuard({ children }: { children: ReactNode }) {
  const { isAuthenticated, isLoading } = useSession();

  if (isLoading) {
    return <FullscreenLoading />;
  }

  if (isAuthenticated) {
    return <Navigate to="/" replace />;
  }

  return <Suspense fallback={<FullscreenLoading />}>{children}</Suspense>;
}

export function ProtectedLayout() {
  const { isAuthenticated, isLoading, error, retrySession, t } = useSession();

  if (isLoading) {
    return <FullscreenLoading />;
  }

  if (!isAuthenticated) {
    const isUnauthorized = error instanceof ApiError && error.status === 401;
    if (error && !isUnauthorized) {
      return (
        <div className="flex min-h-dvh items-center justify-center bg-bg p-6">
          <div className="w-full max-w-md">
            <ErrorState
              message={t("errorPrefix", { message: error.message })}
              retryLabel={t("retry")}
              onRetry={() => void retrySession()}
            />
          </div>
        </div>
      );
    }
    return <Navigate to="/login" replace />;
  }

  return (
    <AppShell>
      <Outlet />
    </AppShell>
  );
}

export const rootRoute = createRootRoute({
  component: () => <Outlet />,
  notFoundComponent: () => (
    <Suspense fallback={<FullscreenLoading />}>
      <NotFoundPage />
    </Suspense>
  ),
});

export const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/login",
  component: () => (
    <LoginGuard>
      <LoginPage />
    </LoginGuard>
  ),
});

export const protectedRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: "_protected",
  component: ProtectedLayout,
});

export const dashboardRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/",
  component: DashboardPage,
});

export const swipeReviewRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/swipe-review",
  component: SwipeReviewPage,
});

export const suggestionsRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/suggestions",
  validateSearch: validateSuggestionsSearch,
  component: SuggestionsPage,
});

export const postsRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/posts",
  validateSearch: validatePostsSearch,
  component: PostsPage,
});

export const batchRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/batch",
  validateSearch: validatePaginatedSearch,
  component: BatchPage,
});

export const queueRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/queue",
  validateSearch: validatePaginatedSearch,
  component: QueuePage,
});

export const trashRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/trash",
  validateSearch: validatePaginatedSearch,
  component: TrashPage,
});

export const statsRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/stats",
  component: StatsPage,
});

export const leaderboardRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/leaderboard",
  component: LeaderboardPage,
});

export const jobsRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/jobs",
  component: JobsPage,
});

export const eventsRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/events",
  validateSearch: validateEventsSearch,
  component: EventsPage,
});

export const settingsRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/settings",
  component: SettingsPage,
});

export const notFoundRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "$",
  component: NotFoundPage,
});

export const routeTree = rootRoute.addChildren([
  loginRoute,
  protectedRoute.addChildren([
    dashboardRoute,
    swipeReviewRoute,
    suggestionsRoute,
    postsRoute,
    batchRoute,
    queueRoute,
    trashRoute,
    statsRoute,
    leaderboardRoute,
    jobsRoute,
    eventsRoute,
    settingsRoute,
    notFoundRoute,
  ]),
]);

export function createAppRouter(history?: RouterHistory) {
  return createRouter({
    routeTree,
    history: history ?? (typeof window !== "undefined" ? createBrowserHistory() : undefined),
    defaultPreload: "intent",
  });
}

export const appRouter = createAppRouter();

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof appRouter;
  }
}
