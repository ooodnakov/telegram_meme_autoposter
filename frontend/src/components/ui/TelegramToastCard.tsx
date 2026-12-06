import { useRef, useState } from "react";
import {
  AlertCircle,
  CalendarClock,
  Check,
  CheckCheck,
  Info,
  Layers,
  RotateCcw,
  Send,
  Trash2,
  X,
  type LucideIcon,
} from "lucide-react";
import {
  TelegramAvatar,
  type TelegramPeerColor,
} from "@/components/ui/TelegramAvatar";
import { normalizeLanguage, translations } from "@/lib/i18n";

export type TelegramToastIntent =
  | "publish"
  | "batch"
  | "schedule"
  | "reject"
  | "restore"
  | "delete"
  | "success"
  | "info"
  | "error";

interface IntentStyle {
  color: TelegramPeerColor;
  icon: LucideIcon;
  isError?: boolean;
}

const INTENT_STYLES: Record<TelegramToastIntent, IntentStyle> = {
  publish: { color: "blue", icon: Send },
  info: { color: "blue", icon: Info },
  batch: { color: "green", icon: Layers },
  success: { color: "green", icon: Check },
  restore: { color: "green", icon: RotateCcw },
  schedule: { color: "violet", icon: CalendarClock },
  reject: { color: "red", icon: X },
  delete: { color: "red", icon: Trash2 },
  error: { color: "red", icon: AlertCircle, isError: true },
};

export interface TelegramToastAction {
  label: string;
  onClick: () => void | Promise<void>;
}

export interface TelegramToastCardProps {
  title: string;
  description?: string;
  source?: string;
  intent?: TelegramToastIntent;
  timestamp: string;
  dismissLabel?: string;
  onDismiss?: () => void;
  action?: TelegramToastAction;
}

function getDefaultDismissLabel(): string {
  const docLang =
    typeof document !== "undefined" ? document.documentElement.lang : "en";
  const lang = normalizeLanguage(docLang);
  return translations[lang].dismissNotification;
}

export function TelegramToastCard({
  title,
  description,
  source,
  intent = "success",
  timestamp,
  dismissLabel,
  onDismiss,
  action,
}: TelegramToastCardProps) {
  const actionClickedRef = useRef(false);
  const [actionPending, setActionPending] = useState(false);
  const style = INTENT_STYLES[intent] ?? INTENT_STYLES.success;
  const isError = Boolean(style.isError);
  const trimmedSource = source?.trim() || undefined;
  const trimmedDescription = description?.trim() || undefined;
  const resolvedDismissLabel = dismissLabel ?? getDefaultDismissLabel();

  const handleActionClick = () => {
    if (!action || actionClickedRef.current) {
      return;
    }
    actionClickedRef.current = true;
    setActionPending(true);
    onDismiss?.();
    void Promise.resolve(action.onClick()).catch(() => undefined);
  };

  return (
    <div
      role={isError ? "alert" : "status"}
      aria-live={isError ? "assertive" : "polite"}
      data-testid="tg-toast"
      data-intent={intent}
      className="group relative flex w-[min(calc(100vw-2rem),376px)] items-center gap-3 rounded-[14px] border border-border bg-surface px-3 py-2.5 text-text shadow-[var(--shadow-popover)]"
    >
      <TelegramAvatar
        color={style.color}
        icon={style.icon}
        className="h-10 w-10 shrink-0"
        iconClassName="h-[18px] w-[18px]"
      />

      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-2">
          <p className="min-w-0 truncate text-[13.5px] leading-[18px] font-semibold text-text">
            {title}
          </p>
          <div className="flex shrink-0 items-center gap-1">
            <time className="text-[11px] leading-4 text-text-secondary tabular-nums">
              {timestamp}
            </time>
            {isError ? (
              <AlertCircle
                aria-hidden="true"
                className="h-3.5 w-3.5 shrink-0 text-danger-ink"
              />
            ) : (
              <CheckCheck
                aria-hidden="true"
                className="h-3.5 w-3.5 shrink-0 text-tg-link"
              />
            )}
          </div>
        </div>

        {trimmedSource || trimmedDescription ? (
          <p className="mt-0.5 truncate text-[12.5px] leading-[17px] text-text-secondary">
            {trimmedSource ? (
              <span className="font-medium text-tg-link">{trimmedSource}</span>
            ) : null}
            {trimmedSource && trimmedDescription ? <span>: </span> : null}
            {trimmedDescription ? <span>{trimmedDescription}</span> : null}
          </p>
        ) : null}
      </div>

      {action ? (
        <button
          type="button"
          disabled={actionPending}
          onClick={handleActionClick}
          data-testid="tg-toast-action"
          className="tap-pressable shrink-0 cursor-pointer rounded-full px-2.5 py-1 text-[12.5px] leading-4 font-semibold text-tg-link transition-colors duration-150 hover:bg-accent-soft disabled:pointer-events-none disabled:opacity-50"
        >
          {action.label}
        </button>
      ) : null}

      {onDismiss ? (
        <button
          type="button"
          onClick={onDismiss}
          aria-label={resolvedDismissLabel}
          className="tap-pressable absolute -top-1.5 -right-1.5 inline-flex h-5 w-5 cursor-pointer items-center justify-center rounded-full border border-border bg-surface text-text-secondary opacity-0 shadow-sm transition-opacity duration-150 group-hover:opacity-100 hover:bg-hover hover:text-text focus-visible:opacity-100"
        >
          <X className="h-3 w-3" aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}
