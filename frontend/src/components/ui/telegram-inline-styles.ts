import { cn } from "@/lib/utils";

export type TelegramInlineButtonTone =
  | "default"
  | "accent"
  | "success"
  | "danger"
  | "scheduled";

const toneClasses: Record<TelegramInlineButtonTone, string> = {
  default:
    "!bg-[#101714]/58 hover:!bg-[#101714]/70 !border-white/14 !text-white hover:!text-white dark:!bg-[#111111]/62 dark:hover:!bg-[#111111]/76 dark:!border-white/10 dark:!text-white dark:hover:!text-white",
  accent:
    "tg-inline-btn-accent !bg-[#133252]/64 hover:!bg-[#18416b]/76 !border-[#7cc4ff]/25 !text-white hover:!text-white [&_svg]:text-[#a5d8ff] dark:!bg-[#2b2252]/74 dark:hover:!bg-[#392e6b]/86 dark:!border-[#a799f0]/25 dark:!text-white dark:hover:!text-white dark:[&_svg]:text-[#c4b5fd]",
  success:
    "tg-inline-btn-success !bg-[#0f3820]/64 hover:!bg-[#144a2a]/76 !border-[#86efac]/25 !text-white hover:!text-white [&_svg]:text-[#86efac] dark:!bg-[#113320]/74 dark:hover:!bg-[#17452b]/86 dark:!border-[#6ee7b7]/22 dark:!text-white dark:hover:!text-white dark:[&_svg]:text-[#7ee2a8]",
  danger:
    "tg-inline-btn-danger !bg-[#4c1717]/66 hover:!bg-[#611d1d]/78 !border-[#fca5a5]/25 !text-white hover:!text-white [&_svg]:text-[#fecaca] dark:!bg-[#421517]/76 dark:hover:!bg-[#591d20]/88 dark:!border-[#fca5a5]/22 dark:!text-white dark:hover:!text-white dark:[&_svg]:text-[#ffa8a8]",
  scheduled:
    "tg-inline-btn-scheduled !bg-[#281f4f]/64 hover:!bg-[#352968]/76 !border-[#c4b5fd]/25 !text-white hover:!text-white [&_svg]:text-[#d4c9ff] dark:!bg-[#271e4c]/74 dark:hover:!bg-[#362a68]/86 dark:!border-[#a799f0]/26 dark:!text-white dark:hover:!text-white dark:[&_svg]:text-[#a799f0]",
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
    "tg-inline-btn w-full min-w-0 overflow-hidden !rounded-[6px] !font-medium !backdrop-blur-md !shadow-[0_1px_2px_rgba(0,0,0,0.16)] [&>span]:truncate [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg]:size-4",
    toneClasses[tone],
    fullWidth && "col-span-full",
    className,
  );
}
