import { Suspense, type ReactElement } from "react";
import { Navigate, Outlet, useLocation } from "react-router-dom";
import DashboardLayout from "@/components/DashboardLayout";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { ErrorState, LoadingState } from "@/components/PageState";
import { useSession } from "@/components/SessionProvider";
import { ApiError } from "@/lib/api";

function FullscreenLoading() {
  const { t } = useSession();
  return (
    <div className="flex min-h-screen items-center justify-center bg-background text-muted-foreground">
      {t("loading")}
    </div>
  );
}

export function ProtectedLayout() {
  const location = useLocation();
  const { isAuthenticated, isLoading, error, retrySession, t } = useSession();

  if (isLoading) {
    return <FullscreenLoading />;
  }

  if (!isAuthenticated) {
    const isUnauthorized = error instanceof ApiError && error.status === 401;
    if (error && !isUnauthorized) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-background p-6">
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
    <DashboardLayout>
      <ErrorBoundary resetKey={location.pathname}>
        <Suspense fallback={<LoadingState label={t("loading")} />}>
          <Outlet />
        </Suspense>
      </ErrorBoundary>
    </DashboardLayout>
  );
}

export function LoginGuard({ children }: { children: ReactElement }) {
  const { isAuthenticated, isLoading } = useSession();

  if (isLoading) {
    return <FullscreenLoading />;
  }

  if (isAuthenticated) {
    return <Navigate to="/" replace />;
  }

  return <Suspense fallback={<FullscreenLoading />}>{children}</Suspense>;
}
