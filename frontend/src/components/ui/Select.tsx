import { Select as BaseSelect } from "@base-ui/react/select";
import { Check, ChevronDown } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/utils";

export const SelectRoot = BaseSelect.Root;
export const SelectValue = BaseSelect.Value;

export function SelectTrigger({
  className,
  children,
  ...props
}: ComponentProps<typeof BaseSelect.Trigger>) {
  return (
    <BaseSelect.Trigger
      className={cn(
        "tap-pressable flex h-9 w-full cursor-pointer items-center justify-between gap-2 rounded-[12px] border border-border-strong bg-surface-2 px-3.5 text-sm text-text",
        "transition-[border-color,background-color,box-shadow] duration-150",
        "hover:bg-hover focus-visible:border-accent focus-visible:bg-surface focus-visible:ring-2 focus-visible:ring-accent/25 focus-visible:outline-none",
        "disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
      {...props}
    >
      <span className="truncate">{children}</span>
      <BaseSelect.Icon className="shrink-0 text-text-secondary">
        <ChevronDown className="h-4 w-4" />
      </BaseSelect.Icon>
    </BaseSelect.Trigger>
  );
}

export function SelectContent({
  className,
  children,
  sideOffset = 6,
  ...props
}: ComponentProps<typeof BaseSelect.Popup> & { sideOffset?: number }) {
  return (
    <BaseSelect.Portal>
      <BaseSelect.Positioner
        sideOffset={sideOffset}
        alignItemWithTrigger={false}
        className="z-50"
      >
        <BaseSelect.Popup
          className={cn(
            "tap-popover-popup min-w-[var(--anchor-width)] max-h-72 overflow-y-auto rounded-[14px] border border-border bg-surface/90 p-1.5 text-text backdrop-blur-xl focus-visible:outline-none",
            className,
          )}
          {...props}
        >
          <BaseSelect.List className="flex flex-col gap-0.5">
            {children}
          </BaseSelect.List>
        </BaseSelect.Popup>
      </BaseSelect.Positioner>
    </BaseSelect.Portal>
  );
}

export function SelectItem({
  className,
  children,
  ...props
}: ComponentProps<typeof BaseSelect.Item>) {
  return (
    <BaseSelect.Item
      className={cn(
        "relative flex cursor-pointer select-none items-center justify-between gap-2 rounded-[10px] px-3 py-2 text-sm text-text outline-none",
        "data-[highlighted]:bg-hover data-[selected]:font-medium data-[selected]:text-tg-link",
        "data-[disabled]:pointer-events-none data-[disabled]:opacity-45",
        className,
      )}
      {...props}
    >
      <BaseSelect.ItemText className="truncate">{children}</BaseSelect.ItemText>
      <BaseSelect.ItemIndicator className="shrink-0 text-accent">
        <Check className="h-4 w-4" />
      </BaseSelect.ItemIndicator>
    </BaseSelect.Item>
  );
}

export interface SelectOption<T extends string = string> {
  value: T;
  label: ReactNode;
  disabled?: boolean;
}

export interface SelectProps<T extends string = string> {
  value: T;
  onValueChange: (value: T) => void;
  options: ReadonlyArray<SelectOption<T>>;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  "aria-label"?: string;
  id?: string;
}

export function Select<T extends string = string>({
  value,
  onValueChange,
  options,
  placeholder,
  disabled,
  className,
  "aria-label": ariaLabel,
  id,
}: SelectProps<T>) {
  const items = options.map((option) => ({
    value: option.value,
    label: option.label,
  }));

  return (
    <BaseSelect.Root
      value={value}
      items={items}
      disabled={disabled}
      onValueChange={(nextValue) => {
        if (nextValue != null) {
          onValueChange(nextValue as T);
        }
      }}
    >
      <SelectTrigger id={id} aria-label={ariaLabel} className={className}>
        <BaseSelect.Value placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem
            key={option.value}
            value={option.value}
            disabled={option.disabled}
          >
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </BaseSelect.Root>
  );
}
