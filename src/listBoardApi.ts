import { invoke } from "@tauri-apps/api/core";
import { getArchiveSnapshot } from "./listSettingsApi";
import { emitBoardInvalidated } from "./boardInvalidation";

export type ListBoardTargetKind = "list" | "all_lists";

export type ListBoardTarget = {
  kind: ListBoardTargetKind;
  id: string | null;
  title: string;
  color: string | null;
};

export type ListBoardTask = {
  habitPeriod?: boolean;
  tags?: import("./tagDraft").Tag[];
  id: string;
  listId: string;
  listTitle: string;
  listColor: string | null;
  title: string;
  estSeconds: number | null;
  timeTakenSeconds: string;
  subtaskTotalCount?: number;
  subtaskCompletedCount?: number;
  autoMoveDoDate?: boolean;
  doDisplayDate?: string | null;
  scheduledLocalDate: string | null;
  scheduledLocalTime: string | null;
  recurrenceRuleId?: string | null;
  /** Status projected from the durable parent rule, never inferred from the ID. */
  recurrenceCadence?: "daily" | "weekdays" | "custom" | null;
  recurrenceParentTaskId?: string | null;
  deadline?: import("./taskScheduleApi").TaskSchedule;
  deadlineDisplayDate?: string | null;
  /** Native Do Date lateness is independent of deadline expiry. */
  doDateLate?: boolean;
  /** Native readiness independent of lateness; optional only for frozen fixtures. */
  focusEligibility?: "eligible" | "archived" | "completed" | "not_today" | "future_scheduled_time" | "recurrence_template";
  isOverdue: boolean;
  completedAt: string | null;
  /** Persisted task modification instant; optional only for preexisting visual fixtures. */
  updatedAt?: string | null;
};

export type ListBoardLane = {
  tasks: ListBoardTask[];
  count: number;
  aggregateEstSeconds: number;
  aggregateRemainingEstSeconds?: number;
};

export type BoardOrder = [string, PlanningLaneToken, number, string][];
export type ListBoardSnapshot = {
  weekStartsOn?: number;
  displayToday?: string;
  orderVersion?: BoardOrder;
  target: ListBoardTarget;
  displayTimezone: string;
  /** Absolute native instant, omitted by historical fixtures. */
  nextPlanningTransitionMs?: number;
  backlog: ListBoardLane;
  thisWeek: ListBoardLane;
  today: ListBoardLane;
  done: ListBoardLane;
  todayCompletionCount: number;
  thisWeekCompletionCount: number;
  doneMonthCompletionCount: number;
};

export type ListBoardRequestTarget =
  | { kind: "all" }
  | { kind: "list"; id: string };

export type PlanningLaneToken = "backlog" | "this_week" | "today";

export type NoteTextRun = {
  text: string;
  bold?: boolean;
  italic?: boolean;
  strikethrough?: boolean;
  link?: string | null;
};

export type NoteListItem = {
  runs: NoteTextRun[];
};

export type NoteBlock =
  | { kind: "paragraph"; runs: NoteTextRun[] }
  | { kind: "bullet_list"; items: NoteListItem[] }
  | { kind: "numbered_list"; items: NoteListItem[] };

export type NoteDocument = {
  blocks: NoteBlock[];
};

export type BoardTaskNote = {
  taskId: string;
  editorFormatVersion: number;
  document: NoteDocument;
  updatedAt: string;
};

export type SharedNoteDraft = { base: string | null; document: NoteDocument };
export type SharedNoteDraftSlot = { revision: string | null; draft: SharedNoteDraft | null };

export type BoardTaskNoteSnapshot = {
  taskId: string;
  listId: string;
  mutable: boolean;
  note: BoardTaskNote | null;
  /** Optional for existing renderer fixtures; native snapshots always include this. */
  draftSlot?: SharedNoteDraftSlot;
};

export type BoardSubtask = {
  id: string;
  taskId: string;
  title: string;
  sortRank: number;
  completedAt: string | null;
  updatedAt: string;
};

export type BoardSubtaskSnapshot = {
  taskId: string;
  listId: string;
  mutable: boolean;
  subtasks: BoardSubtask[];
};

export type CreateListBoardTaskRequest = {
  tags?: import("./tagDraft").Tag[];
  listId: string;
  lane: PlanningLaneToken;
  title: string;
  estSeconds: number | null;
  insertAtTop: boolean;
};

export type SharedTitleDraft = { base: string; text: string };
export type SharedTitleDraftSlot = { revision: string | null; draft: SharedTitleDraft | null };
export type SharedTitleDraftSnapshot = { taskId: string; listId: string; savedTitle: string; slot: SharedTitleDraftSlot };

export type UpdateListBoardTaskTitleRequest = {
  draftRevision?: string | null;
  taskId: string;
  listId: string;
  expectedTitle: string;
  title: string;
};

export type UpdateListBoardTaskEstimateRequest = {
  draftRevision?: string | null;
  taskId: string;
  listId: string;
  expectedEstSeconds: number | null;
  estSeconds: number | null;
};

export type UpdateListBoardTaskTimeTakenRequest = {
  draftRevision?: string | null;
  taskId: string;
  listId: string;
  expectedTotalSeconds: string;
  totalSeconds: number;
};

export type ReorderListBoardTaskRequest = {
  taskId: string;
  listId: string;
  sourceLane: PlanningLaneToken;
  expectedOrder: BoardOrder;
  beforeTaskId: string | null;
};

export type MoveListBoardTaskRequest = {
  taskId: string;
  listId: string;
  sourceLane: PlanningLaneToken;
  targetLane: PlanningLaneToken;
  expectedOrder: BoardOrder;
  beforeTaskId: string | null;
};

export type ChangeListBoardTaskRequest = {
  taskId: string;
  expectedListId: string;
  targetListId: string;
};

export type DuplicateListBoardTaskRequest = {
  taskId: string;
  expectedListId: string;
};

export type CompleteListBoardTaskRequest = {
  taskId: string;
  listId: string;
};

export type PermanentlyDeleteListBoardTaskRequest = {
  taskId: string;
  listId: string;
};


export type SaveListBoardTaskNoteRequest = {
  taskId: string;
  listId: string;
  expectedUpdatedAt: string | null;
  draftRevision?: string | null;
  document: NoteDocument;
};

export type DeleteListBoardTaskNoteRequest = {
  taskId: string;
  listId: string;
  expectedUpdatedAt: string;
};

export type CreateListBoardSubtaskRequest = {
  draftRevision?: string | null;
  taskId: string;
  listId: string;
  title: string;
};

export type UpdateListBoardSubtaskTitleRequest = {
  draftRevision?: string | null;
  subtaskId: string;
  taskId: string;
  listId: string;
  expectedTitle: string;
  title: string;
};

export type SetListBoardSubtaskCompletionRequest = {
  subtaskId: string;
  taskId: string;
  listId: string;
  expectedCompletedAt: string | null;
  completed: boolean;
};

export type ReorderListBoardSubtasksRequest = {
  taskId: string;
  listId: string;
  expectedOrder: string[];
  orderedIds: string[];
};

export type DeleteListBoardSubtaskRequest = {
  subtaskId: string;
  taskId: string;
  listId: string;
  expectedUpdatedAt: string;
};

export function systemDisplayTimezone(): string {
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone?.trim();
  if (!timezone) {
    throw new Error("Windows display timezone could not be resolved.");
  }
  return timezone;
}

export function getFocusBoardSnapshot(target: ListBoardRequestTarget) {
  return getListBoardSnapshot(target, true);
}

export async function getListBoardSnapshot(
  target: ListBoardRequestTarget,
  focus = false,
): Promise<ListBoardSnapshot> {
  await getArchiveSnapshot();
  return invoke<ListBoardSnapshot>("get_list_board_snapshot", {
    focus,
    listId: target.kind === "list" ? target.id : null,
    displayTimezone: systemDisplayTimezone(),
  });
}


async function committedBoardMutation<T>(
  command: string,
  args: Record<string, unknown>,
): Promise<T> {
  const result = await invoke<T>(command, args);
  await emitBoardInvalidated();
  return result;
}

export function createListBoardTask(request: CreateListBoardTaskRequest): Promise<string> {
  return committedBoardMutation<string>("create_list_board_task", request);
}

export function getSharedTitleDraft(taskId: string, listId: string): Promise<SharedTitleDraftSnapshot> {
  return invoke<SharedTitleDraftSnapshot>("get_title_draft", { taskId, listId });
}

export type SharedMetricField = "estimate" | "time_taken";

export function getSharedMetricDraft(taskId: string, listId: string, metric: SharedMetricField): Promise<SharedTitleDraftSnapshot & { metric: SharedMetricField }> {
  return invoke("get_metric_draft", { taskId, listId, metric });
}

export function replaceSharedMetricDraft(taskId: string, listId: string, metric: SharedMetricField, expectedRevision: string | null, draft: SharedTitleDraft | null): Promise<SharedTitleDraftSlot> {
  return invoke("replace_metric_draft", { taskId, listId, metric, expectedRevision, draft });
}

export function getSharedSubtaskTitleDraft(taskId: string, listId: string, subtaskId: string | null): Promise<SharedTitleDraftSnapshot & { subtaskId: string | null }> {
  return invoke("get_subtask_title_draft", { taskId, listId, subtaskId });
}

export function replaceSharedSubtaskTitleDraft(taskId: string, listId: string, subtaskId: string | null, expectedRevision: string | null, draft: SharedTitleDraft | null): Promise<SharedTitleDraftSlot> {
  return invoke("replace_subtask_title_draft", { taskId, listId, subtaskId, expectedRevision, draft });
}

export function replaceSharedTitleDraft(taskId: string, expectedRevision: string | null, draft: SharedTitleDraft | null): Promise<SharedTitleDraftSlot> {
  return invoke<SharedTitleDraftSlot>("replace_title_draft", { taskId, expectedRevision, draft });
}

export function updateListBoardTaskTitle(request: UpdateListBoardTaskTitleRequest): Promise<void> {
  return committedBoardMutation<void>("update_list_board_task_title", request);
}

export function updateListBoardTaskEstimate(
  request: UpdateListBoardTaskEstimateRequest,
): Promise<void> {
  return committedBoardMutation<void>("update_list_board_task_estimate", request);
}

export function updateListBoardTaskTimeTaken(
  request: UpdateListBoardTaskTimeTakenRequest,
): Promise<void> {
  return committedBoardMutation<void>("update_list_board_task_time_taken", request);
}

export function reorderListBoardTask(request: ReorderListBoardTaskRequest): Promise<void> {
  return committedBoardMutation<void>("reorder_list_board_task", request);
}

export function moveListBoardTask(request: MoveListBoardTaskRequest): Promise<void> {
  return committedBoardMutation<void>("move_list_board_task", request);
}

export function changeListBoardTask(request: ChangeListBoardTaskRequest): Promise<void> {
  return committedBoardMutation<void>("change_list_board_task", request);
}

export function duplicateListBoardTask(request: DuplicateListBoardTaskRequest): Promise<string> {
  return committedBoardMutation<string>("duplicate_list_board_task", request);
}

export function completeListBoardTask(request: CompleteListBoardTaskRequest): Promise<void> {
  return committedBoardMutation<void>("complete_list_board_task", request);
}

export function permanentlyDeleteListBoardTask(
  request: PermanentlyDeleteListBoardTaskRequest,
): Promise<void> {
  return committedBoardMutation<void>("permanently_delete_list_board_task", request);
}

export function getListBoardTaskNote(
  taskId: string,
  listId: string,
): Promise<BoardTaskNoteSnapshot> {
  return invoke<BoardTaskNoteSnapshot>("get_list_board_task_note", { taskId, listId });
}

export function replaceSharedNoteDraft(
  taskId: string,
  expectedRevision: string | null,
  draft: SharedNoteDraft | null,
): Promise<SharedNoteDraftSlot> {
  return invoke<SharedNoteDraftSlot>("replace_note_draft", { taskId, expectedRevision, draft });
}

export function saveListBoardTaskNote(
  request: SaveListBoardTaskNoteRequest,
): Promise<BoardTaskNote> {
  return invoke<BoardTaskNote>("save_list_board_task_note", request);
}

export function deleteListBoardTaskNote(
  request: DeleteListBoardTaskNoteRequest,
): Promise<void> {
  return invoke<void>("delete_list_board_task_note", request);
}

export function getListBoardTaskSubtasks(
  taskId: string,
  listId: string,
): Promise<BoardSubtaskSnapshot> {
  return invoke<BoardSubtaskSnapshot>("get_list_board_task_subtasks", { taskId, listId });
}

export function createListBoardSubtask(
  request: CreateListBoardSubtaskRequest,
): Promise<BoardSubtask> {
  return committedBoardMutation<BoardSubtask>("create_list_board_subtask", request);
}

export function updateListBoardSubtaskTitle(
  request: UpdateListBoardSubtaskTitleRequest,
): Promise<BoardSubtask> {
  return committedBoardMutation<BoardSubtask>("update_list_board_subtask_title", request);
}

export function setListBoardSubtaskCompletion(
  request: SetListBoardSubtaskCompletionRequest,
): Promise<BoardSubtask> {
  return committedBoardMutation<BoardSubtask>("set_list_board_subtask_completion", request);
}

export function reorderListBoardSubtasks(
  request: ReorderListBoardSubtasksRequest,
): Promise<BoardSubtask[]> {
  return committedBoardMutation<BoardSubtask[]>("reorder_list_board_subtasks", request);
}

export function deleteListBoardSubtask(
  request: DeleteListBoardSubtaskRequest,
): Promise<void> {
  return committedBoardMutation<void>("delete_list_board_subtask", request);
}
