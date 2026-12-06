import { cn } from "@/lib/utils";

export type TelegramInlineButtonTone =
  | "default"
  | "accent"
  | "success"
  | "danger"
  | "scheduled";

const toneClasses: Record<TelegramInlineButtonTone, string> = {
  default: "",
  accent: "tg-inline-btn-accent",
  success: "tg-inline-btn-success",
  danger: "tg-inline-btn-danger",
  scheduled: "tg-inline-btn-scheduled",
};

export function telegramInlineButtonClasses({
  tone = "default",
  fullWidth = false,
  className,
}: {
  tone?: TelegramInlineButtonTone;
  fullWidth?: boolean;
  className?: string;
} = {}): string {
  return cn(
    "tg-inline-btn w-full min-w-0 [&>span]:truncate [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg]:size-4",
    toneClasses[tone],
    fullWidth && "col-span-full",
    className,
  );
}
