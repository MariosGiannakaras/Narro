import type { ListBoardTask } from "./listBoardApi";

type TodayPresentationTask = Pick<ListBoardTask,
  "completedAt" | "recurrenceRuleId" | "scheduledLocalTime" | "isOverdue" | "focusEligibility">;

/** Native projection owns readiness. The fallback is exclusively for the
 * historical fixture payloads that predate the new IPC field. */
export function isEligibleTodayTask(task: TodayPresentationTask): boolean {
  if (task.completedAt !== null || task.recurrenceRuleId) return false;
  return task.focusEligibility === undefined
    ? task.scheduledLocalTime === null || task.isOverdue
    : task.focusEligibility === "eligible";
}

/** Visual preview only; the transaction must revalidate the exact identity. */
export function hasActionableTodayPreview(tasks: readonly TodayPresentationTask[]): boolean {
  return tasks.some(isEligibleTodayTask);
}
