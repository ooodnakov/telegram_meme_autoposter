import { describe, expect, it } from "vitest";
import {
  buildEventSearchText,
  getEventIntent,
  getEventPrimarySource,
  humanizeEventAction,
  humanizeEventKey,
} from "@/lib/event-log";
import { formatItemCount } from "@/lib/i18n";
import type { EventEntry } from "@/lib/api";

const sampleEvent: EventEntry = {
  timestamp: "2026-03-08T12:00:00+00:00",
  action: "manual_schedule",
  origin: "batch",
  actor: "admin",
  items: [
    {
      path: "photos/post_1.jpg",
      name: "post_1.jpg",
      media_type: "photo",
      submitter: {
        is_admin: true,
        is_suggestion: false,
        source: "source_channel",
      },
    },
  ],
  extra: {
    scheduled_at: "2026-03-08 13:00",
    job_name: "cleanup",
  },
};

describe("event log helpers", () => {
  it("humanizes event action names", () => {
    expect(humanizeEventAction("manual_schedule")).toBe("Manual Schedule");
  });

  it("classifies destructive moderation actions correctly", () => {
    expect(getEventIntent("notok")).toBe("destructive");
    expect(getEventIntent("push")).toBe("success");
  });

  it("extracts the primary source from event items", () => {
    expect(getEventPrimarySource(sampleEvent)).toBe("source_channel");
  });

  it("indexes event metadata for filtering", () => {
    const searchText = buildEventSearchText(sampleEvent);
    expect(searchText).toContain("manual_schedule");
    expect(searchText).toContain("source_channel");
    expect(searchText).toContain("cleanup");
  });

  it("localizes common event actions and extra keys for Russian", () => {
    expect(humanizeEventAction("push_post", "ru")).toBe("Опубликован пост");
    expect(humanizeEventAction("schedule_post", "ru")).toBe("Запланирован пост");
    expect(humanizeEventAction("send_batch", "ru")).toBe("Отправлен батч");
    expect(humanizeEventAction("reject_post", "ru")).toBe("Отклонён пост");
    expect(humanizeEventAction("ok_post", "ru")).toBe("Одобрен в батч");
    expect(humanizeEventAction("restore_trash", "ru")).toBe("Восстановлено из корзины");
    expect(humanizeEventAction("delete_trash", "ru")).toBe("Удалено из корзины");
    expect(humanizeEventAction("unschedule_post", "ru")).toBe("Снято с очереди");
    expect(humanizeEventAction("reset_stats", "ru")).toBe("Сброс статистики");
    expect(humanizeEventAction("reset_events", "ru")).toBe("Очистка событий");
    expect(humanizeEventAction("reset_leaderboard", "ru")).toBe("Сброс лидерборда");
    expect(humanizeEventAction(null, "ru")).toBe("Неизвестно");

    expect(humanizeEventKey("target", "ru")).toBe("Цель");
    expect(humanizeEventKey("scheduled_at", "ru")).toBe("Запланировано на");
    expect(humanizeEventKey("count", "ru")).toBe("Количество");
    expect(humanizeEventKey("reason", "ru")).toBe("Причина");
    expect(humanizeEventKey("source", "ru")).toBe("Источник");
    expect(humanizeEventKey("scheduled_at", "en")).toBe("Scheduled At");
  });

  it("formats item counts with proper Russian and English plural rules", () => {
    expect(formatItemCount(0, "ru")).toBe("0 элементов");
    expect(formatItemCount(1, "ru")).toBe("1 элемент");
    expect(formatItemCount(2, "ru")).toBe("2 элемента");
    expect(formatItemCount(4, "ru")).toBe("4 элемента");
    expect(formatItemCount(5, "ru")).toBe("5 элементов");
    expect(formatItemCount(11, "ru")).toBe("11 элементов");
    expect(formatItemCount(12, "ru")).toBe("12 элементов");
    expect(formatItemCount(14, "ru")).toBe("14 элементов");
    expect(formatItemCount(20, "ru")).toBe("20 элементов");
    expect(formatItemCount(21, "ru")).toBe("21 элемент");
    expect(formatItemCount(22, "ru")).toBe("22 элемента");
    expect(formatItemCount(25, "ru")).toBe("25 элементов");
    expect(formatItemCount(101, "ru")).toBe("101 элемент");
    expect(formatItemCount(111, "ru")).toBe("111 элементов");

    expect(formatItemCount(0, "en")).toBe("0 items");
    expect(formatItemCount(1, "en")).toBe("1 item");
    expect(formatItemCount(2, "en")).toBe("2 items");
    expect(formatItemCount(21, "en")).toBe("21 items");
  });
});
