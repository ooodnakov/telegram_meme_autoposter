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
      className="group relative flex w-[min(calc(100vw-2rem),368px)] items-center gap-3 rounded-[18px] border border-white/10 bg-[#202020]/90 px-3.5 py-3 text-white shadow-[0_8px_28px_rgba(0,0,0,0.34)] backdrop-blur-md [--tg-link:#64b5f6] dark:bg-black/86 dark:[--tg-link:#9d8df1]"
    >
      <TelegramAvatar
        color={style.color}
        icon={style.icon}
        className="h-10 w-10 shrink-0"
        iconClassName="h-[18px] w-[18px]"
      />

      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-2">
          <p className="min-w-0 line-clamp-2 text-[14px] leading-[18.5px] font-semibold text-white">
            {title}
          </p>
          <div className="mt-0.5 flex shrink-0 items-center gap-1">
            <time className="text-[11px] leading-4 text-white/70 tabular-nums">
              {timestamp}
            </time>
            {isError ? (
              <AlertCircle
                aria-hidden="true"
                className="h-3.5 w-3.5 shrink-0 text-[#ff7b72]"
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
          <p className="mt-0.5 line-clamp-2 text-[13px] leading-[17.5px] text-white/75">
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
          className="tap-pressable inline-flex h-8 shrink-0 cursor-pointer items-center justify-center rounded-full px-3 text-[13px] leading-4 font-semibold text-tg-link transition-colors duration-150 hover:bg-white/10 active:bg-white/15 disabled:pointer-events-none disabled:opacity-50"
        >
          {action.label}
        </button>
      ) : null}

      {onDismiss ? (
        <button
          type="button"
          onClick={onDismiss}
          aria-label={resolvedDismissLabel}
          className="tap-pressable absolute -top-1.5 -right-1.5 inline-flex h-5 w-5 cursor-pointer items-center justify-center rounded-full border border-white/15 bg-[#202020]/95 text-white/75 opacity-0 shadow-sm transition-opacity duration-150 group-hover:opacity-100 hover:bg-[#333333] hover:text-white focus-visible:opacity-100 dark:bg-black/90"
        >
          <X className="h-3 w-3" aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}
