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
        "flex h-9 w-full rounded-full border-2 border-transparent bg-surface-2 px-4 py-1.5 text-sm text-text",
        "placeholder:text-text-secondary",
        "transition-[border-color,background-color,box-shadow] duration-150",
        "hover:bg-hover/90 focus:border-[#3390EC] focus:bg-surface focus:ring-2 focus:ring-[#3390EC]/18 focus:outline-none focus-visible:border-[#3390EC] focus-visible:bg-surface focus-visible:outline-none dark:focus:border-[#8774E1] dark:focus:ring-[#8774E1]/22 dark:focus-visible:border-[#8774E1]",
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
        "flex min-h-24 w-full rounded-[18px] border-2 border-transparent bg-surface-2 px-4 py-2.5 text-sm text-text",
        "placeholder:text-text-secondary",
        "transition-[border-color,background-color,box-shadow] duration-150",
        "hover:bg-hover/90 focus:border-[#3390EC] focus:bg-surface focus:ring-2 focus:ring-[#3390EC]/18 focus:outline-none focus-visible:border-[#3390EC] focus-visible:bg-surface focus-visible:outline-none dark:focus:border-[#8774E1] dark:focus:ring-[#8774E1]/22 dark:focus-visible:border-[#8774E1]",
        "disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
      {...props}
    />
  );
}
