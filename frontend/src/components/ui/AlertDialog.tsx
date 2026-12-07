import { AlertDialog as BaseAlertDialog } from "@base-ui/react/alert-dialog";
import type { ComponentProps, HTMLAttributes } from "react";
import { buttonClasses, type ButtonVariant } from "@/components/ui/Button";
import { cn } from "@/lib/utils";

export const AlertDialog = BaseAlertDialog.Root;
export const AlertDialogTrigger = BaseAlertDialog.Trigger;

export function AlertDialogContent({
  className,
  children,
  ...props
}: ComponentProps<typeof BaseAlertDialog.Popup>) {
  return (
    <BaseAlertDialog.Portal>
      <BaseAlertDialog.Backdrop className="tap-dialog-backdrop fixed inset-0 z-50" />
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4 pointer-events-none">
        <BaseAlertDialog.Popup
          className={cn(
            "tap-dialog-popup pointer-events-auto w-full max-w-md rounded-[20px] border border-border bg-surface/94 p-6 text-text backdrop-blur-xl focus-visible:outline-none",
            className,
          )}
          {...props}
        >
          {children}
        </BaseAlertDialog.Popup>
      </div>
    </BaseAlertDialog.Portal>
  );
}

export function AlertDialogHeader({
  className,
  ...props
}: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("flex flex-col gap-1.5", className)} {...props} />;
}

export function AlertDialogTitle({
  className,
  ...props
}: ComponentProps<typeof BaseAlertDialog.Title>) {
  return (
    <BaseAlertDialog.Title
      className={cn(
        "text-base font-semibold tracking-[-0.01em] text-text",
        className,
      )}
      {...props}
    />
  );
}

export function AlertDialogDescription({
  className,
  ...props
}: ComponentProps<typeof BaseAlertDialog.Description>) {
  return (
    <BaseAlertDialog.Description
      className={cn("text-sm leading-5 text-text-secondary", className)}
      {...props}
    />
  );
}

export function AlertDialogFooter({
  className,
  ...props
}: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end",
        className,
      )}
      {...props}
    />
  );
}

export function AlertDialogCancel({
  className,
  ...props
}: Omit<ComponentProps<typeof BaseAlertDialog.Close>, "className"> & {
  className?: string;
}) {
  return (
    <BaseAlertDialog.Close
      className={buttonClasses({ variant: "secondary", size: "md", className })}
      {...props}
    />
  );
}

export function AlertDialogAction({
  className,
  variant = "danger",
  ...props
}: Omit<ComponentProps<typeof BaseAlertDialog.Close>, "className"> & {
  className?: string;
  variant?: ButtonVariant;
}) {
  return (
    <BaseAlertDialog.Close
      className={buttonClasses({ variant, size: "md", className })}
      {...props}
    />
  );
}
