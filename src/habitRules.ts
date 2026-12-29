export const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
export type Slot = { weekday: number; time: string; label: string };
export type Config = {
  name: string;
  start: string;
  slots: Slot[];
  unit: "count" | "seconds";
  target: number;
  timer: boolean;
  inFocus: boolean;
  onCalendar: boolean;
};
export type Habit = { id: string; listId: string; version: number; paused: boolean; config: Config; next: string | null };
export type Period = Pick<Config, "name" | "unit" | "target" | "timer"> & {
  habitId: string;
  slot: string;
  label: string;
  checked: number;
  revision: number;
  taskId: string | null;
  seconds: number;
};

export function newHabit(today: string): Config {
  return {
    name: "", start: today, unit: "count", target: 1, timer: false, inFocus: false, onCalendar: false,
    slots: weekdays.map((_, weekday) => ({ weekday, time: "", label: "" })),
  };
}

export function progress(period: Period) {
  return period.unit === "seconds" ? Math.max(period.seconds, period.checked) : period.checked;
}

export function amount(value: number, unit: Config["unit"]) {
  if (unit === "count") return String(value);
  return value % 60 ? (value >= 60 ? Math.floor(value / 60) + "m " : "") + value % 60 + "s" : value / 60 + "m";
}

export function daysFor(slots: Slot[]) {
  return weekdays.map((_, day) => day).filter(day => slots.some(slot => slot.weekday === day));
}

export function copyTimes(slots: Slot[], source: number): Slot[] {
  return daysFor(slots).flatMap(weekday => slots.filter(slot => slot.weekday === source)
    .map(slot => ({ ...slot, weekday })));
}

export function describe(config: Config) {
  const days = daysFor(config.slots);
  const schedule = days.length === weekdays.length ? "Daily" : days.map(day => weekdays[day]).join(", ");
  const times = config.slots.some(slot => slot.time) ? "At set times" : "Anytime";
  const target = amount(config.target, config.unit) + (config.unit === "count" ? "×" : "");
  return [schedule, times, target + " per slot", "From " + config.start].join(" · ");
}
