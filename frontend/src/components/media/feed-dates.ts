import type { MediaAsset, MediaGroup } from "@/lib/api";
import { parseDateTimeValue } from "@/lib/datetime";
import type { SupportedLanguage } from "@/lib/i18n";

export type FeedTimestampField =
  | "timestamp"
  | "created_at"
  | "scheduled_for"
  | "scheduled_at"
  | "trashed_at"
  | "last_modified";

const DEFAULT_TIMESTAMP_FIELDS: ReadonlyArray<FeedTimestampField> = [
  "timestamp",
  "created_at",
  "scheduled_for",
  "scheduled_at",
  "trashed_at",
  "last_modified",
];

type OptionalTimestampRecord = Partial<
  Record<FeedTimestampField, string | number | null | undefined>
>;

function readTimestampCandidate(
  record: unknown,
  fields: ReadonlyArray<FeedTimestampField>,
): { raw: string; date: Date } | null {
  if (!record || typeof record !== "object") {
    return null;
  }
  const candidate = record as OptionalTimestampRecord;
  for (const field of fields) {
    const value = candidate[field];
    if (typeof value === "string" && value.trim()) {
      const parsed = parseDateTimeValue(value);
      if (parsed) {
        return { raw: value, date: parsed };
      }
    } else if (typeof value === "number" && Number.isFinite(value)) {
      const ms = value > 1e12 ? value : value * 1000;
      const parsed = new Date(ms);
      if (!Number.isNaN(parsed.getTime())) {
        return { raw: parsed.toISOString(), date: parsed };
      }
    }
  }
  return null;
}

export function extractMediaGroupTimestamp(
  group: MediaGroup,
  preferredFields: ReadonlyArray<FeedTimestampField> = DEFAULT_TIMESTAMP_FIELDS,
): { raw: string; date: Date } | null {
  const fromGroup = readTimestampCandidate(group, preferredFields);
  if (fromGroup) {
    return fromGroup;
  }

  let newest: { raw: string; date: Date } | null = null;
  for (const item of group.items as ReadonlyArray<MediaAsset>) {
    const found = readTimestampCandidate(item, preferredFields);
    if (found && (!newest || found.date.getTime() > newest.date.getTime())) {
      newest = found;
    }
  }
  return newest;
}

export function extractMediaGroupDate(
  group: MediaGroup,
  preferredFields: ReadonlyArray<FeedTimestampField> = DEFAULT_TIMESTAMP_FIELDS,
): Date | null {
  return extractMediaGroupTimestamp(group, preferredFields)?.date ?? null;
}

export function toLocalDayKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function formatBubbleClockTime(date: Date): string {
  const hours = String(date.getHours()).padStart(2, "0");
  const minutes = String(date.getMinutes()).padStart(2, "0");
  return `${hours}:${minutes}`;
}

export function formatFeedDateDivider(
  date: Date,
  language: SupportedLanguage,
  labels: {
    today: string;
    yesterday: string;
    tomorrow?: string;
  },
  referenceNow: Date = new Date(),
): string {
  const todayStart = new Date(
    referenceNow.getFullYear(),
    referenceNow.getMonth(),
    referenceNow.getDate(),
  );
  const targetStart = new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate(),
  );
  const diffDays = Math.round(
    (targetStart.getTime() - todayStart.getTime()) / 86_400_000,
  );

  if (diffDays === 0) {
    return labels.today;
  }
  if (diffDays === -1) {
    return labels.yesterday;
  }
  if (diffDays === 1) {
    return labels.tomorrow ?? (language === "ru" ? "Завтра" : "Tomorrow");
  }

  const sameYear = date.getFullYear() === referenceNow.getFullYear();
  if (language === "ru") {
    return new Intl.DateTimeFormat("ru-RU", {
      day: "numeric",
      month: "long",
      ...(sameYear ? {} : { year: "numeric" }),
    }).format(date);
  }

  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
  }).format(date);
}

export interface FeedDayGroup<T> {
  key: string;
  dayKey: string;
  label: string | null;
  items: Array<{ item: T; index: number }>;
}

export function groupFeedItemsByDay<T>(
  items: ReadonlyArray<T>,
  getDate: (item: T) => Date | null,
  language: SupportedLanguage,
  labels: {
    today: string;
    yesterday: string;
    tomorrow?: string;
  },
  options?: {
    undatedLabel?: string | null;
    referenceNow?: Date;
  },
): FeedDayGroup<T>[] {
  const groups: FeedDayGroup<T>[] = [];
  const undatedLabel = options?.undatedLabel ?? null;
  const referenceNow = options?.referenceNow ?? new Date();

  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    const parsed = getDate(item);
    const dayKey = parsed ? toLocalDayKey(parsed) : "undated";
    const label = parsed
      ? formatFeedDateDivider(parsed, language, labels, referenceNow)
      : undatedLabel;

    const lastGroup = groups[groups.length - 1];
    if (lastGroup && lastGroup.dayKey === dayKey) {
      lastGroup.items.push({ item, index });
    } else {
      groups.push({
        key: `${dayKey}-${index}`,
        dayKey,
        label,
        items: [{ item, index }],
      });
    }
  }

  return groups;
}
