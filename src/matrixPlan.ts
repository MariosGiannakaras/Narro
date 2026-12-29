import type { ListBoardTask } from "./listBoardApi";
import type { MatrixRow, MatrixChoice, Priority } from "./matrixApi";

export const priorities = ["asap", "later", "week", "backlog"] as const;
export const priorityNames = {
  asap: "Do ASAP", later: "Later Today", week: "This Week", backlog: "Backlog", unsorted: "Unsorted",
};
export const directions = {
  ArrowRight: "asap", ArrowLeft: "later", ArrowUp: "week", ArrowDown: "backlog",
} as const;
export type MatrixArea = Priority | "unsorted";
export type Plan = {
  version: string;
  queue: string[];
  index: number;
  decisions: { choice: MatrixChoice; index: number }[];
};
export function newPlan(version: string, queue: string[] = []): Plan {
  return { version, queue, index: 0, decisions: [] };
}
export function choose(plan: Plan, row: MatrixRow, priority: Priority | null) {
  if (row.active) return plan;
  const choice = { taskId: row.taskId, updatedAt: row.updatedAt, priority, manualOnly: false };
  return {
    ...plan, index: Math.min(plan.index + 1, plan.queue.length),
    decisions: [...plan.decisions, { choice, index: plan.index }],
  };
}
export function undoChoice(plan: Plan): Plan {
  const previous = plan.decisions[plan.decisions.length - 1];
  return previous ? { ...plan, index: previous.index, decisions: plan.decisions.slice(0, -1) } : plan;
}
export function choicesById(plan: Plan | null) {
  const selected = new Map<string, MatrixChoice>();
  for (const { choice } of plan?.decisions ?? []) {
    selected.delete(choice.taskId);
    selected.set(choice.taskId, choice);
  }
  return selected;
}
export function targetLane(priority: Priority | null, row: MatrixRow) {
  if (!priority) return row.effectiveLane;
  return priority === "week" ? "this_week" : priority === "backlog" ? "backlog" : "today";
}
export function protectedMove(row: MatrixRow, priority: Priority | null) {
  return row.protectedLane && row.effectiveLane !== targetLane(priority, row);
}
export function estimateLoad(tasks: ListBoardTask[], rows: Map<string, MatrixRow>, choices: Map<string, MatrixChoice>) {
  let today = 0, week = 0;
  const seen = new Set<string>();
  for (const task of tasks) {
    const row = rows.get(task.id);
    if (!row || task.completedAt || seen.has(task.id)) continue;
    seen.add(task.id);
    const choice = choices.get(task.id);
    const lane = choice && !row.active && !row.protectedLane ? targetLane(choice.priority, row) : row.effectiveLane;
    if (lane === "today") today += task.estSeconds ?? 0;
    if (lane !== "backlog") week += task.estSeconds ?? 0;
  }
  return { today: today / 60, week: week / 60 };
}
export function recoverPlan(text: string | null): Plan | null {
  if (!text) return null;
  try {
    const plan: Plan = JSON.parse(text);
    const validIndex = (index: number) => Number.isInteger(index) && index >= 0 && index <= plan.queue.length;
    if (typeof plan.version !== "string" || !Array.isArray(plan.queue)
      || !plan.queue.every(id => typeof id === "string") || !validIndex(plan.index)
      || !Array.isArray(plan.decisions) || !plan.decisions.every(({ choice, index }) =>
        validIndex(index) && typeof choice.taskId === "string" && typeof choice.updatedAt === "string"
        && (choice.priority === null || priorities.includes(choice.priority)) && typeof choice.manualOnly === "boolean")) return null;
    return plan;
  } catch { return null; }
}
