import { Tooltip as BaseTooltip } from "@base-ui/react/tooltip";
import type { ComponentProps, ReactElement, ReactNode } from "react";
import { cn } from "@/lib/utils";

export function TooltipProvider({
  delay = 400,
  closeDelay = 0,
  children,
}: {
  delay?: number;
  closeDelay?: number;
  children: ReactNode;
}) {
  return (
    <BaseTooltip.Provider delay={delay} closeDelay={closeDelay}>
      {children}
    </BaseTooltip.Provider>
  );
}

export const Tooltip = BaseTooltip.Root;
export const TooltipTrigger = BaseTooltip.Trigger;

export function TooltipContent({
  className,
  sideOffset = 6,
  side = "top",
  children,
  ...props
}: ComponentProps<typeof BaseTooltip.Popup> & {
  sideOffset?: number;
  side?: ComponentProps<typeof BaseTooltip.Positioner>["side"];
}) {
  return (
    <BaseTooltip.Portal>
      <BaseTooltip.Positioner side={side} sideOffset={sideOffset} className="z-50">
        <BaseTooltip.Popup
          className={cn(
            "tap-tooltip-popup rounded-[8px] border border-border-strong bg-surface px-2.5 py-1.5 text-xs font-medium text-text",
            className,
          )}
          {...props}
        >
          {children}
        </BaseTooltip.Popup>
      </BaseTooltip.Positioner>
    </BaseTooltip.Portal>
  );
}

export function SimpleTooltip({
  content,
  side = "top",
  children,
}: {
  content: ReactNode;
  side?: ComponentProps<typeof BaseTooltip.Positioner>["side"];
  children: ReactElement;
}) {
  return (
    <Tooltip>
      <TooltipTrigger render={children} />
      <TooltipContent side={side}>{content}</TooltipContent>
    </Tooltip>
  );
}
