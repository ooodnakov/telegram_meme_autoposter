import { toast } from "sonner";
import {
  TelegramToastCard,
  type TelegramToastAction,
  type TelegramToastIntent,
} from "@/components/ui/TelegramToastCard";

export type { TelegramToastAction, TelegramToastIntent };

export interface TelegramToastOptions {
  description?: string;
  source?: string;
  intent?: TelegramToastIntent;
  duration?: number;
  action?: TelegramToastAction;
}

export function formatLiveToastTime(date: Date = new Date()): string {
  const hours = String(date.getHours()).padStart(2, "0");
  const minutes = String(date.getMinutes()).padStart(2, "0");
  return `${hours}:${minutes}`;
}

function emitTelegramToast(
  title: string,
  intent: TelegramToastIntent,
  options?: Omit<TelegramToastOptions, "intent">,
): string | number {
  const timestamp = formatLiveToastTime();
  return toast.custom(
    (id) => (
      <TelegramToastCard
        title={title}
        description={options?.description}
        source={options?.source}
        intent={intent}
        timestamp={timestamp}
        action={options?.action}
        onDismiss={() => toast.dismiss(id)}
      />
    ),
    options?.duration !== undefined ? { duration: options.duration } : undefined,
  );
}

export const tgToast = {
  action(title: string, options?: TelegramToastOptions): string | number {
    return emitTelegramToast(title, options?.intent ?? "success", {
      description: options?.description,
      source: options?.source,
      duration: options?.duration,
      action: options?.action,
    });
  },
  success(
    title: string,
    options?: Omit<TelegramToastOptions, "intent"> & {
      intent?: TelegramToastIntent;
    },
  ): string | number {
    return emitTelegramToast(title, options?.intent ?? "success", {
      description: options?.description,
      source: options?.source,
      duration: options?.duration,
      action: options?.action,
    });
  },
  info(
    title: string,
    options?: Omit<TelegramToastOptions, "intent">,
  ): string | number {
    return emitTelegramToast(title, "info", options);
  },
  error(
    title: string,
    options?: Omit<TelegramToastOptions, "intent">,
  ): string | number {
    return emitTelegramToast(title, "error", options);
  },
};
