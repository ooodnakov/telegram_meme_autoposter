import { Tabs as BaseTabs } from "@base-ui/react/tabs";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

export const Tabs = BaseTabs.Root;

export function TabsList({
  className,
  children,
  ...props
}: ComponentProps<typeof BaseTabs.List>) {
  return (
    <BaseTabs.List
      className={cn(
        "relative inline-flex items-center gap-1 rounded-[12px] bg-surface-2 p-1 text-text-secondary",
        className,
      )}
      {...props}
    >
      {children}
      <BaseTabs.Indicator
        className={cn(
          "pointer-events-none absolute top-1 bottom-1 left-0 z-0 rounded-[9px] bg-surface border border-border",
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
        "relative z-10 inline-flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-[9px] px-3 text-sm font-medium whitespace-nowrap select-none",
        "text-text-secondary transition-colors duration-150",
        "hover:text-text data-[active]:text-text",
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
