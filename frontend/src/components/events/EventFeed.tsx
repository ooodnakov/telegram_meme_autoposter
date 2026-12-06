import { Activity, Clock3, Files, User2 } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/PageState";
import type { EventEntry } from "@/lib/api";
import { formatDisplayDate } from "@/lib/datetime";
import {
  getEventIntent,
  getEventPrimarySource,
  humanizeEventAction,
  humanizeEventKey,
  type EventIntent,
} from "@/lib/event-log";
import { formatItemCount } from "@/lib/i18n";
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

const INTENT_DOT_CLASS: Record<EventIntent, string> = {
  success: "bg-success",
  warning: "bg-warning",
  destructive: "bg-danger",
  primary: "bg-accent",
};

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

function EventTimelineRow({
  event,
  compact,
}: {
  event: EventEntry;
  compact: boolean;
}) {
  const { language, t } = useSession();
  const intent = getEventIntent(event.action);
  const actor = formatActorLabel(event.actor, t("system"));
  const primarySource = getEventPrimarySource(event);
  const extraEntries = Object.entries(event.extra ?? {});

  return (
    <article className="tap-hover-surface flex flex-col gap-2.5 px-4 py-3.5 transition-colors duration-150 sm:px-5">
      {/* Top timeline row: status dot, action badge, origin, actor, source, timestamp */}
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
        <span
          aria-hidden="true"
          className={cn("h-2 w-2 shrink-0 rounded-full", INTENT_DOT_CLASS[intent])}
        />

        <Badge variant={intent}>
          {humanizeEventAction(event.action, language)}
        </Badge>

        {event.origin ? (
          <Badge variant="muted">
            {language === "ru"
              ? humanizeEventAction(event.origin, language)
              : event.origin}
          </Badge>
        ) : null}

        <span className="inline-flex items-center gap-1.5 text-xs text-text-secondary">
          <User2 className="h-3.5 w-3.5 shrink-0 text-text-muted" />
          <span className="max-w-[200px] truncate text-text">{actor}</span>
        </span>

        {primarySource ? (
          <span className="inline-flex items-center gap-1.5 text-xs text-text-secondary">
            <Files className="h-3.5 w-3.5 shrink-0 text-text-muted" />
            <span className="max-w-[200px] truncate">{primarySource}</span>
          </span>
        ) : null}

        {compact && event.items.length > 0 ? (
          <span className="text-xs text-text-secondary tabular-nums">
            {formatItemCount(event.items.length, language)}
          </span>
        ) : null}

        <time
          dateTime={event.timestamp ?? undefined}
          className="ml-auto inline-flex items-center gap-1.5 font-mono text-xs text-text-secondary tabular-nums"
        >
          <Clock3 className="h-3.5 w-3.5 shrink-0 text-text-muted" />
          <span>{formatDisplayDate(event.timestamp)}</span>
        </time>
      </div>

      {/* Affected media items */}
      {!compact ? (
        event.items.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5 pl-4">
            {event.items.map((item) => {
              const submitter = formatItemSubmitter(item);
              return (
                <div
                  key={item.path}
                  className="inline-flex max-w-full items-center gap-1.5 rounded-[8px] bg-surface-2 px-2.5 py-1 text-xs"
                >
                  <code className="max-w-[240px] truncate font-mono text-text">
                    {item.name}
                  </code>
                  {item.media_type ? (
                    <span className="text-text-secondary">{item.media_type}</span>
                  ) : null}
                  {submitter && submitter !== primarySource ? (
                    <span className="text-text-secondary">{submitter}</span>
                  ) : null}
                </div>
              );
            })}
          </div>
        ) : (
          <p className="pl-4 text-xs text-text-muted">{t("noItemsRecorded")}</p>
        )
      ) : null}

      {/* Extra metadata chips */}
      {!compact && extraEntries.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5 pl-4">
          {extraEntries.map(([key, value]) => (
            <div
              key={key}
              className="inline-flex max-w-full items-baseline gap-1.5 rounded-[8px] border border-border bg-bg px-2.5 py-1 text-xs"
            >
              <span className="text-text-secondary">
                {humanizeEventKey(key, language)}
              </span>
              <span className="truncate font-medium text-text tabular-nums">
                {formatExtraValue(value)}
              </span>
            </div>
          ))}
        </div>
      ) : null}
    </article>
  );
}

export function EventFeed({
  events,
  emptyMessage,
  className,
  variant = "full",
}: EventFeedProps) {
  if (events.length === 0) {
    return (
      <EmptyState
        title={emptyMessage}
        icon={<Activity className="h-5 w-5" />}
        className={className}
      />
    );
  }

  const isCompact = variant === "compact";

  return (
    <Card className={cn("overflow-hidden divide-y divide-border", className)}>
      {events.map((event, index) => (
        <EventTimelineRow
          key={`${event.timestamp ?? "event"}-${event.action ?? "action"}-${index}`}
          event={event}
          compact={isCompact}
        />
      ))}
    </Card>
  );
}

export default EventFeed;
