import type { ListBoardLane, ListBoardSnapshot, ListBoardTask } from "./listBoardApi";

export const filterGroups = {
  Dates: ["Overdue", "Today", "Tomorrow", "This Week", "Scheduled", "No date"],
  "Estimated time": ["≤15m", "≤30m", "≤1h", "≤2h", ">2h", "No estimate"],
  Progress: ["Not started", "In progress", "Over estimate"],
  Subtasks: ["Has subtasks", "Has incomplete subtasks"],
  Recurring: ["Recurring tasks"],
  Tags: [],
} as const;

export type FilterGroup = keyof typeof filterGroups;
export type BoardFilters = Partial<Record<FilterGroup, readonly string[]>>;
export const groups = Object.keys(filterGroups) as FilterGroup[];
export const filterCount = (selection: BoardFilters) =>
  groups.reduce((sum, group) => sum + (selection[group]?.length ?? 0), 0);

export function toggleFilter(current: BoardFilters, group: FilterGroup, value: string): BoardFilters {
  const values = current[group] ?? [];
  return { ...current, [group]: values.includes(value) ? values.filter(v => v !== value) : [...values, value] };
}

// UTC arithmetic is only for calendar labels. Native projection owns the instant,
// display zone and local day, including gaps, folds and the next refresh boundary.
function dayNumber(label: string) { return Date.parse(label + "T00:00:00Z") / 86400000; }

export function selectBoardTasks(
  tasks: readonly ListBoardTask[], selection: BoardFilters, today: string,
  activeId?: string | null, weekStartsOn = 1,
) {
  const day = dayNumber(today);
  const weekStart = day - ((new Date(day * 86400000).getUTCDay() - weekStartsOn + 7) % 7);
  const selected = groups.filter(group => selection[group]?.length);
  const counts = new Map<string, number>();
  const matches = new Set<string>();
  const unique = new Map(tasks.map(task => [task.id, task]));
  for (const task of unique.values()) {
    const dates: string[] = [];
    const due = task.doDisplayDate ?? task.scheduledLocalDate;
    if (!task.completedAt && task.isOverdue) dates.push("Overdue");
    if (due) {
      dates.push("Scheduled");
      const date = dayNumber(due);
      if (date === day) dates.push("Today");
      if (date === day + 1) dates.push("Tomorrow");
      if (date >= weekStart && date < weekStart + 7) dates.push("This Week");
    } else dates.push("No date");
    const estimate = task.estSeconds;
    const time = estimate == null ? ["No estimate"] : estimate > 7200 ? [">2h"]
      : filterGroups["Estimated time"].slice(0, 4).filter((_, i) => estimate <= [900, 1800, 3600, 7200][i]);
    const progress: string[] = [];
    const seconds = Number(task.timeTakenSeconds);
    if (!task.completedAt) progress.push(task.id === activeId || seconds > 0 ? "In progress" : "Not started");
    if (estimate != null && seconds > estimate) progress.push("Over estimate");
    const total = task.subtaskTotalCount ?? 0;
    const subtasks = total ? ["Has subtasks"] : [];
    if (total > (task.subtaskCompletedCount ?? 0)) subtasks.push("Has incomplete subtasks");
    const values: Record<FilterGroup, readonly string[]> = {
      Dates: dates, "Estimated time": time, Progress: progress, Subtasks: subtasks,
      Recurring: task.recurrenceRuleId || task.recurrenceParentTaskId ? ["Recurring tasks"] : [],
      Tags: [...new Set(task.tags?.map(tag => tag.id))],
    };
    const missed = selected.filter(group => !selection[group]?.some(value => values[group].includes(value)));
    if (!missed.length) matches.add(task.id);
    // A choice ignores its own group but respects all other groups.
    if (missed.length <= 1) for (const group of missed.length ? missed : groups) {
      for (const value of values[group]) {
        const key = group + ":" + value;
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
    }
  }
  return { matches, counts, total: unique.size };
}

export function boardInventory(board: ListBoardSnapshot) {
  return [...board.backlog.tasks, ...board.thisWeek.tasks, ...board.today.tasks, ...board.done.tasks];
}

export function visibleLane(lane: ListBoardLane, matches: Set<string>, protectedIds: Set<string>): ListBoardLane {
  const tasks = lane.tasks.filter(task => matches.has(task.id) || protectedIds.has(task.id));
  if (tasks.length === lane.tasks.length) return lane;
  let count = 0, aggregateEstSeconds = 0, aggregateRemainingEstSeconds = 0;
  for (const task of tasks) {
    if (!task.completedAt && task.recurrenceRuleId) continue;
    count++;
    const estimate = task.estSeconds ?? 0;
    aggregateEstSeconds += estimate;
    aggregateRemainingEstSeconds += Math.max(0, estimate - Number(task.timeTakenSeconds));
  }
  return { tasks, count, aggregateEstSeconds, aggregateRemainingEstSeconds };
}
