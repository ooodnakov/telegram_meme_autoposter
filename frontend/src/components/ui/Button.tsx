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
    "bg-[#3390ec] text-white border border-transparent shadow-[inset_0_1px_0_rgba(255,255,255,0.26),0_2px_8px_-2px_rgba(51,144,236,0.36)] hover:bg-[#2780d8] dark:bg-[#8774e1] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_2px_10px_-2px_rgba(135,116,225,0.42)] dark:hover:bg-[#7b71c6]",
  secondary:
    "bg-surface-2/85 text-text border border-transparent hover:bg-hover/95",
  outline:
    "bg-surface/65 text-text border border-border/70 backdrop-blur-md hover:bg-hover/90 hover:border-border-strong/80",
  ghost:
    "bg-transparent text-text-secondary border border-transparent hover:bg-hover/90 hover:text-text",
  danger:
    "bg-danger-solid text-danger-fg border border-transparent shadow-[inset_0_1px_0_rgba(255,255,255,0.2)] hover:opacity-92",
  destructive:
    "bg-danger-solid text-danger-fg border border-transparent shadow-[inset_0_1px_0_rgba(255,255,255,0.2)] hover:opacity-92",
  success:
    "bg-success-solid text-success-fg border border-transparent shadow-[inset_0_1px_0_rgba(255,255,255,0.2)] hover:opacity-92",
};

const sizeClasses: Record<ButtonSize, string> = {
  sm: "h-8 px-3.5 text-xs gap-1.5 rounded-full",
  md: "h-9 px-4 text-sm gap-2 rounded-full",
  lg: "h-10 px-5 text-sm gap-2 rounded-full",
  icon: "h-9 w-9 p-0 rounded-full",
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
    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/45 focus-visible:ring-offset-1 focus-visible:ring-offset-surface",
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
