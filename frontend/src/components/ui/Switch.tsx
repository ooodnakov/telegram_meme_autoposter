import { Switch as BaseSwitch } from "@base-ui/react/switch";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

export type SwitchProps = ComponentProps<typeof BaseSwitch.Root>;

export function Switch({ className, ...props }: SwitchProps) {
  return (
    <BaseSwitch.Root
      className={cn(
        "relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border-0 bg-surface-2 p-0.5 ring-1 ring-inset ring-border-strong",
        "transition-[background-color,box-shadow] duration-150 motion-reduce:transition-none",
        "data-[checked]:bg-accent data-[checked]:ring-transparent",
        "disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
      {...props}
    >
      <BaseSwitch.Thumb
        className={cn(
          "pointer-events-none block h-5 w-5 rounded-full bg-white shadow-sm",
          "transition-transform duration-150 [transition-timing-function:var(--ease-out)] motion-reduce:transition-none",
          "translate-x-0 data-[checked]:translate-x-5",
        )}
      />
    </BaseSwitch.Root>
  );
}
