import type { EventEntry } from "@/lib/api";
import type { BadgeVariant } from "@/components/ui/Badge";
import type { SupportedLanguage } from "@/lib/i18n";

export type EventIntent = Extract<
  BadgeVariant,
  "success" | "warning" | "destructive" | "primary"
>;

const RU_EVENT_ACTION_LABELS: Record<string, string> = {
  push: "Опубликован пост",
  push_post: "Опубликован пост",
  schedule: "Запланирован пост",
  schedule_post: "Запланирован пост",
  manual_schedule: "Ручное расписание",
  unschedule: "Снято с очереди",
  unschedule_post: "Снято с очереди",
  send_batch: "Отправлен батч",
  batch_send: "Отправлен батч",
  reject: "Отклонён пост",
  reject_post: "Отклонён пост",
  notok: "Отклонён пост",
  ok: "Одобрен в батч",
  ok_post: "Одобрен в батч",
  restore: "Восстановлено из корзины",
  restore_trash: "Восстановлено из корзины",
  delete: "Удалено навсегда",
  delete_trash: "Удалено из корзины",
  remove: "Удалено",
  reset_stats: "Сброс статистики",
  stats_reset: "Сброс статистики",
  reset_events: "Очистка событий",
  events_reset: "Очистка событий",
  reset_leaderboard: "Сброс лидерборда",
  leaderboard_reset: "Сброс лидерборда",
  settings_update_channels: "Обновлены каналы",
  job_run: "Запуск задачи",
  job_pause: "Пауза задачи",
  job_resume: "Возобновление задачи",
  posts: "Посты",
  suggestions: "Предложка",
  batch: "Батч",
  queue: "Очередь",
  trash: "Корзина",
  stats: "Аналитика",
  leaderboard: "Лидерборд",
  jobs: "Задачи",
  events: "События",
  settings: "Настройки",
  swipe: "Свайп",
  web: "Веб",
  bot: "Бот",
};

const RU_EVENT_KEY_LABELS: Record<string, string> = {
  target: "Цель",
  scheduled_at: "Запланировано на",
  count: "Количество",
  reason: "Причина",
  source: "Источник",
  detail: "Детали",
  job_name: "Задача",
  selected_chats: "Каналы",
  channel: "Канал",
  origin: "Раздел",
  actor: "Актор",
};

function titleCase(value: string): string {
  return value
    .split(/[\s_]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export function humanizeEventAction(
  action?: string | null,
  language: SupportedLanguage = "en",
): string {
  if (!action) {
    return language === "ru" ? "Неизвестно" : "Unknown";
  }
  const normalized = action.trim().toLowerCase();
  if (language === "ru" && normalized in RU_EVENT_ACTION_LABELS) {
    return RU_EVENT_ACTION_LABELS[normalized];
  }
  return titleCase(action);
}

export function humanizeEventKey(
  key: string,
  language: SupportedLanguage = "en",
): string {
  const normalized = key.trim().toLowerCase();
  if (language === "ru" && normalized in RU_EVENT_KEY_LABELS) {
    return RU_EVENT_KEY_LABELS[normalized];
  }
  return titleCase(key);
}

export function getEventPrimarySource(event: EventEntry): string | null {
  return (
    event.items.find((item) => item.submitter?.source)?.submitter?.source ?? null
  );
}

export function getEventIntent(action?: string | null): EventIntent {
  const normalized = (action ?? "").toLowerCase();
  if (
    normalized.includes("notok") ||
    normalized.includes("fail") ||
    normalized.includes("reject") ||
    normalized.includes("remove") ||
    normalized.includes("delete") ||
    normalized.includes("reset")
  ) {
    return "destructive";
  }
  if (
    normalized.includes("schedule") ||
    normalized.includes("queue") ||
    normalized.includes("job")
  ) {
    return "warning";
  }
  if (
    normalized.includes("ok") ||
    normalized.includes("push") ||
    normalized.includes("approve") ||
    normalized.includes("publish") ||
    normalized.includes("send")
  ) {
    return "success";
  }
  return "primary";
}

export function buildEventSearchText(event: EventEntry): string {
  const itemText = event.items.flatMap((item) => [
    item.name,
    item.path,
    item.media_type,
    item.submitter?.source,
    item.submitter?.user_id ? String(item.submitter.user_id) : null,
  ]);
  const extraText = Object.entries(event.extra ?? {}).flatMap(([key, value]) => [
    key,
    typeof value === "string" || typeof value === "number" || typeof value === "boolean"
      ? String(value)
      : JSON.stringify(value),
  ]);

  return [
    event.action,
    event.origin,
    event.actor != null ? String(event.actor) : null,
    ...itemText,
    ...extraText,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}
