import { useMemo, useState } from "react";
import { Calendar as CalendarIcon, ChevronLeft, ChevronRight, Clock3 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/Popover";
import {
  formatDateTimeForApi,
  formatDisplayDate,
  getLocalTimeZoneLabel,
  parseDateTimeValue,
} from "@/lib/datetime";
import { useSession } from "@/providers/SessionProvider";
import { cn } from "@/lib/utils";

export interface DateTimePickerProps {
  value?: string | null;
  onChange: (isoValue: string) => void;
  disabled?: boolean;
  className?: string;
}

function withTime(base: Date, time: string): Date {
  const [rawHours, rawMinutes] = time.split(":");
  const next = new Date(base);
  next.setHours(Number(rawHours || 0), Number(rawMinutes || 0), 0, 0);
  return next;
}

function isSameCalendarDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

function buildCalendarGrid(year: number, month: number): Array<Date | null> {
  const firstDay = new Date(year, month, 1);
  // Monday-first week offset (0 = Mon .. 6 = Sun)
  const startOffset = (firstDay.getDay() + 6) % 7;
  const daysInMonth = new Date(year, month + 1, 0).getDate();

  const cells: Array<Date | null> = [];
  for (let i = 0; i < startOffset; i += 1) {
    cells.push(null);
  }
  for (let day = 1; day <= daysInMonth; day += 1) {
    cells.push(new Date(year, month, day));
  }
  while (cells.length % 7 !== 0) {
    cells.push(null);
  }
  return cells;
}

function getWeekdayLabels(locale: string): string[] {
  const formatter = new Intl.DateTimeFormat(locale, { weekday: "short" });
  // 2024-01-01 was a Monday
  return Array.from({ length: 7 }, (_, idx) =>
    formatter.format(new Date(2024, 0, 1 + idx)),
  );
}

export function DateTimePicker({
  value,
  onChange,
  disabled,
  className,
}: DateTimePickerProps) {
  const { language, t } = useSession();
  const locale = language === "ru" ? "ru-RU" : "en-US";
  const selected = useMemo(() => parseDateTimeValue(value), [value]);
  const localTimeZone = useMemo(() => getLocalTimeZoneLabel(), []);
  const weekdays = useMemo(() => getWeekdayLabels(locale), [locale]);

  const initialDate = selected ?? new Date();
  const [viewYear, setViewYear] = useState(initialDate.getFullYear());
  const [viewMonth, setViewMonth] = useState(initialDate.getMonth());
  const [open, setOpen] = useState(false);

  const timeValue = selected
    ? `${String(selected.getHours()).padStart(2, "0")}:${String(
        selected.getMinutes(),
      ).padStart(2, "0")}`
    : "12:00";

  const monthLabel = useMemo(
    () =>
      new Intl.DateTimeFormat(locale, {
        month: "long",
        year: "numeric",
      }).format(new Date(viewYear, viewMonth, 1)),
    [locale, viewYear, viewMonth],
  );

  const calendarCells = useMemo(
    () => buildCalendarGrid(viewYear, viewMonth),
    [viewYear, viewMonth],
  );

  const today = new Date();

  const commitDate = (nextDate: Date) => {
    setViewYear(nextDate.getFullYear());
    setViewMonth(nextDate.getMonth());
    onChange(formatDateTimeForApi(nextDate));
  };

  const shiftMonth = (delta: number) => {
    const shifted = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(shifted.getFullYear());
    setViewMonth(shifted.getMonth());
  };

  const applyTomorrowTen = () => {
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    tomorrow.setHours(10, 0, 0, 0);
    commitDate(tomorrow);
  };

  return (
    <Popover
      open={open}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen);
        if (nextOpen && selected) {
          setViewYear(selected.getFullYear());
          setViewMonth(selected.getMonth());
        }
      }}
    >
      <PopoverTrigger
        disabled={disabled}
        className={cn(
          "tap-pressable flex h-9 w-full cursor-pointer items-center justify-between gap-2 rounded-[10px] border border-border-strong bg-surface-2 px-3 text-left text-sm",
          selected ? "text-text" : "text-text-secondary",
          "hover:bg-hover focus-visible:border-accent focus-visible:bg-surface focus-visible:outline-none",
          "disabled:cursor-not-allowed disabled:opacity-50",
          className,
        )}
      >
        <span className="flex min-w-0 items-center gap-2 truncate tabular-nums">
          <CalendarIcon className="h-4 w-4 shrink-0 text-accent" />
          <span className="truncate">
            {selected ? formatDisplayDate(value) : t("pickDateTime")}
          </span>
        </span>
      </PopoverTrigger>

      <PopoverContent align="start" className="w-[312px] p-3.5">
        <div className="space-y-3">
          {/* Month navigation */}
          <div className="flex items-center justify-between gap-2">
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8"
              aria-label={t("previous")}
              onClick={() => shiftMonth(-1)}
            >
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <span className="text-sm font-medium capitalize text-text">
              {monthLabel}
            </span>
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8"
              aria-label={t("next")}
              onClick={() => shiftMonth(1)}
            >
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>

          {/* Weekday header */}
          <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-medium text-text-secondary">
            {weekdays.map((day) => (
              <div key={day} className="py-1">
                {day}
              </div>
            ))}
          </div>

          {/* Days grid */}
          <div className="grid grid-cols-7 gap-1">
            {calendarCells.map((cell, index) => {
              if (!cell) {
                return <div key={`empty-${index}`} className="h-8" />;
              }
              const isSelected = selected ? isSameCalendarDay(cell, selected) : false;
              const isToday = isSameCalendarDay(cell, today);
              return (
                <button
                  key={cell.toISOString()}
                  type="button"
                  onClick={() => commitDate(withTime(cell, timeValue))}
                  className={cn(
                    "tap-pressable flex h-8 w-full cursor-pointer items-center justify-center rounded-[8px] text-xs font-medium tabular-nums",
                    isSelected
                      ? "bg-accent text-accent-fg"
                      : isToday
                        ? "bg-accent-soft text-accent hover:bg-hover"
                        : "text-text hover:bg-hover",
                  )}
                >
                  {cell.getDate()}
                </button>
              );
            })}
          </div>

          {/* Time input + timezone */}
          <div className="space-y-2 rounded-[10px] border border-border bg-surface-2 p-2.5">
            <div className="flex items-center justify-between gap-2 text-xs text-text-secondary">
              <span className="flex items-center gap-1.5 font-medium">
                <Clock3 className="h-3.5 w-3.5" />
                {t("time")}
              </span>
              <span className="truncate text-[11px]">
                {t("localTimeLabel", { tz: localTimeZone })}
              </span>
            </div>
            <Input
              type="time"
              value={timeValue}
              className="h-8 bg-surface tabular-nums"
              onChange={(event) => {
                if (!event.target.value) {
                  return;
                }
                const base = selected ?? new Date();
                commitDate(withTime(base, event.target.value));
              }}
            />
          </div>

          {/* Quick presets */}
          <div className="grid grid-cols-2 gap-1.5">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => commitDate(new Date())}
            >
              {t("now")}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => commitDate(new Date(Date.now() + 60 * 60 * 1000))}
            >
              {t("plusOneHour")}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => commitDate(new Date(Date.now() + 3 * 60 * 60 * 1000))}
            >
              {t("plusThreeHours")}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={applyTomorrowTen}
            >
              {t("tomorrowTen")}
            </Button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
