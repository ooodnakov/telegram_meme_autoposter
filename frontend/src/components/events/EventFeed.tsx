import { useMemo } from "react";
import {
  Activity,
  CheckCircle2,
  Clock3,
  Files,
  RotateCcw,
  Send,
  Settings2,
  Trash2,
  User2,
  Workflow,
  XCircle,
  type LucideIcon,
} from "lucide-react";
import { EmptyState } from "@/components/ui/PageState";
import {
  TelegramAvatar,
  type TelegramPeerColor,
} from "@/components/ui/TelegramAvatar";
import {
  TelegramBubbleTail,
  TelegramDatePill,
} from "@/components/ui/TelegramInlineKeyboard";
import type { EventEntry } from "@/lib/api";
import { formatDisplayDate, parseDateTimeValue } from "@/lib/datetime";
import {
  getEventIntent,
  getEventPrimarySource,
  humanizeEventAction,
  humanizeEventKey,
  type EventIntent,
} from "@/lib/event-log";
import { formatItemCount, type SupportedLanguage } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { useSession } from "@/providers/SessionProvider";

export interface EventFeedProps {
  events: EventEntry[];
  emptyMessage: string;
  className?: string;
  variant?: "compact" | "full";
}

const ISO_DATETIME_RE =
  /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:[Zz]|[+-]\d{2}:?\d{2})?$/;

const INTENT_TITLE_CLASS: Record<EventIntent, string> = {
  success: "text-success-ink",
  warning: "text-warning-ink",
  destructive: "text-danger-ink",
  primary: "text-tg-link",
};

const INTENT_AVATAR_COLOR: Record<EventIntent, TelegramPeerColor> = {
  success: "green",
  warning: "amber",
  destructive: "red",
  primary: "blue",
};

function getEventIcon(
  action: string | null | undefined,
  origin: string | null | undefined,
  intent: EventIntent,
): LucideIcon {
  const normalizedAction = (action ?? "").toLowerCase();
  const normalizedOrigin = (origin ?? "").toLowerCase();

  if (normalizedAction.includes("restore")) {
    return RotateCcw;
  }
  if (
    normalizedAction.includes("delete") ||
    normalizedAction.includes("reset") ||
    normalizedAction.includes("remove")
  ) {
    return Trash2;
  }
  if (
    normalizedAction.includes("reject") ||
    normalizedAction.includes("notok") ||
    normalizedAction.includes("fail")
  ) {
    return XCircle;
  }
  if (
    normalizedAction.includes("push") ||
    normalizedAction.includes("publish") ||
    normalizedAction.includes("send")
  ) {
    return Send;
  }
  if (
    normalizedAction.includes("schedule") ||
    normalizedAction.includes("queue")
  ) {
    return Clock3;
  }
  if (normalizedAction.includes("job") || normalizedOrigin === "jobs") {
    return Workflow;
  }
  if (
    normalizedAction.includes("setting") ||
    normalizedOrigin === "settings"
  ) {
    return Settings2;
  }
  if (intent === "success") {
    return CheckCircle2;
  }
  if (intent === "warning") {
    return Clock3;
  }
  if (intent === "destructive") {
    return XCircle;
  }
  return Activity;
}

function formatActorLabel(
  actor: EventEntry["actor"],
  fallbackLabel: string,
): string {
  if (actor == null || actor === "") {
    return fallbackLabel;
  }
  return String(actor);
}

function formatExtraValue(value: unknown): string {
  if (value == null) {
    return "—";
  }

  if (typeof value === "string") {
    const trimmed = value.trim();
    if (ISO_DATETIME_RE.test(trimmed)) {
      return formatDisplayDate(trimmed);
    }
    return value;
  }

  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }

  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function formatItemSubmitter(
  item: EventEntry["items"][number],
): string | null {
  const submitter = item.submitter;
  if (!submitter) {
    return null;
  }
  if (submitter.is_admin && submitter.source) {
    return submitter.source.startsWith("@")
      ? submitter.source
      : `@${submitter.source}`;
  }
  if (submitter.source) {
    return submitter.source;
  }
  if (submitter.user_id) {
    return `#${submitter.user_id}`;
  }
  return null;
}

function formatBubbleTime(timestamp?: string | null): string {
  const parsed = parseDateTimeValue(timestamp);
  if (!parsed) {
    return formatDisplayDate(timestamp);
  }
  const hours = String(parsed.getHours()).padStart(2, "0");
  const minutes = String(parsed.getMinutes()).padStart(2, "0");
  return `${hours}:${minutes}`;
}

function getLocalDayKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function formatDatePillLabel(
  date: Date,
  language: SupportedLanguage,
  todayLabel: string,
  yesterdayLabel: string,
): string {
  const now = new Date();
  const targetKey = getLocalDayKey(date);
  if (targetKey === getLocalDayKey(now)) {
    return todayLabel;
  }

  const yesterday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() - 1,
  );
  if (targetKey === getLocalDayKey(yesterday)) {
    return yesterdayLabel;
  }

  const locale = language === "ru" ? "ru-RU" : "en-US";
  const sameYear = date.getFullYear() === now.getFullYear();
  return new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "long",
    ...(sameYear ? {} : { year: "numeric" }),
  }).format(date);
}

interface EventDateGroup {
  key: string;
  dayKey: string;
  label: string | null;
  items: Array<{ event: EventEntry; index: number }>;
}

function EventBubbleRow({
  event,
  compact,
}: {
  event: EventEntry;
  compact: boolean;
}) {
  const { language, t } = useSession();
  const intent = getEventIntent(event.action);
  const avatarIcon = getEventIcon(event.action, event.origin, intent);
  const actor = formatActorLabel(event.actor, t("system"));
  const primarySource = getEventPrimarySource(event);
  const extraEntries = Object.entries(event.extra ?? {});
  const fullTimestamp = formatDisplayDate(event.timestamp);
  const shortTime = formatBubbleTime(event.timestamp);

  const timeStamp = (
    <time
      dateTime={event.timestamp ?? undefined}
      title={fullTimestamp}
      className="ml-auto shrink-0 self-end pl-3 text-[11px] leading-4 text-text-secondary tabular-nums"
    >
      {shortTime}
    </time>
  );

  const hasExtras = !compact && extraEntries.length > 0;

  return (
    <article className="flex items-end gap-2">
      <TelegramAvatar
        icon={avatarIcon}
        color={INTENT_AVATAR_COLOR[intent]}
        size="xs"
        className="h-8 w-8 self-end"
        iconClassName="h-4 w-4"
      />

      <div className="relative min-w-0 flex-1 max-w-[520px]">
        <TelegramBubbleTail />
        <div
          className={cn(
            "tg-bubble tg-bubble-with-tail !border-0 relative z-[2] w-fit max-w-full !rounded-[16px] !rounded-bl-none shadow-[var(--tg-bubble-shadow)]",
            compact ? "px-3 py-1.5" : "px-3.5 py-2.5",
          )}
        >
          {/* Header: bold humanized action title, origin pill, actor, primary source */}
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span
              className={cn(
                "text-[13.5px] leading-5 font-semibold",
                INTENT_TITLE_CLASS[intent],
              )}
            >
              {humanizeEventAction(event.action, language)}
            </span>

            {event.origin ? (
              <span className="inline-flex items-center rounded-full bg-black/[0.05] px-2 py-0.5 text-[11.5px] leading-4 font-medium text-text-secondary dark:bg-white/[0.08]">
                {language === "ru"
                  ? humanizeEventAction(event.origin, language)
                  : event.origin}
              </span>
            ) : null}

            <span className="inline-flex items-center gap-1 text-[12.5px] text-text-secondary">
              <User2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="max-w-[180px] truncate font-medium text-text">
                {actor}
              </span>
            </span>

            {primarySource ? (
              <span className="inline-flex items-center gap-1 text-[12.5px] text-tg-link">
                <Files className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="max-w-[180px] truncate font-medium">
                  {primarySource}
                </span>
              </span>
            ) : null}

            {compact && event.items.length > 0 ? (
              <span className="text-[12px] text-text-secondary tabular-nums">
                {formatItemCount(event.items.length, language)}
              </span>
            ) : null}

            {compact ? timeStamp : null}
          </div>

          {/* Affected media items */}
          {!compact ? (
            event.items.length > 0 ? (
              <div className="mt-1.5 flex flex-wrap items-end gap-1.5">
                {event.items.map((item) => {
                  const submitter = formatItemSubmitter(item);
                  return (
                    <div
                      key={item.path}
                      className="inline-flex max-w-full items-center gap-1.5 rounded-[10px] bg-black/[0.045] px-2 py-0.5 text-[12px] dark:bg-white/[0.07]"
                    >
                      <code className="max-w-[220px] truncate font-mono text-text">
                        {item.name}
                      </code>
                      {item.media_type ? (
                        <span className="text-text-secondary">
                          {item.media_type}
                        </span>
                      ) : null}
                      {submitter && submitter !== primarySource ? (
                        <span className="font-medium text-tg-link">
                          {submitter}
                        </span>
                      ) : null}
                    </div>
                  );
                })}
                {!hasExtras ? timeStamp : null}
              </div>
            ) : (
              <div className="mt-1 flex items-end gap-2">
                <p className="text-[12px] leading-4 text-text-secondary">
                  {t("noItemsRecorded")}
                </p>
                {!hasExtras ? timeStamp : null}
              </div>
            )
          ) : null}

          {/* Safe regex-gated extra metadata chips + inline Telegram timestamp */}
          {hasExtras ? (
            <div className="mt-1.5 flex flex-wrap items-end gap-1.5">
              {extraEntries.map(([key, value]) => (
                <div
                  key={key}
                  className="inline-flex max-w-full items-baseline gap-1.5 rounded-[10px] bg-black/[0.04] px-2 py-0.5 text-[12px] dark:bg-white/[0.06]"
                >
                  <span className="text-text-secondary">
                    {humanizeEventKey(key, language)}
                  </span>
                  <span className="truncate font-medium text-text tabular-nums">
                    {formatExtraValue(value)}
                  </span>
                </div>
              ))}
              {timeStamp}
            </div>
          ) : null}
        </div>
      </div>
    </article>
  );
}

export function EventFeed({
  events,
  emptyMessage,
  className,
  variant = "full",
}: EventFeedProps) {
  const { language, t } = useSession();
  const isCompact = variant === "compact";

  const dateGroups = useMemo<EventDateGroup[]>(() => {
    if (isCompact) {
      return [
        {
          key: "compact",
          dayKey: "compact",
          label: null,
          items: events.map((event, index) => ({ event, index })),
        },
      ];
    }

    const groups: EventDateGroup[] = [];
    for (let index = 0; index < events.length; index += 1) {
      const event = events[index];
      const parsed = parseDateTimeValue(event.timestamp);
      const dayKey = parsed ? getLocalDayKey(parsed) : "undated";
      const label = parsed
        ? formatDatePillLabel(parsed, language, t("today"), t("yesterday"))
        : null;

      const lastGroup = groups[groups.length - 1];
      if (lastGroup && lastGroup.dayKey === dayKey) {
        lastGroup.items.push({ event, index });
      } else {
        groups.push({
          key: `${dayKey}-${index}`,
          dayKey,
          label,
          items: [{ event, index }],
        });
      }
    }

    return groups;
  }, [events, isCompact, language, t]);

  if (events.length === 0) {
    return (
      <EmptyState
        title={emptyMessage}
        icon={<Activity className="h-5 w-5" />}
        className={cn(
          "weba-glass-island rounded-[24px] border-transparent bg-surface/72",
          className,
        )}
      />
    );
  }

  return (
    <div className={cn("space-y-3.5", className)}>
      {dateGroups.map((group) => (
        <div key={group.key} className="space-y-2">
          {group.label ? (
            <TelegramDatePill>{group.label}</TelegramDatePill>
          ) : null}

          <div className="space-y-2">
            {group.items.map(({ event, index }) => (
              <EventBubbleRow
                key={`${event.timestamp ?? "event"}-${event.action ?? "action"}-${index}`}
                event={event}
                compact={isCompact}
              />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

export default EventFeed;
