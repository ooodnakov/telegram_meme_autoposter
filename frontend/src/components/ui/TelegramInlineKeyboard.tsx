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

const bottomCornerClasses: Record<1 | 2 | 3, string> = {
  1: "[&>.tg-inline-btn:last-child]:!rounded-b-[15px]",
  2: "[&>.tg-inline-btn:last-child]:!rounded-br-[15px] [&>.tg-inline-btn:nth-child(2n+1):nth-last-child(-n+2)]:!rounded-bl-[15px] [&>.tg-inline-btn.col-span-full:last-child]:!rounded-bl-[15px]",
  3: "[&>.tg-inline-btn:last-child]:!rounded-br-[15px] [&>.tg-inline-btn:nth-child(3n+1):nth-last-child(-n+3)]:!rounded-bl-[15px] [&>.tg-inline-btn.col-span-full:last-child]:!rounded-bl-[15px]",
};

const INCOMING_APPENDIX_PATH =
  "M3 17h6V0c-.193 2.84-.876 5.767-2.05 8.782-.904 2.325-2.446 4.485-4.625 6.48A1 1 0 003 17z";
const OUTGOING_APPENDIX_PATH =
  "M6 17H0V0c.193 2.84.876 5.767 2.05 8.782.904 2.325 2.446 4.485 4.625 6.48A1 1 0 016 17z";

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
          className="pointer-events-none absolute top-[3px] right-[3px] !size-3 !text-white opacity-75"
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
        "tg-inline-kb !mt-[4px] !gap-[4px] [&>button]:w-full [&>a]:w-full [&>[data-inline-row]:last-child>.tg-inline-btn:first-child]:!rounded-bl-[15px] [&>[data-inline-row]:last-child>.tg-inline-btn:last-child]:!rounded-br-[15px]",
        gridColumnClasses[columns],
        bottomCornerClasses[columns],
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
      data-inline-row=""
      className={cn(
        "grid gap-[4px] [&>button]:w-full [&>a]:w-full",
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
  sticky?: boolean;
  stickyOffsetClassName?: string;
  className?: string;
  "data-testid"?: string;
}

const DATE_PILL_CLASSES =
  "tg-date-pill !rounded-full !bg-black/44 dark:!bg-black/52 !px-3 !py-[3px] !text-[13px] !leading-[18px] !font-medium !text-white [-webkit-backdrop-filter:blur(10px)] !backdrop-blur-md shadow-[0_1px_2px_rgba(0,0,0,0.14)]";

export function TelegramDatePill({
  children,
  inline = false,
  sticky = false,
  stickyOffsetClassName,
  className,
  "data-testid": dataTestId,
}: TelegramDatePillProps) {
  if (inline) {
    return (
      <span data-testid={dataTestId} className={cn(DATE_PILL_CLASSES, className)}>
        {children}
      </span>
    );
  }

  return (
    <div
      data-testid={dataTestId}
      className={cn(
        "flex justify-center",
        sticky &&
          cn(
            "pointer-events-none sticky z-10 py-0.5",
            stickyOffsetClassName ?? "top-[4.25rem] lg:top-[5rem]",
          ),
      )}
    >
      <span
        className={cn(
          DATE_PILL_CLASSES,
          sticky && "pointer-events-auto",
          className,
        )}
      >
        {children}
      </span>
    </div>
  );
}

export interface TelegramBubbleTailProps {
  isOwn?: boolean;
  className?: string;
}

export function TelegramBubbleTail({
  isOwn = false,
  className,
}: TelegramBubbleTailProps) {
  const path = isOwn ? OUTGOING_APPENDIX_PATH : INCOMING_APPENDIX_PATH;

  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 9 20"
      width="9"
      height="20"
      data-own={isOwn ? "true" : undefined}
      style={isOwn ? { fill: "var(--tg-bubble-out)" } : undefined}
      className={cn(
        "tg-bubble-tail pointer-events-none absolute bottom-0 z-[3] h-[20px] w-[9px]",
        isOwn
          ? "-right-[8px] drop-shadow-[1px_1px_0.75px_rgba(16,35,47,0.12)] dark:drop-shadow-[1px_1px_1px_rgba(0,0,0,0.34)]"
          : "-left-[8px]",
        className,
      )}
    >
      <g transform="translate(0 3)">
        <path d={path} />
      </g>
    </svg>
  );
}
