import { describe, expect, it } from "vitest";
import {
  formatDateTimeForApi,
  formatDisplayDate,
  fromDateTimeLocalValue,
  normalizeScheduledAtForApi,
  parseDateTimeValue,
  toDateTimeLocalValue,
} from "@/lib/datetime";

describe("datetime helpers", () => {
  it("converts datetime-local values into UTC ISO-8601 API format", () => {
    const expected = new Date(2026, 2, 8, 12, 34, 0, 0).toISOString();
    expect(fromDateTimeLocalValue("2026-03-08T12:34")).toBe(expected);
  });

  it("formats Date and offset ISO strings into UTC ISO-8601 API values", () => {
    expect(formatDateTimeForApi(new Date("2026-03-08T14:00:00.000Z"))).toBe(
      "2026-03-08T14:00:00.000Z",
    );
    expect(formatDateTimeForApi("2026-03-08T17:00:00+03:00")).toBe(
      "2026-03-08T14:00:00.000Z",
    );
    expect(formatDateTimeForApi("2026-03-08 14:00:00+00:00")).toBe(
      "2026-03-08T14:00:00.000Z",
    );
  });

  it("converts ISO and space-separated values into exact local datetime-local values", () => {
    const expectedDate = new Date("2026-03-08T12:34:00+00:00");
    const expectedLocal = [
      expectedDate.getFullYear(),
      String(expectedDate.getMonth() + 1).padStart(2, "0"),
      String(expectedDate.getDate()).padStart(2, "0"),
    ].join("-") +
      "T" +
      `${String(expectedDate.getHours()).padStart(2, "0")}:${String(
        expectedDate.getMinutes(),
      ).padStart(2, "0")}`;

    expect(toDateTimeLocalValue("2026-03-08T12:34:00+00:00")).toBe(expectedLocal);
    expect(toDateTimeLocalValue("2026-03-08 12:34:00+00:00")).toBe(expectedLocal);
  });

  it("parses and formats space-separated Safari-unsafe timestamps safely", () => {
    const parsed = parseDateTimeValue("2026-03-08 14:30:00Z");
    expect(parsed?.toISOString()).toBe("2026-03-08T14:30:00.000Z");

    const formattedIso = formatDisplayDate("2026-03-08T14:30:00Z");
    const formattedSpace = formatDisplayDate("2026-03-08 14:30:00Z");
    expect(formattedSpace).toBe(formattedIso);
    expect(formatDisplayDate(null)).toBe("—");
  });

  it("returns null for empty or invalid scheduled values", () => {
    expect(normalizeScheduledAtForApi("")).toBeNull();
    expect(normalizeScheduledAtForApi("not-a-date")).toBeNull();
    expect(normalizeScheduledAtForApi("2026-03-08T14:00:00+00:00")).toBe(
      "2026-03-08T14:00:00.000Z",
    );
  });
});
