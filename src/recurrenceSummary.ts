import type { BoardRecurrenceRule, TaskRoutine } from "./taskScheduleApi";

export type RecurrencePreset = "none" | "daily" | "weekdays" | "weekly" | "monthly" | "custom" | "completion";
export type RecurrenceUnit = "day" | "week" | "month" | "year";
export type MonthPattern = "date" | "weekdays" | "ordinal";

const WEEKDAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;

function dateParts(date: string): { weekday: string; monthDay: number } | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const parsed = new Date(`${date}T00:00:00Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) return null;
  return {
    weekday: WEEKDAY_NAMES[(parsed.getUTCDay() + 6) % 7],
    monthDay: parsed.getUTCDate(),
  };
}

function ordinal(day: number): string {
  const remainder100 = day % 100;
  const suffix = remainder100 >= 11 && remainder100 <= 13 ? "th"
    : day % 10 === 1 ? "st" : day % 10 === 2 ? "nd" : day % 10 === 3 ? "rd" : "th";
  return `${day}${suffix}`;
}

function weekdayList(mask: number): string {
  return WEEKDAY_NAMES.filter((_, index) => (mask & (1 << index)) !== 0).join(", ");
}

/** Presentation only: does not alter persisted recurrence rules or materialization. */
export function recurrencePresetLabels(startDate: string): { weekly: string; monthly: string } {
  const date = dateParts(startDate);
  return {
    weekly: date ? `Every ${date.weekday}` : "Every chosen weekday",
    monthly: date ? `Every month on ${ordinal(date.monthDay)}` : "Every month on chosen date",
  };
}

export function recurrenceSummary(input: {
  preset: RecurrencePreset;
  startDate: string;
  interval: number;
  unit: RecurrenceUnit;
  weekdayMask: number;
  monthPattern: MonthPattern;
  monthDay: number;
  monthWeekdayOrdinal?: number | null;
}): string {
  const { preset, startDate, interval, unit, weekdayMask, monthPattern, monthDay, monthWeekdayOrdinal } = input;
  if (preset === "none") return "No repeat";
  if (preset === "daily") return "Every day";
  if (preset === "weekdays") return "Every weekday";
  const date = dateParts(startDate);
  if (preset === "weekly") return date ? `Every ${date.weekday}` : "Choose a start date";
  if (preset === "monthly") return date ? `Every month on ${ordinal(date.monthDay)}` : "Choose a start date";
  if (!Number.isInteger(interval) || interval < 1 || interval > 365) return "Choose a valid interval";
  const suffix = interval === 1 ? unit : `${unit}s`;
  if (preset === "completion") return `${interval} ${suffix} after completion`;
  const every = `Every ${interval === 1 ? "" : `${interval} `}${suffix}`;
  if (unit === "week") {
    const selected = weekdayList(weekdayMask);
    return selected ? `${every} on ${selected}` : "Choose at least one weekday";
  }
  if (unit === "month") {
    if (monthPattern === "date") {
      return Number.isInteger(monthDay) && monthDay >= 1 && monthDay <= 31
        ? `${every} on ${ordinal(monthDay)}` : "Choose a valid day of month";
    }
    if (monthPattern === "ordinal") {
      const selected = weekdayList(weekdayMask);
      if (weekdayMask < 1 || weekdayMask > 64 || (weekdayMask & (weekdayMask - 1)) !== 0) {
        return "Choose exactly one weekday";
      }
      if (!Number.isInteger(monthWeekdayOrdinal) || monthWeekdayOrdinal == null
        || monthWeekdayOrdinal < 1 || monthWeekdayOrdinal > 5) {
        return "Choose a valid week of month";
      }
      return `${every} on the ${ordinal(monthWeekdayOrdinal)} ${selected}`;
    }
    const selected = weekdayList(weekdayMask);
    // Legacy monthly weekday-mask means every selected weekday in eligible
    // months; never relabel it as an ordinal recurrence.
    return selected ? `${every} on each ${selected}` : "Choose at least one weekday";
  }
  return every;
}

export type RecurrenceEnding = {
  ends: "never" | "date" | "count";
  endLocalDate: string;
  maxOccurrences: number;
};

export function recurrenceEnding({ ends, endLocalDate, maxOccurrences }: RecurrenceEnding, start: string) {
  if (ends === "date" && (!dateParts(endLocalDate) || endLocalDate < start)) return null;
  if (ends === "count" && (!Number.isInteger(maxOccurrences) || maxOccurrences < 1 || maxOccurrences > 0xffffffff)) return null;
  return {
    endLocalDate: ends === "date" ? endLocalDate : null,
    maxOccurrences: ends === "count" ? maxOccurrences : null,
  };
}

export function routineFrequency(rule: BoardRecurrenceRule) {
  return recurrenceSummary({
    preset: rule.fromCompletion ? "completion" : rule.unit === "week" && rule.intervalCount === 1 && rule.weekdayMask === 31 ? "weekdays" : "custom",
    startDate: rule.startsLocalDate,
    interval: rule.intervalCount,
    unit: rule.unit,
    weekdayMask: rule.weekdayMask,
    monthDay: rule.monthDay ?? 1,
    monthPattern: rule.monthWeekdayOrdinal != null ? "ordinal" : rule.monthDay != null ? "date" : "weekdays",
    monthWeekdayOrdinal: rule.monthWeekdayOrdinal,
  });
}

export function matchingRoutines(rows: TaskRoutine[], query: string) {
  const search = query.trim().toLocaleLowerCase();
  return rows.filter(row => [row.title, row.listTitle, routineFrequency(row.recurrence), row.nextLocalDate ?? ""]
    .some(field => field.toLocaleLowerCase().includes(search)));
}
