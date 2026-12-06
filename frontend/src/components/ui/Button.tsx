import type { ButtonHTMLAttributes, Ref } from "react";
import { cn } from "@/lib/utils";

export type ButtonVariant =
  | "primary"
  | "secondary"
  | "outline"
  | "ghost"
  | "danger"
  | "destructive"
  | "success";

export type ButtonSize = "sm" | "md" | "lg" | "icon";

const variantClasses: Record<ButtonVariant, string> = {
  primary:
    "bg-accent text-accent-fg border border-transparent hover:bg-accent-hover",
  secondary:
    "bg-surface-2 text-text border border-transparent hover:bg-hover",
  outline:
    "bg-surface text-text border border-border-strong hover:bg-hover",
  ghost:
    "bg-transparent text-text-secondary border border-transparent hover:bg-hover hover:text-text",
  danger:
    "bg-danger-solid text-danger-fg border border-transparent hover:opacity-92",
  destructive:
    "bg-danger-solid text-danger-fg border border-transparent hover:opacity-92",
  success:
    "bg-success-solid text-success-fg border border-transparent hover:opacity-92",
};

const sizeClasses: Record<ButtonSize, string> = {
  sm: "h-8 px-3 text-xs gap-1.5 rounded-[10px]",
  md: "h-9 px-3.5 text-sm gap-2 rounded-[10px]",
  lg: "h-10 px-4 text-sm gap-2 rounded-[10px]",
  icon: "h-9 w-9 p-0 rounded-[10px]",
};

export function buttonClasses({
  variant = "primary",
  size = "md",
  className,
}: {
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
} = {}): string {
  return cn(
    "tap-pressable inline-flex items-center justify-center font-medium whitespace-nowrap select-none cursor-pointer",
    "disabled:pointer-events-none disabled:opacity-45",
    "[&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg]:size-4",
    variantClasses[variant],
    sizeClasses[size],
    className,
  );
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  ref?: Ref<HTMLButtonElement>;
}

export function Button({
  variant = "primary",
  size = "md",
  type = "button",
  className,
  ref,
  ...props
}: ButtonProps) {
  return (
    <button
      ref={ref}
      type={type}
      className={buttonClasses({ variant, size, className })}
      {...props}
    />
  );
}
