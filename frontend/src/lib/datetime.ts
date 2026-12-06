function normalizeDateTimeString(value: string): string {
  return value.trim().replace(/^(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})/, "$1T$2");
}

export function parseDateTimeValue(value?: string | null): Date | null {
  if (!value) {
    return null;
  }

  const normalized = normalizeDateTimeString(value);
  if (!normalized) {
    return null;
  }

  const parsed = new Date(normalized);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }
  return parsed;
}

export function formatDisplayDate(value?: string | null): string {
  if (!value) {
    return "—";
  }

  const parsed = parseDateTimeValue(value);
  if (!parsed) {
    return value;
  }

  return new Intl.DateTimeFormat(undefined, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(parsed);
}

export function toDateTimeLocalValue(value?: string | null): string {
  if (!value) {
    return "";
  }

  const parsed = parseDateTimeValue(value);
  if (!parsed) {
    return normalizeDateTimeString(value).slice(0, 16);
  }

  const year = parsed.getFullYear();
  const month = String(parsed.getMonth() + 1).padStart(2, "0");
  const day = String(parsed.getDate()).padStart(2, "0");
  const hour = String(parsed.getHours()).padStart(2, "0");
  const minute = String(parsed.getMinutes()).padStart(2, "0");
  return `${year}-${month}-${day}T${hour}:${minute}`;
}

export function formatDateTimeForApi(value: Date | string): string {
  const parsed = value instanceof Date ? value : parseDateTimeValue(value);
  if (!parsed || Number.isNaN(parsed.getTime())) {
    throw new RangeError("Invalid datetime value");
  }
  return parsed.toISOString();
}

export function normalizeScheduledAtForApi(value?: string | null): string | null {
  const parsed = parseDateTimeValue(value);
  if (!parsed) {
    return null;
  }
  return parsed.toISOString();
}

export function fromDateTimeLocalValue(value: string): string {
  return normalizeScheduledAtForApi(value) ?? value;
}

export function getLocalTimeZoneLabel(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}
