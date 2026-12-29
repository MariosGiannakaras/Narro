import { invoke } from "@tauri-apps/api/core";
import { emitBoardInvalidated } from "./boardInvalidation";
import { systemDisplayTimezone, type SharedTitleDraft, type SharedTitleDraftSlot, type SharedTitleDraftSnapshot } from "./listBoardApi";

export type AlertRule =
  | { basis: "absolute"; date: string; time: string; timezone: string }
  | { basis: "do_date" | "deadline"; minutes: number };

export type TaskSchedule =
  | { kind: "none" }
  | { kind: "date_only"; local_date: string }
  | {
      kind: "local_datetime";
      local_date: string;
      local_time: string;
      timezone: string;
    };

export type ScheduleShortcut =
  | { kind: "today" }
  | { kind: "later_today" }
  | { kind: "tomorrow" }
  | { kind: "next_week" }
  | { kind: "custom_date"; local_date: string };

export type RecurrenceUnit = "day" | "week" | "month" | "year";

type RecurrenceOptions = {
  endLocalDate?: string | null;
  maxOccurrences?: number | null;
  fromCompletion?: boolean;
};

export type BoardRecurrenceRule = RecurrenceOptions & {
  id: string;
  intervalCount: number;
  unit: RecurrenceUnit;
  weekdayMask: number;
  monthDay: number | null;
  monthWeekdayOrdinal?: number | null;
  startsLocalDate: string;
  localTime: string | null;
  timezone: string | null;
  replaceExisting: boolean;
  isActive: boolean;
  updatedAt: string;
};

export type TaskScheduleEditorSnapshot = {
  taskId: string;
  listId: string;
  schedule: TaskSchedule;
  autoMoveDoDate?: boolean;
  deadline?: TaskSchedule;
  reminders?: AlertRule[];
  updatedAt: string;
  recurrenceParentTaskId: string | null;
  recurrence: BoardRecurrenceRule | null;
  deleteExistingEligibleCount: number;
  protectedExistingCount: number;
};

export type RecurrenceDraft = RecurrenceOptions & {
  intervalCount: number;
  unit: RecurrenceUnit;
  weekdayMask: number;
  monthDay: number | null;
  monthWeekdayOrdinal?: number | null;
  startsLocalDate: string;
  localTime: string | null;
  timezone: string | null;
  replaceExisting: boolean;
};

export type RecurrenceMutationResult = {
  materializationWarning: string | null;
};

export type TaskRoutine = {
  taskId: string;
  listId: string;
  listTitle: string;
  title: string;
  recurrence: BoardRecurrenceRule;
  nextLocalDate: string | null;
};

export function listTaskRoutines(): Promise<TaskRoutine[]> {
  return invoke("list_task_routines");
}

export function controlTaskRoutine(request: {
  ruleId: string;
  expectedRuleUpdatedAt: string;
  action: "pause" | "resume" | "skip";
  expectedNextLocalDate: string | null;
}): Promise<void> {
  return committedScheduleMutation<void>("control_task_routine", request);
}

export type RecurrenceRemovalResult = {
  removedExistingCount: number;
  preservedExistingCount: number;
};

export type SharedScheduleField = "schedule" | "recurrence";

export function getSharedScheduleDraft(taskId: string, listId: string, scheduleField: SharedScheduleField): Promise<SharedTitleDraftSnapshot & { scheduleField: SharedScheduleField }> {
  return invoke("get_schedule_draft", { taskId, listId, scheduleField });
}

export function replaceSharedScheduleDraft(taskId: string, listId: string, scheduleField: SharedScheduleField,
  expectedRevision: string | null, draft: SharedTitleDraft | null): Promise<SharedTitleDraftSlot> {
  return invoke("replace_schedule_draft", { taskId, listId, scheduleField, expectedRevision, draft });
}

export function getTaskScheduleEditor(taskId: string, listId: string): Promise<TaskScheduleEditorSnapshot> {
  return invoke<TaskScheduleEditorSnapshot>("get_list_board_task_schedule_editor", { taskId, listId });
}

export function resolveTaskScheduleShortcut(
  shortcut: ScheduleShortcut,
  timezone: string,
): Promise<TaskSchedule> {
  return invoke<TaskSchedule>("resolve_list_board_schedule_shortcut", { shortcut, timezone });
}


async function committedScheduleMutation<T>(
  command: string,
  args: Record<string, unknown>,
): Promise<T> {
  const result = await invoke<T>(command, args);
  await emitBoardInvalidated();
  return result;
}

export function previewBoardTaskDates(schedule: TaskSchedule, deadline: TaskSchedule, displayTimezone: string) {
  return invoke<boolean>("preview_board_task_dates", { schedule, deadline, displayTimezone });
}

export function updateTaskSchedule(request: {
  draftRevision?: string | null;
  taskId: string;
  listId: string;
  expectedSchedule: TaskSchedule;
  details: {
    movement: { expected: boolean; enabled: boolean };
    expectedDeadline: TaskSchedule;
    deadline: TaskSchedule;
    expectedReminders: AlertRule[];
    reminders: AlertRule[];
  };
  schedule: TaskSchedule;
}): Promise<void> {
  return committedScheduleMutation<void>("update_list_board_task_schedule", request);
}

export function quickClearTaskSchedule(request: {
  taskId: string;
  listId: string;
  expectedSchedule: TaskSchedule;
  expectedUpdatedAt: string;
  expectedRecurrenceParentTaskId: string | null;
}): Promise<void> {
  return committedScheduleMutation<void>("quick_clear_list_board_task_schedule", {
    request: { ...request, fallbackDisplayTimezone: systemDisplayTimezone() },
  });
}

export function saveTaskRecurrence(request: {
  draftRevision?: string | null;
  taskId: string;
  listId: string;
  expectedRuleId: string | null;
  expectedRuleUpdatedAt: string | null;
  recurrence: RecurrenceDraft;
}): Promise<RecurrenceMutationResult> {
  return committedScheduleMutation<RecurrenceMutationResult>("save_list_board_task_recurrence", request);
}

export function removeTaskRecurrence(request: {
  draftRevision?: string | null;
  taskId: string;
  listId: string;
  expectedRuleId: string;
  expectedRuleUpdatedAt: string;
  deleteExistingTasks: boolean;
}): Promise<RecurrenceRemovalResult> {
  return committedScheduleMutation<RecurrenceRemovalResult>("remove_list_board_task_recurrence", request);
}
