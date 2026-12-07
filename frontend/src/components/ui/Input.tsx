import type { InputHTMLAttributes, Ref, TextareaHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  ref?: Ref<HTMLInputElement>;
}

export function Input({ className, ref, ...props }: InputProps) {
  return (
    <input
      ref={ref}
      className={cn(
        "flex h-9 w-full rounded-[12px] border border-border-strong bg-surface-2 px-3.5 py-1.5 text-sm text-text",
        "placeholder:text-text-secondary",
        "transition-[border-color,background-color,box-shadow] duration-150",
        "focus:border-accent focus:bg-surface focus:ring-2 focus:ring-accent/25 focus:outline-none",
        "disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
      {...props}
    />
  );
}

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  ref?: Ref<HTMLTextAreaElement>;
}

export function Textarea({ className, ref, ...props }: TextareaProps) {
  return (
    <textarea
      ref={ref}
      className={cn(
        "flex min-h-24 w-full rounded-[12px] border border-border-strong bg-surface-2 px-3.5 py-2 text-sm text-text",
        "placeholder:text-text-secondary",
        "transition-[border-color,background-color,box-shadow] duration-150",
        "focus:border-accent focus:bg-surface focus:ring-2 focus:ring-accent/25 focus:outline-none",
        "disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
      {...props}
    />
  );
}
