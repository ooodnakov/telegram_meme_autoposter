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

export type TelegramAvatarSize = "xs" | "sm" | "md" | "lg" | "xl";

const peerColorClasses: Record<TelegramPeerColor, string> = {
  blue: "bg-gradient-to-b from-[#54A9EB] to-[#2B87D3] text-white",
  green: "bg-gradient-to-b from-[#65C466] to-[#39A347] text-white",
  orange: "bg-gradient-to-b from-[#F59E4C] to-[#E1732E] text-white",
  violet: "bg-gradient-to-b from-[#9882F5] to-[#6E56CF] text-white",
  teal: "bg-gradient-to-b from-[#45C1C6] to-[#269BA3] text-white",
  rose: "bg-gradient-to-b from-[#F06C78] to-[#D64556] text-white",
  red: "bg-gradient-to-b from-[#F26464] to-[#D93838] text-white",
  sky: "bg-gradient-to-b from-[#54B7F5] to-[#2C91D8] text-white",
  indigo: "bg-gradient-to-b from-[#6F8DF5] to-[#4865D4] text-white",
  amber: "bg-gradient-to-b from-[#F5B442] to-[#DA8E1E] text-white",
  slate: "bg-gradient-to-b from-[#8A9AA8] to-[#657584] text-white",
};

const sizeClasses: Record<TelegramAvatarSize, { box: string; icon: string }> = {
  xs: { box: "h-7 w-7 text-[11px]", icon: "h-3.5 w-3.5" },
  sm: { box: "h-9 w-9 text-[13px]", icon: "h-4 w-4" },
  md: { box: "h-[42px] w-[42px] text-[15px]", icon: "h-[18px] w-[18px]" },
  lg: { box: "h-12 w-12 text-[17px]", icon: "h-5 w-5" },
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

  return (
    <span
      aria-hidden={label ? undefined : true}
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-full font-semibold select-none shadow-[inset_0_1px_0_rgba(255,255,255,0.22)]",
        peerColorClasses[color],
        sizing.box,
        activeRing && "ring-2 ring-white/35",
        className,
      )}
    >
      {children ?? (Icon ? <Icon className={cn(sizing.icon, iconClassName)} strokeWidth={2} /> : label)}
    </span>
  );
}
