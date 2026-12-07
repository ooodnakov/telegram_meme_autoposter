import { Dialog as BaseDialog } from "@base-ui/react/dialog";
import { X } from "lucide-react";
import type { ComponentProps, HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

export const Dialog = BaseDialog.Root;
export const DialogTrigger = BaseDialog.Trigger;
export const DialogClose = BaseDialog.Close;

export interface DialogContentProps extends ComponentProps<typeof BaseDialog.Popup> {
  hideCloseButton?: boolean;
  closeLabel?: string;
}

export function DialogContent({
  className,
  children,
  hideCloseButton = false,
  closeLabel = "Close",
  ...props
}: DialogContentProps) {
  return (
    <BaseDialog.Portal>
      <BaseDialog.Backdrop className="tap-dialog-backdrop fixed inset-0 z-50" />
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4 pointer-events-none">
        <BaseDialog.Popup
          className={cn(
            "tap-dialog-popup pointer-events-auto relative w-full max-w-lg rounded-[20px] border border-border bg-surface/94 p-6 text-text backdrop-blur-xl focus-visible:outline-none",
            className,
          )}
          {...props}
        >
          {children}
          {!hideCloseButton ? (
            <BaseDialog.Close
              aria-label={closeLabel}
              className="tap-pressable absolute top-4 right-4 inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-full text-text-secondary hover:bg-hover hover:text-text"
            >
              <X className="h-4 w-4" />
            </BaseDialog.Close>
          ) : null}
        </BaseDialog.Popup>
      </div>
    </BaseDialog.Portal>
  );
}

export function DialogHeader({
  className,
  ...props
}: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("flex flex-col gap-1 pr-8", className)} {...props} />;
}

export function DialogTitle({
  className,
  ...props
}: ComponentProps<typeof BaseDialog.Title>) {
  return (
    <BaseDialog.Title
      className={cn(
        "text-base font-semibold tracking-[-0.01em] text-text",
        className,
      )}
      {...props}
    />
  );
}

export function DialogDescription({
  className,
  ...props
}: ComponentProps<typeof BaseDialog.Description>) {
  return (
    <BaseDialog.Description
      className={cn("text-sm leading-5 text-text-secondary", className)}
      {...props}
    />
  );
}

export function DialogFooter({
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
