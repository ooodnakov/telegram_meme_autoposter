import { lazy, Suspense, type ReactNode } from "react";
import { Navigate, Outlet } from "@tanstack/react-router";
import { AppShell } from "@/components/layout/AppShell";
import { ErrorState } from "@/components/ui/PageState";
import { ApiError } from "@/lib/api";
import { useSession } from "@/providers/SessionProvider";

const LoginPage = lazy(() => import("@/pages/LoginPage"));
const NotFoundPage = lazy(() => import("@/pages/NotFoundPage"));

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

export function RootLayout() {
  return <Outlet />;
}

export function RootNotFound() {
  return (
    <Suspense fallback={<FullscreenLoading />}>
      <NotFoundPage />
    </Suspense>
  );
}

export function LoginRouteScreen() {
  return (
    <LoginGuard>
      <LoginPage />
    </LoginGuard>
  );
}
