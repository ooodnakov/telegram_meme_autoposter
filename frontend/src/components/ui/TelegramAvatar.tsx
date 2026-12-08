import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

export type TelegramPeerColor =
  | "blue"
  | "green"
  | "orange"
  | "violet"
  | "teal"
  | "rose"
  | "red"
  | "sky"
  | "indigo"
  | "amber"
  | "slate";

export type TelegramAvatarSize = "xs" | "sm" | "md" | "lg" | "chat" | "xl";

/* Official Telegram Web A (telegram-tt) 7 peer hues + archive neutral */
const peerBaseHex: Record<TelegramPeerColor, string> = {
  red: "#e5534b",
  orange: "#f09336",
  violet: "#8774e1",
  green: "#4fae4e",
  teal: "#3ba8c6",
  blue: "#3390ec",
  rose: "#e05b9c",
  sky: "#3ba8c6",
  indigo: "#8774e1",
  amber: "#f09336",
  slate: "#8e9aa6",
};

const sizeClasses: Record<TelegramAvatarSize, { box: string; icon: string }> = {
  xs: { box: "h-7 w-7 text-[11px]", icon: "h-3.5 w-3.5" },
  sm: { box: "h-9 w-9 text-[13px]", icon: "h-4 w-4" },
  md: { box: "h-[42px] w-[42px] text-[15px]", icon: "h-[18px] w-[18px]" },
  lg: { box: "h-12 w-12 text-[17px]", icon: "h-[22px] w-[22px]" },
  chat: { box: "h-[54px] w-[54px] text-[19px]", icon: "h-[24px] w-[24px]" },
  xl: { box: "h-[88px] w-[88px] text-[28px]", icon: "h-10 w-10" },
};

export interface TelegramAvatarProps {
  color?: TelegramPeerColor;
  size?: TelegramAvatarSize;
  icon?: LucideIcon;
  iconClassName?: string;
  label?: string;
  children?: ReactNode;
  activeRing?: boolean;
  className?: string;
}

export function TelegramAvatar({
  color = "blue",
  size = "md",
  icon: Icon,
  iconClassName,
  label,
  children,
  activeRing = false,
  className,
}: TelegramAvatarProps) {
  const sizing = sizeClasses[size];
  const baseHex = peerBaseHex[color];

  return (
    <span
      aria-hidden={label ? undefined : true}
      style={{
        backgroundColor: baseHex,
        backgroundImage: `linear-gradient(180deg, color-mix(in srgb, #ffffff 26%, ${baseHex}) 0%, ${baseHex} 100%)`,
      }}
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-full font-semibold text-white select-none shadow-[inset_0_1px_0_rgba(255,255,255,0.24)]",
        sizing.box,
        activeRing && "ring-2 ring-white/45",
        className,
      )}
    >
      {children ?? (Icon ? <Icon className={cn(sizing.icon, iconClassName)} strokeWidth={2} /> : label)}
    </span>
  );
}
