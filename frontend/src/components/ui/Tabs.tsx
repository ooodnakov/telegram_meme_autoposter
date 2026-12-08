import { Tabs as BaseTabs } from "@base-ui/react/tabs";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

export const Tabs = BaseTabs.Root;

export function TabsList({
  className,
  glass = false,
  variant = "pill",
  children,
  ...props
}: ComponentProps<typeof BaseTabs.List> & {
  glass?: boolean;
  variant?: "pill" | "underline";
}) {
  const isUnderline = variant === "underline";

  return (
    <BaseTabs.List
      data-variant={variant}
      className={cn(
        "group/tabs-list relative inline-flex items-center text-text-secondary",
        isUnderline
          ? "h-[44px] items-stretch gap-0.5 border-b border-border px-2"
          : cn(
              "gap-1 rounded-full p-1",
              glass ? "weba-glass-pill" : "bg-surface-2/90",
            ),
        className,
      )}
      {...props}
    >
      {children}
      <BaseTabs.Indicator
        className={cn(
          "pointer-events-none absolute left-0 z-0",
          isUnderline
            ? "bottom-0 h-[3px] rounded-t-[3px] bg-[#3390EC] dark:bg-[#8774E1]"
            : "top-1 bottom-1 rounded-full bg-surface shadow-[0_1px_4px_rgba(0,0,0,0.12),inset_0_1px_0_rgba(255,255,255,0.72)] dark:bg-white/[0.13] dark:shadow-[0_1px_4px_rgba(0,0,0,0.28),inset_0_1px_0_rgba(255,255,255,0.14)]",
          "transition-transform duration-200 [transition-timing-function:var(--ease-in-out)]",
          "w-[var(--active-tab-width)] translate-x-[var(--active-tab-left)]",
          "motion-reduce:transition-none",
        )}
      />
    </BaseTabs.List>
  );
}

export function TabsTrigger({
  className,
  ...props
}: ComponentProps<typeof BaseTabs.Tab>) {
  return (
    <BaseTabs.Tab
      className={cn(
        "relative z-10 inline-flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-full px-3.5 text-sm font-medium whitespace-nowrap select-none",
        "text-text-secondary transition-colors duration-150",
        "hover:text-text data-[active]:font-semibold data-[active]:text-[#3390EC] dark:data-[active]:text-[#8774E1]",
        "group-data-[variant=underline]/tabs-list:h-full group-data-[variant=underline]/tabs-list:rounded-none group-data-[variant=underline]/tabs-list:rounded-t-[10px] group-data-[variant=underline]/tabs-list:px-3 group-data-[variant=underline]/tabs-list:hover:bg-hover/75",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/45",
        "disabled:pointer-events-none disabled:opacity-45",
        className,
      )}
      {...props}
    />
  );
}

export function TabsContent({
  className,
  ...props
}: ComponentProps<typeof BaseTabs.Panel>) {
  return (
    <BaseTabs.Panel
      className={cn("mt-4 focus-visible:outline-none", className)}
      {...props}
    />
  );
}
