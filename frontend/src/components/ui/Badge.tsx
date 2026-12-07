import type { HTMLAttributes, Ref } from "react";
import { cn } from "@/lib/utils";

export type BadgeVariant =
  | "default"
  | "primary"
  | "success"
  | "warning"
  | "danger"
  | "destructive"
  | "scheduled"
  | "muted";

export type BadgeStatusVariant = BadgeVariant;

const variantClasses: Record<BadgeVariant, string> = {
  default: "bg-surface-2/85 text-text border-border/70",
  muted: "bg-surface-2/80 text-text-secondary border-transparent",
  primary: "bg-accent-soft text-tg-link border-transparent",
  success: "bg-success-soft text-success-ink border-transparent",
  warning: "bg-warning-soft text-warning-ink border-transparent",
  danger: "bg-danger-soft text-danger-ink border-transparent",
  destructive: "bg-danger-soft text-danger-ink border-transparent",
  scheduled: "bg-scheduled-soft text-scheduled-ink border-transparent",
};

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant;
  ref?: Ref<HTMLSpanElement>;
}

export function Badge({
  variant = "default",
  className,
  ref,
  ...props
}: BadgeProps) {
  return (
    <span
      ref={ref}
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium leading-4 tabular-nums whitespace-nowrap",
        variantClasses[variant],
        className,
      )}
      {...props}
    />
  );
}
