import { cn } from "@/lib/utils";

export type TelegramInlineButtonTone =
  | "default"
  | "accent"
  | "success"
  | "danger"
  | "scheduled";

const toneClasses: Record<TelegramInlineButtonTone, string> = {
  default:
    "!bg-[rgba(0,0,0,0.18)] hover:!bg-[rgba(0,0,0,0.28)] !border-white/14 !text-white hover:!text-white dark:!bg-[rgba(0,0,0,0.30)] dark:hover:!bg-[rgba(0,0,0,0.44)] dark:!border-white/10 dark:!text-white dark:hover:!text-white",
  accent:
    "tg-inline-btn-accent !bg-[rgba(15,48,84,0.30)] hover:!bg-[rgba(22,74,128,0.46)] !border-[#7cc4ff]/24 !text-white hover:!text-white [&_svg]:text-[#cce7ff] dark:!bg-[rgba(45,35,88,0.44)] dark:hover:!bg-[rgba(62,48,120,0.62)] dark:!border-[#a799f0]/22 dark:!text-white dark:hover:!text-white dark:[&_svg]:text-[#d5ccff]",
  success:
    "tg-inline-btn-success !bg-[rgba(12,54,30,0.30)] hover:!bg-[rgba(18,78,44,0.46)] !border-[#86efac]/24 !text-white hover:!text-white [&_svg]:text-[#bbf7d0] dark:!bg-[rgba(16,52,32,0.44)] dark:hover:!bg-[rgba(24,74,46,0.62)] dark:!border-[#6ee7b7]/20 dark:!text-white dark:hover:!text-white dark:[&_svg]:text-[#9df2bf]",
  danger:
    "tg-inline-btn-danger !bg-[rgba(86,22,22,0.32)] hover:!bg-[rgba(116,28,28,0.48)] !border-[#fca5a5]/24 !text-white hover:!text-white [&_svg]:text-[#fecaca] dark:!bg-[rgba(76,22,24,0.46)] dark:hover:!bg-[rgba(104,30,34,0.64)] dark:!border-[#fca5a5]/20 dark:!text-white dark:hover:!text-white dark:[&_svg]:text-[#ffb4b4]",
  scheduled:
    "tg-inline-btn-scheduled !bg-[rgba(46,34,92,0.32)] hover:!bg-[rgba(64,48,124,0.48)] !border-[#c4b5fd]/24 !text-white hover:!text-white [&_svg]:text-[#e0d7ff] dark:!bg-[rgba(42,32,84,0.44)] dark:hover:!bg-[rgba(58,44,114,0.62)] dark:!border-[#a799f0]/24 dark:!text-white dark:hover:!text-white dark:[&_svg]:text-[#c8bdff]",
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
    "tg-inline-btn w-full min-w-0 !h-auto min-h-[36px] py-1.5 overflow-hidden !rounded-[8px] !text-[13.5px] !leading-[1.25] !font-medium !text-white [-webkit-backdrop-filter:blur(12px)] !backdrop-blur-md !shadow-[0_1px_2px_rgba(0,0,0,0.14)] active:enabled:!scale-[0.98] motion-reduce:active:!scale-100 [&>span]:truncate [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg]:size-4",
    toneClasses[tone],
    fullWidth && "col-span-full",
    className,
  );
}
