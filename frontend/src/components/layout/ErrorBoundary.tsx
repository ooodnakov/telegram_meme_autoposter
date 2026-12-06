import { Component, type ErrorInfo, type ReactNode } from "react";
import { ErrorState } from "@/components/ui/PageState";
import { useSession } from "@/providers/SessionProvider";

interface ErrorBoundaryInnerProps {
  children: ReactNode;
  resetKey?: string;
  fallbackMessage: string;
  retryLabel: string;
}

interface ErrorBoundaryState {
  error: Error | null;
}

class ErrorBoundaryInner extends Component<
  ErrorBoundaryInnerProps,
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Unhandled UI error:", error, info);
  }

  componentDidUpdate(prevProps: ErrorBoundaryInnerProps) {
    if (this.state.error && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ error: null });
    }
  }

  handleRetry = () => {
    this.setState({ error: null });
  };

  render() {
    if (this.state.error) {
      return (
        <ErrorState
          message={this.props.fallbackMessage}
          retryLabel={this.props.retryLabel}
          onRetry={this.handleRetry}
        />
      );
    }
    return this.props.children;
  }
}

export function ErrorBoundary({
  children,
  resetKey,
}: {
  children: ReactNode;
  resetKey?: string;
}) {
  const { t } = useSession();

  return (
    <ErrorBoundaryInner
      resetKey={resetKey}
      fallbackMessage={t("unexpectedError")}
      retryLabel={t("retry")}
    >
      {children}
    </ErrorBoundaryInner>
  );
}
