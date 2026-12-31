export type CalendarMode = "Day" | "Week" | "Month";
export type Interval = { startMs: number; endMs: number };
export type DayRange = Interval & { day: string };
export const minuteMs = 60_000;
const dayMs = 1440 * minuteMs;
export const minuteHeight = 1.65;

export function shiftDay(day: string, count: number) {
  return new Date(Date.parse(day + "T00:00:00Z") + count * dayMs).toISOString().slice(0, 10);
}

export function viewDays(cursor: string, mode: CalendarMode, weekStartsOn: number, hideWeekends: boolean) {
  if (mode === "Day") return [cursor];
  const first = mode === "Week" ? cursor : cursor.slice(0, 7) + "-01";
  const weekday = new Date(first + "T00:00:00Z").getUTCDay();
  const start = shiftDay(first, -((weekday + 7 - weekStartsOn) % 7));
  return Array.from({ length: mode === "Week" ? 7 : 42 }, (_, day) => shiftDay(start, day))
    .filter(day => !hideWeekends || ![0, 6].includes(new Date(day + "T00:00:00Z").getUTCDay()));
}

export function durationLabel(minutes: number) {
  const whole = Math.round(minutes);
  return [whole >= 60 ? Math.floor(whole / 60) + "h" : "", whole % 60 || !whole ? whole % 60 + "m" : ""]
    .filter(Boolean).join(" ");
}

export function initialDuration(seconds?: number | null) {
  return seconds && seconds > 0 ? Math.min(1440, Math.ceil(seconds / 60)) : 30;
}

export function minuteOfDay(time: string) {
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
}

// Preserve up to one hour of context when there is room. In a short
// scrollport the sticky day header must not leave the working-start slot
// below the fold. This is presentation only, never a drop coordinate.
export function initialCalendarScrollTop(start: string, viewportHeight: number, headerHeight: number) {
  const available = Math.max(0, viewportHeight - headerHeight);
  const leadMinutes = Math.min(60, Math.floor(available / (3 * minuteHeight)));
  return Math.max(0, (minuteOfDay(start) - leadMinutes) * minuteHeight);
}

// Coordinates use elapsed time. The two copies of a repeated hour have
// distinct positions and offsets. Missing hours have no drop surface.
export function calendarClock(timeZone: string) {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  });
  function local(ms: number) {
    const parts = Object.fromEntries(formatter.formatToParts(ms).map(part => [part.type, part.value]));
    const day = parts.year + "-" + parts.month + "-" + parts.day;
    const time = parts.hour + ":" + parts.minute;
    const difference = Date.parse(day + "T" + time + "Z") / minuteMs - Math.floor(ms / minuteMs);
    const pad = (n: number) => String(n).padStart(2, "0");
    const offset = (difference < 0 ? "-" : "+") + pad(Math.floor(Math.abs(difference) / 60)) + ":" + pad(Math.abs(difference) % 60);
    return { day, time, offset };
  }
  const boundaries = new Map<string, number>();
  function boundary(day: string) {
    const cached = boundaries.get(day);
    if (cached !== undefined) return cached;
    const mid = Date.parse(day + "T00:00:00Z") / minuteMs;
    let low = mid - 1440, high = mid + 1440;
    while (low < high) {
      const pivot = Math.floor((low + high) / 2);
      if (local(pivot * minuteMs).day < day) low = pivot + 1;
      else high = pivot;
    }
    boundaries.set(day, low * minuteMs);
    return low * minuteMs;
  }
  const range = (day: string): DayRange => ({ day, startMs: boundary(day), endMs: boundary(shiftDay(day, 1)) });
  return { local, range };
}

export function snapInstant(day: DayRange, relativeY: number, allowEnd = false) {
  const slot = 15 * minuteMs;
  const candidate = day.startMs + Math.round(relativeY / minuteHeight / 15) * slot;
  return Math.max(day.startMs, Math.min(day.endMs - (allowEnd ? 0 : slot), candidate));
}

export function layoutDay<T extends Interval>(range: DayRange, inputs: T[]) {
  const rows = inputs.filter(item => item.startMs < range.endMs && item.endMs > range.startMs)
    .map(item => ({ item, startMs: Math.max(item.startMs, range.startMs), endMs: Math.min(item.endMs, range.endMs),
      column: 0, columns: 1 }))
    .sort((a, b) => a.startMs - b.startMs || b.endMs - a.endMs);
  let demand = 0, covered = 0, until = range.startMs;
  const activeUntil: number[] = [];
  let groupStart = 0;
  function finishGroup(end: number) {
    for (let i = groupStart; i < end; i++) rows[i].columns = activeUntil.length;
    groupStart = end;
    activeUntil.length = 0;
  }
  rows.forEach((row, i) => {
    if (row.startMs >= until) finishGroup(i);
    const free = activeUntil.findIndex(end => end <= row.startMs);
    row.column = free === -1 ? activeUntil.length : free;
    activeUntil[row.column] = row.endMs;
    demand += row.endMs - row.startMs;
    covered += Math.max(0, row.endMs - Math.max(row.startMs, until));
    until = Math.max(until, row.endMs);
  });
  finishGroup(rows.length);
  return { rows, demand: demand / minuteMs, covered: covered / minuteMs };
}
