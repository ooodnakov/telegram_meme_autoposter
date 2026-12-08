import type { ReactNode } from "react";
import { AlertCircle, Inbox, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/utils";

export function LoadingState({
  label,
  embedded = false,
  className,
}: {
  label: string;
  embedded?: boolean;
  className?: string;
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        "flex flex-col items-center justify-center gap-3 px-6 py-12 text-center",
        !embedded && "weba-glass-island rounded-[24px]",
        className,
      )}
    >
      <div className="flex h-11 w-11 items-center justify-center rounded-full bg-accent-soft text-tg-link">
        <Loader2 className="h-5 w-5 animate-spin motion-reduce:animate-none" />
      </div>
      <p className="text-[13px] leading-[1.45] font-medium text-text-secondary">
        {label}
      </p>
    </div>
  );
}

export function EmptyState({
  title,
  description,
  icon,
  action,
  embedded = false,
  className,
}: {
  title: string;
  description?: string;
  icon?: ReactNode;
  action?: ReactNode;
  embedded?: boolean;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center gap-2.5 px-6 py-11 text-center",
        !embedded && "weba-glass-island rounded-[24px]",
        className,
      )}
    >
      <div className="flex h-12 w-12 items-center justify-center rounded-full border border-border/50 bg-surface-2/75 text-text-secondary dark:bg-white/[0.06]">
        {icon ?? <Inbox className="h-5 w-5" />}
      </div>
      <div className="max-w-md space-y-1">
        <p className="text-[15px] leading-[1.35] font-medium text-text">{title}</p>
        {description ? (
          <p className="text-[13px] leading-[1.45] text-text-secondary">
            {description}
          </p>
        ) : null}
      </div>
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}

export function ErrorState({
  message,
  retryLabel,
  onRetry,
  embedded = false,
  className,
}: {
  message: string;
  retryLabel?: string;
  onRetry?: () => void;
  embedded?: boolean;
  className?: string;
}) {
  return (
    <div
      role="alert"
      className={cn(
        "flex flex-col items-center justify-center gap-3 px-6 py-11 text-center",
        !embedded && "weba-glass-island rounded-[24px]",
        className,
      )}
    >
      <div className="flex h-12 w-12 items-center justify-center rounded-full bg-danger-soft text-danger-ink">
        <AlertCircle className="h-5 w-5" />
      </div>
      <p className="max-w-md text-[15px] leading-[1.4] font-medium text-text">
        {message}
      </p>
      {onRetry && retryLabel ? (
        <Button variant="outline" size="sm" onClick={onRetry}>
          {retryLabel}
        </Button>
      ) : null}
    </div>
  );
}
