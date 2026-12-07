import { Switch as BaseSwitch } from "@base-ui/react/switch";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

export type SwitchProps = ComponentProps<typeof BaseSwitch.Root>;

export function Switch({ className, ...props }: SwitchProps) {
  return (
    <BaseSwitch.Root
      className={cn(
        "relative inline-flex h-[14px] w-[34px] shrink-0 cursor-pointer items-center rounded-full border-0 bg-[var(--tg-switcher-off)] p-0",
        "after:absolute after:-inset-x-1 after:-inset-y-2 after:content-['']",
        "transition-colors duration-150 motion-reduce:transition-none",
        "data-[checked]:bg-accent",
        "focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent",
        "disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
      {...props}
    >
      <BaseSwitch.Thumb
        className={cn(
          "pointer-events-none block h-[18px] w-[18px] rounded-full border-2 border-[var(--tg-switcher-off)] bg-surface",
          "transition-[transform,border-color] duration-200 [transition-timing-function:var(--ease-out)] motion-reduce:transition-none",
          "translate-x-0 data-[checked]:translate-x-4 data-[checked]:border-accent",
        )}
      />
    </BaseSwitch.Root>
  );
}
