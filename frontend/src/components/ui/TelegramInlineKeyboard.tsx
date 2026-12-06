import type { ButtonHTMLAttributes, HTMLAttributes, ReactNode, Ref } from "react";
import { ArrowUpRight } from "lucide-react";
import {
  telegramInlineButtonClasses,
  type TelegramInlineButtonTone,
} from "@/components/ui/telegram-inline-styles";
import { cn } from "@/lib/utils";

export type { TelegramInlineButtonTone };

const gridColumnClasses: Record<1 | 2 | 3, string> = {
  1: "grid-cols-1",
  2: "grid-cols-2",
  3: "grid-cols-3",
};

export interface TelegramInlineButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement> {
  tone?: TelegramInlineButtonTone;
  externalGlyph?: boolean;
  fullWidth?: boolean;
  ref?: Ref<HTMLButtonElement>;
}

export function TelegramInlineButton({
  tone = "default",
  externalGlyph = false,
  fullWidth = false,
  type = "button",
  className,
  children,
  ref,
  ...props
}: TelegramInlineButtonProps) {
  return (
    <button
      ref={ref}
      type={type}
      data-tone={tone}
      className={telegramInlineButtonClasses({ tone, fullWidth, className })}
      {...props}
    >
      {children}
      {externalGlyph ? (
        <ArrowUpRight
          aria-hidden="true"
          className="pointer-events-none absolute top-1.5 right-1.5 !size-2.5 opacity-55"
        />
      ) : null}
    </button>
  );
}

export interface TelegramInlineKeyboardProps extends HTMLAttributes<HTMLDivElement> {
  columns?: 1 | 2 | 3;
  ref?: Ref<HTMLDivElement>;
}

export function TelegramInlineKeyboard({
  columns = 2,
  className,
  ref,
  ...props
}: TelegramInlineKeyboardProps) {
  return (
    <div
      ref={ref}
      className={cn(
        "tg-inline-kb [&>button]:w-full",
        gridColumnClasses[columns],
        className,
      )}
      {...props}
    />
  );
}

export interface TelegramInlineRowProps extends HTMLAttributes<HTMLDivElement> {
  columns?: 1 | 2 | 3;
  ref?: Ref<HTMLDivElement>;
}

export function TelegramInlineRow({
  columns = 2,
  className,
  ref,
  ...props
}: TelegramInlineRowProps) {
  return (
    <div
      ref={ref}
      className={cn(
        "grid gap-1.5 [&>button]:w-full",
        gridColumnClasses[columns],
        className,
      )}
      {...props}
    />
  );
}

export interface TelegramDatePillProps {
  children: ReactNode;
  inline?: boolean;
  className?: string;
}

export function TelegramDatePill({
  children,
  inline = false,
  className,
}: TelegramDatePillProps) {
  if (inline) {
    return <span className={cn("tg-date-pill", className)}>{children}</span>;
  }

  return (
    <div className="flex justify-center">
      <span className={cn("tg-date-pill", className)}>{children}</span>
    </div>
  );
}

export interface TelegramBubbleTailProps {
  className?: string;
}

export function TelegramBubbleTail({ className }: TelegramBubbleTailProps) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 9 18"
      width="9"
      height="18"
      className={cn(
        "tg-bubble-tail pointer-events-none absolute bottom-0 -left-[7px] z-[3] h-[18px] w-[9px]",
        className,
      )}
    >
      <path d="M9 0v18H0.6c-.45 0-.65-.56-.3-.85C3.5 14.5 6.8 9.8 8 3.2L9 0Z" />
    </svg>
  );
}
