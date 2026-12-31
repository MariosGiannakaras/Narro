import { TodayHabits, HabitRoutines } from "./Habits";
import { RoutinesPanel } from "./RoutinesPanel";
import { presentFocusForBlitz } from "./focusEntryApi";
import { CalendarView, type CalendarViewFixture, type CalendarCapacity } from "./CalendarView";
import { minuteOfDay } from "./calendarLayout";
import { MatrixView } from "./MatrixView";
import type { MatrixSnapshot } from "./matrixApi";
import { focusModeForTask } from "./FocusLiveActions";
import { BoardFilterPicker } from "./BoardFilterPicker";
import { boardInventory, filterCount, selectBoardTasks, visibleLane, type BoardFilters } from "./boardFilters";
import type { Tag } from "./tagDraft";
import { useQuickTags } from "./TaskTags";
import { createPortal, flushSync } from "react-dom";
import { useInlineTaskEditorHost } from "./InlineTaskEditorMount";
import { ActionIcon } from "./ActionIcon";
import { invoke } from "@tauri-apps/api/core";
import {
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type FormEvent as ReactFormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  useEffect,
  useLayoutEffect,
  useMemo,
  useCallback,
  useRef,
  useState,
} from "react";
import { formatInvokeError } from "./diagnosticApi";
import { usePlanningClock } from "./usePlanningClock";
import { emitBoardInvalidated, listenForBoardInvalidation } from "./boardInvalidation";
import { useSubtaskProjection } from "./useSubtaskProjection";
import { useSharedTitleDraft } from "./useSharedTitleDraft";
import type { HomeSnapshot } from "./HomeDashboard";
import {
  changeListBoardTask,
  completeListBoardTask,
  createListBoardSubtask,
  createListBoardTask,
  deleteListBoardSubtask,
  duplicateListBoardTask,
  getListBoardSnapshot,
  moveListBoardTask,
  permanentlyDeleteListBoardTask,
  reorderListBoardSubtasks,
  reorderListBoardTask,
  setListBoardSubtaskCompletion,
  updateListBoardSubtaskTitle,
  updateListBoardTaskEstimate,
  updateListBoardTaskTimeTaken,
  updateListBoardTaskTitle,
  type BoardSubtask,
  type BoardSubtaskSnapshot,
  type ListBoardLane,
  type ListBoardRequestTarget,
  type ListBoardSnapshot,
  type ListBoardTask,
  type PlanningLaneToken,
} from "./listBoardApi";
import { TaskCard, type TaskCardMetricKind } from "./TaskCard";
import { boardTaskSubgroup, groupedBoardTasks, scheduledGroupHeading } from "./boardTaskGroups";
import { groupCompletedBoardTasks } from "./boardDoneGroups";
import { parseMetricDuration, metricBaseSeconds } from "./metricDurationInput";
import { BoardListPicker } from "./BoardListPicker";
import { BlitzEntryButton } from "./BlitzEntryButton";
import { hasActionableTodayPreview } from "./blitzEntryPresentation";
import { TaskChangeListDialog } from "./TaskChangeListDialog";
import { inlineEstimateSuffixPreview, parseEstimateSuffix } from "./taskEstimateParser";
import { usePreferenceSettingsProjection } from "./usePreferenceSettingsProjection";
import { TaskScheduleDialog } from "./TaskScheduleDialog";
import { getTaskScheduleEditor, quickClearTaskSchedule, removeTaskRecurrence } from "./taskScheduleApi";
import { canQuickRemoveSchedule, expectedQuickRemoveSchedule } from "./taskScheduleQuickRemove";
import {
  focusQueueAdmission,
  startTimerTask,
  applyTimerSessionProjection,
  completeTimerTask,
  connectTimerSessionProjection,
  setPausedTimerEstimate,
  setPausedTimerTimeTaken,
  type TimerSessionPayload,
  type TimerStateKind,
} from "./timerSessionApi";
import "./listBoard.css";
import { beginBoardTaskPointerDrag } from "./boardTaskPointerDrag";

type LaneKey = "backlog" | "thisWeek" | "today" | "done";
type PendingLaneKey = Exclude<LaneKey, "done">;
type WithinLaneDirection = "up" | "down";
type SubtaskDirection = "up" | "down";

export type BoardTaskFocusRequest = { listId: string; taskId: string };

type ListBoardProps = {
  filters?: BoardFilters;
  onFiltersChange?: (filters: BoardFilters) => void;
  searchFocusRequest?: BoardTaskFocusRequest | null;
  target: ListBoardRequestTarget;
  fixtureSnapshot?: ListBoardSnapshot;
  fixtureShowFilters?: boolean;
  fixturePlanning?: { initialView: "calendar" | "matrix"; calendar: CalendarViewFixture; matrix: MatrixSnapshot; capacity: CalendarCapacity };
  fixtureReorderState?: ListBoardFixtureReorderState;
  onTargetChange?: (target: ListBoardRequestTarget) => void;
};

type ListBoardOption = {
  id: string;
  title: string;
  color: string | null;
  iconAsset?: string | null;
  iconId?: string | null;
};

type DragState = {
  taskId: string;
  sourceLane: PendingLaneKey;
  sourceHeight: number;
};

type DropTarget = {
  lane: PendingLaneKey;
  beforeTaskId: string | null;
};

type TaskEditorState =
  | {
      kind: "create";
      tags: Tag[];
      lane: PendingLaneKey;
      title: string;
      est: string;
      // Form location only; both entry points create newest-first.
      insertAtTop: boolean;
      resetOrdinal: number;
    }
  | { kind: "edit"; taskId: string; listId: string; expectedTitle: string; title: string }
  | {
      kind: "metric";
      taskId: string;
      listId: string;
      metric: TaskCardMetricKind;
      value: string;
      initialValue: string;
      expectedEstSeconds: number | null;
      expectedTimeTakenSeconds: string;
      live: boolean;
      sessionId: string | null;
    };

type SubtaskPanelState = {
  taskId: string;
  listId: string;
  loading: boolean;
  snapshot: BoardSubtaskSnapshot | null;
  error: string | null;
  createValue: string;
  editor: { id: string; expectedTitle: string; value: string } | null;
  pending: boolean;
};

type BoardNoteControls = {
  taskId: string | null;
  canOpen: boolean;
  onToggle: (task: ListBoardTask) => void;
  onMutationStatus: (status: string, error: string | null) => void;
  onRefreshBlocked: (message: string) => void;
};

type BoardSubtaskControls = {
  panel: SubtaskPanelState | null;
  createDraft: ReturnType<typeof useSharedTitleDraft>;
  editDraft: ReturnType<typeof useSharedTitleDraft>;
  canOpen: boolean;
  onToggle: (task: ListBoardTask) => void;
  onCreateValueChange: (value: string) => void;
  onCreate: () => void;
  onStartEdit: (subtask: BoardSubtask) => void;
  onEditValueChange: (value: string) => void;
  onSaveEdit: () => void;
  onCancelEdit: () => void;
  onToggleCompleted: (subtask: BoardSubtask) => void;
  onMove: (subtask: BoardSubtask, direction: SubtaskDirection) => void;
  onDelete: (subtask: BoardSubtask) => void;
};

type ChangeListState = {
  task: ListBoardTask;
  targetListId: string;
};

export type ListBoardFixtureReorderState = {
  draggingTaskId?: string;
  sourceLane?: PendingLaneKey;
  dropLane?: PendingLaneKey;
  beforeTaskId?: string | null;
  settlingTaskId?: string;
};

const LANES: Array<{
  key: LaneKey;
  title: string;
  mutationLane: PlanningLaneToken | null;
}> = [
  { key: "backlog", title: "Backlog", mutationLane: "backlog" },
  { key: "thisWeek", title: "This Week", mutationLane: "this_week" },
  { key: "today", title: "Today", mutationLane: "today" },
  { key: "done", title: "Done", mutationLane: null },
];

const PENDING_LANES: PendingLaneKey[] = ["backlog", "thisWeek", "today"];
const LANE_TOKEN: Record<PendingLaneKey, PlanningLaneToken> = {
  backlog: "backlog",
  thisWeek: "this_week",
  today: "today",
};
const HEX_COLOR = /^#[0-9a-f]{6}$/i;
const WHOLE_SECONDS = /^\d+$/;
const ALL_LISTS_VALUE = "__all_lists__";
const SETTLE_DURATION_MS = 220;

function formatEstimate(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) return "—";
  const totalMinutes = Math.max(1, Math.ceil(totalSeconds / 60));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${minutes}m`;
  if (minutes === 0) return `${hours}h`;
  return `${hours}h ${minutes}m`;
}

function formatDurationSeconds(seconds: bigint): string {
  const hours = seconds / 3_600n;
  const minutes = (seconds % 3_600n) / 60n;
  const remainder = seconds % 60n;
  return `${hours}:${minutes.toString().padStart(2, "0")}:${remainder.toString().padStart(2, "0")}`;
}

function estimateDraft(seconds: number | null): string {
  return seconds === null ? "" : formatDurationSeconds(BigInt(seconds));
}

function timeTakenDraft(rawSeconds: string): string {
  return WHOLE_SECONDS.test(rawSeconds) ? formatDurationSeconds(BigInt(rawSeconds)) : "0:00:00";
}

function safeListAccent(color: string | null): CSSProperties | undefined {
  if (!color || !HEX_COLOR.test(color)) return undefined;
  return { "--list-board-task-accent": color } as CSSProperties;
}

function isManualReorderTask(task: ListBoardTask): boolean {
  return task.completedAt === null && (task.scheduledLocalDate === null || task.autoMoveDoDate === false) && !task.recurrenceRuleId;
}

function taskIndex(tasks: ListBoardTask[], taskId: string): number {
  return tasks.findIndex((task) => task.id === taskId);
}

function manualTasks(lane: ListBoardLane): ListBoardTask[] {
  return lane.tasks.filter(isManualReorderTask);
}

function placeholderAfterTaskId(lane: ListBoardLane): string | null {
  const eligible = manualTasks(lane);
  return eligible.length > 0 ? eligible[eligible.length - 1].id : null;
}

function liveStateForTask(
  timerPayload: TimerSessionPayload | null,
  taskId: string,
): TimerStateKind | null {
  return timerPayload?.runtime.timer.task_id === taskId
    ? timerPayload.runtime.timer.state
    : null;
}

function DropPlaceholder({ height }: { height?: number }) {
  return (
    <div
      className="list-board-task-drop-placeholder"
      data-task-drop-placeholder="true"
      aria-hidden="true"
      style={height
        ? ({ "--task-drop-placeholder-height": `${height}px` } as CSSProperties)
        : undefined}
    >
      <span />
    </div>
  );
}

export function InlineCreateEditor({
  tags, onTagsChange,
  title,
  est,
  autoParseEstFromTitle,
  pending,
  resetOrdinal,
  laneTitle,
  onChange,
  onEstChange,
  onSubmit,
  onCancel,
}: {
  tags: Tag[];
  onTagsChange: (tags: Tag[]) => void;
  title: string;
  est: string;
  autoParseEstFromTitle: boolean;
  pending: boolean;
  resetOrdinal: number;
  laneTitle: string;
  onChange: (value: string) => void;
  onEstChange: (value: string) => void;
  onSubmit: () => void;
  onCancel: () => void;
}) {
  const titleRef = useRef<HTMLInputElement>(null);
  const quickTags = useQuickTags(title, onChange, tags, onTagsChange, pending);
  const liveEstimatePreview = inlineEstimateSuffixPreview(title, est, autoParseEstFromTitle);
  useEffect(() => {
    if (!pending && resetOrdinal > 0) titleRef.current?.focus();
  }, [pending, resetOrdinal]);

  const handleSubmit = (event: ReactFormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!pending) onSubmit();
  };

  return (
    <form
      className="list-board-task list-board-task--inline-create"
      data-board-task-create="editor"
      onSubmit={handleSubmit}
    >
      <div className="list-board-task-create__heading">
        <button
          type="button"
          className="list-board-task-create__cancel motion-interactive"
          onClick={onCancel}
          disabled={pending}
          aria-label={`Cancel adding task to ${laneTitle}`}
          data-task-create-cancel="true"
        ><ActionIcon name="close" /> Cancel</button>
      </div>
      <div className="list-board-task-create__inputs">
        <label className="list-board-task-create__field list-board-task-create__field--title">
          <span className="type-metadata">Title</span>
          <input
            ref={titleRef}
            value={title}
            onChange={(event) => quickTags.change(event.currentTarget)}
            onKeyDown={(event) => {
              if (event.defaultPrevented || event.nativeEvent.isComposing) return;
              if (quickTags.keyDown(event)) return;
              if (event.key !== "Escape" || pending) return;
              event.preventDefault();
              onCancel();
            }}
            disabled={pending}
            aria-label={`New ${laneTitle} task title`}
            data-task-create-title="true"
            autoFocus
          />
        </label>
        <label className="list-board-task-create__field list-board-task-create__field--est">
          <span className="type-metadata">Est time</span>
          <input
            value={liveEstimatePreview ?? est}
            onChange={(event) => onEstChange(event.target.value)}
            onFocus={(event) => {
              // First manual keystroke replaces the suggestion, not the draft.
              if (liveEstimatePreview !== null) event.currentTarget.select();
            }}
            onKeyDown={(event) => {
              if (event.defaultPrevented || event.nativeEvent.isComposing) return;
              if (event.key !== "Escape" || pending) return;
              event.preventDefault();
              onCancel();
            }}
            placeholder="HH:MM"
            inputMode="numeric"
            disabled={pending}
            aria-label={`New ${laneTitle} task EST`}
            data-task-create-est="true"
            data-task-create-est-preview={liveEstimatePreview !== null ? "live" : "none"}
          />
        </label>
      </div>
      {quickTags.content}
      <div className="list-board-task-create__actions">
        <span className="list-board-task-create__helper type-metadata">Add a new task</span>
        <button type="submit" className="list-board-task-create__confirm motion-interactive"
          disabled={pending || title.trim().length === 0}>Confirm</button>
      </div>
    </form>
  );
}

async function startHabitTimer(taskId: string) {
  await startTimerTask(taskId, { kind: "count_up" });
  await presentStartedTask();
}

async function presentStartedTask() {
  try {
    await presentFocusForBlitz(window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  } catch (error) {
    throw new Error("Timer started, but Focus could not open. " + formatInvokeError(error));
  }
}

function BoardLane({
  habits,
  compactSide,
  protectedTaskId,
  scheduleEditorHost,
  searchFocusTaskId,
  laneKey,
  lane,
  unfilteredLane,
  onTagEditor,
  title,
  displayTimezone,
  doneMonthCompletionCount,
  todayProgress,
  thisWeekProgress,
  aggregateView,
  presentationReorderEnabled,
  interactionReorderEnabled,
  canStartCreate,
  canStartTaskEditor,
  canStartScheduleEditor,
  canChangeListTask,
  timerPayload,
  historyEnabled,
  hideTaskTimes,
  autoParseEstFromTitle,
  editorState,
  editorMutationPending,
  dragState,
  dropTarget,
  settlingTaskId,
  mutationPendingTaskId,
  noteControls,
  subtaskControls,
  onTaskPointerDown,
  onTaskKeyDown,
  onMoveAcrossLane,
  onStartCreate,
  onCreateTitleChange,
  onCreateTagsChange,
  onCreateEstChange,
  onSubmitCreate,
  onCompleteTask,
  onChangeListTask,
  onDuplicateTask,
  onDeleteTask,
  deleteTargetId,
  deletePending,
  deleteError,
  onCancelDelete,
  onConfirmDelete,
  onStartTitleEdit,
  sharedTitle,
  sharedMetric,
  onEditTitleChange,
  onSubmitTitleEdit,
  onStartMetricEdit,
  onMetricValueChange,
  onSubmitMetricEdit,
  onStartScheduleEdit,
  onQuickRemoveSchedule,
  onRemoveRecurring,
  onCancelEditor,
}: {
  compactSide: boolean;
  protectedTaskId?: string | null;
  scheduleEditorHost?: HTMLDivElement | null;
  searchFocusTaskId?: string;
  habits?: React.ReactNode;
  laneKey: LaneKey;
  lane: ListBoardLane;
  unfilteredLane: ListBoardLane;
  onTagEditor: (id: string, open: boolean) => void;
  title: string;
  displayTimezone: string;
  doneMonthCompletionCount?: number;
  todayProgress?: { done: number; total: number };
  thisWeekProgress?: { done: number; total: number };
  aggregateView: boolean;
  presentationReorderEnabled: boolean;
  interactionReorderEnabled: boolean;
  canStartCreate: boolean;
  canStartTaskEditor: boolean;
  canStartScheduleEditor: boolean;
  canChangeListTask: (task: ListBoardTask) => boolean;
  timerPayload: TimerSessionPayload | null;
  historyEnabled: boolean;
  hideTaskTimes: boolean;
  autoParseEstFromTitle: boolean;
  editorState: TaskEditorState | null;
  editorMutationPending: boolean;
  dragState: DragState | null;
  dropTarget: DropTarget | null;
  settlingTaskId: string | null;
  mutationPendingTaskId: string | null;
  noteControls?: BoardNoteControls;
  subtaskControls?: BoardSubtaskControls;
  onTaskPointerDown: (task: ListBoardTask, lane: PendingLaneKey, event: ReactPointerEvent<HTMLDivElement>) => void;
  onTaskKeyDown: (task: ListBoardTask, lane: PendingLaneKey, event: ReactKeyboardEvent<HTMLDivElement>) => void;
  onMoveAcrossLane: (task: ListBoardTask, sourceLane: PendingLaneKey, targetLane: PendingLaneKey) => void;
  onStartCreate: (lane: PendingLaneKey, insertAtTop: boolean) => void;
  onCreateTitleChange: (value: string) => void;
  onCreateTagsChange: (tags: Tag[]) => void;
  onCreateEstChange: (value: string) => void;
  onSubmitCreate: () => void;
  onCompleteTask: (task: ListBoardTask) => void;
  onChangeListTask: (task: ListBoardTask) => void;
  onDuplicateTask: (task: ListBoardTask) => void;
  onDeleteTask: (task: ListBoardTask) => void;
  deleteTargetId: string | null;
  deletePending: boolean;
  deleteError: string | null;
  onCancelDelete: () => void;
  onConfirmDelete: () => void;
  onStartTitleEdit: (task: ListBoardTask) => void;
  sharedTitle: ReturnType<typeof useSharedTitleDraft>;
  sharedMetric: ReturnType<typeof useSharedTitleDraft>;
  onEditTitleChange: (value: string) => void;
  onSubmitTitleEdit: () => void;
  onStartMetricEdit: (task: ListBoardTask, metric: TaskCardMetricKind, live: boolean) => void;
  onMetricValueChange: (value: string) => void;
  onSubmitMetricEdit: () => void;
  onStartScheduleEdit: (task: ListBoardTask) => void;
  onQuickRemoveSchedule: (task: ListBoardTask) => void;
  onRemoveRecurring: (task: ListBoardTask) => void;
  onCancelEditor: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const headingId = `list-board-${title.replace(/\s+/g, "-").toLowerCase()}`;
  const pendingLane = laneKey === "done" ? null : laneKey;
  const displayedLaneEstimateSeconds = pendingLane !== null
    ? lane.aggregateRemainingEstSeconds ?? lane.aggregateEstSeconds
    : lane.aggregateEstSeconds;
  const laneDropTarget = pendingLane !== null && dropTarget?.lane === pendingLane ? dropTarget : null;
  const crossLaneAppend = pendingLane !== null
    && laneDropTarget?.beforeTaskId === null
    && dragState !== null
    && dragState.sourceLane !== pendingLane;
  const appendAfterId = laneDropTarget?.beforeTaskId === null && !crossLaneAppend
    ? placeholderAfterTaskId(lane)
    : null;
  const showLeadingPlaceholder = laneDropTarget?.beforeTaskId === null
    && appendAfterId === null
    && !crossLaneAppend;
  const showLaneEndPlaceholder = laneDropTarget?.beforeTaskId === null && crossLaneAppend;
  const createEditor = editorState?.kind === "create" && editorState.lane === pendingLane
    ? editorState
    : null;
  const editing = createEditor !== null || (compactSide && lane.tasks.some(({ id }) =>
    (editorState && editorState.kind !== "create" && editorState.taskId === id)
    || noteControls?.taskId === id || subtaskControls?.panel?.taskId === id || protectedTaskId === id));
  const revealSearchTask = Boolean(searchFocusTaskId && lane.tasks.some(task => task.id === searchFocusTaskId));
  useLayoutEffect(() => {
    if (revealSearchTask) setExpanded(true);
  }, [revealSearchTask]);
  const revealSchedule = Boolean(protectedTaskId && lane.tasks.some(task => task.id === protectedTaskId));
  useLayoutEffect(() => { if (revealSchedule) setExpanded(true); }, [revealSchedule]);
  const folded = compactSide && !expanded && !editing && !revealSearchTask;
  // A Done section is a date-local presentation of immutable completion instants;
  // do not rewrite task ownership, archive history or the authoritative count.
  const limited = lane.tasks.length !== unfilteredLane.tasks.length;
  const countText = limited ? `${lane.tasks.length} / ${unfilteredLane.tasks.length}` : String(lane.count);
  const doneGroups = pendingLane === null ? groupCompletedBoardTasks(lane.tasks, displayTimezone) : [];
  const doneFirstRow = new Map(doneGroups.map((group) => [group.tasks[0].id, group]));
  const visibleTasks = pendingLane === null
    ? doneGroups.flatMap((group) => group.tasks)
    : groupedBoardTasks(lane.tasks);
  const scheduledGroupCount = visibleTasks.filter(
    (task) => boardTaskSubgroup(task) === "scheduled",
  ).length;
  const laneProgress = laneKey === "today" ? todayProgress
    : laneKey === "thisWeek" ? thisWeekProgress : undefined;

  return (
    <section
      className="list-board-lane"
      data-board-lane={title}
      data-folded={folded || undefined}
      data-drop-active={laneDropTarget ? "true" : "false"}
      aria-labelledby={folded ? undefined : headingId}
      aria-label={folded ? title : undefined}
    >
      {compactSide && (
        <button type="button" className="list-board-lane__toggle motion-interactive"
          aria-label={`${folded ? "Expand" : "Collapse"} ${title}`}
          aria-expanded={!folded}
          disabled={editing || !!dragState}
          data-board-drop-lane={folded && interactionReorderEnabled ? pendingLane ?? undefined : undefined}
          onClick={() => setExpanded(folded)}>
          {folded ? `${title} · ${countText}` : `Collapse ${title}`}
        </button>
      )}
      <header className="list-board-lane__header">
        <div>
          <h2 id={headingId} className="type-section-title">
            {title}
          </h2>
          <span
            className="list-board-lane__count type-metadata"
            data-done-month-count={laneKey === "done" ? doneMonthCompletionCount : undefined}
          >
            {limited ? `${countText} visible` : laneKey === "done" && doneMonthCompletionCount !== undefined
              ? `${doneMonthCompletionCount} completed this month`
              : `${lane.count} ${lane.count === 1 ? "task" : "tasks"}`}
          </span>
          {laneProgress ? (
            <div
              className="list-board-lane__progress"
              data-today-progress={laneKey === "today" ? "true" : undefined}
              data-week-progress={laneKey === "thisWeek" ? "true" : undefined}
              aria-label={`${laneProgress.done} of ${laneProgress.total} tasks done`}
            >
              <span className="list-board-lane__progress-track" aria-hidden="true">
                <span
                  className="list-board-lane__progress-fill"
                  style={{
                    width: `${laneProgress.total === 0
                      ? 0
                      : Math.min(100, Math.round((laneProgress.done / laneProgress.total) * 100))}%`,
                  }}
                />
              </span>
              <span className="list-board-lane__progress-label type-metadata">
                {laneProgress.done}/{laneProgress.total} Done
              </span>
            </div>
          ) : null}
        </div>
        <span className="list-board-lane__est type-metadata">
          Est: {formatEstimate(displayedLaneEstimateSeconds)}
        </span>
      </header>

      {pendingLane !== null && !aggregateView ? (
        <div className="list-board-lane__top-action" data-board-add-slot="top">
          {!createEditor ? (
            <button
              type="button"
              className="list-board-lane__add-task motion-interactive"
              onClick={() => onStartCreate(pendingLane, true)}
              disabled={!canStartCreate}
              aria-label={`Add task to top of ${title}`}
              data-board-add-task-top={pendingLane}
            >
              <span aria-hidden="true">+</span> Add to top
            </button>
          ) : (
            <span className="list-board-lane__add-placeholder type-metadata" aria-hidden="true">
              Adding task
            </span>
          )}
        </div>
      ) : (
        <div className="list-board-lane__reserved-action" aria-hidden="true" data-board-add-slot="reserved" />
      )}

      {habits}
      <div
        className="list-board-lane__tasks"
        role="list"
        aria-label={`${title} tasks`}
        data-board-drop-lane={interactionReorderEnabled ? pendingLane ?? undefined : undefined}
      >
        {createEditor?.insertAtTop ? (
          <InlineCreateEditor
            tags={createEditor.tags} onTagsChange={onCreateTagsChange}
            title={createEditor.title}
            est={createEditor.est}
            autoParseEstFromTitle={autoParseEstFromTitle}
            pending={editorMutationPending}
            resetOrdinal={createEditor.resetOrdinal}
            laneTitle={title}
            onChange={onCreateTitleChange}
            onEstChange={onCreateEstChange}
            onSubmit={onSubmitCreate}
            onCancel={onCancelEditor}
          />
        ) : null}
        {showLeadingPlaceholder ? <DropPlaceholder height={dragState?.sourceHeight} /> : null}
        {lane.tasks.length > 0 ? (
          visibleTasks.map((task, taskOrdinalIndex) => {
            const group = boardTaskSubgroup(task);
            const precedingGroup = taskOrdinalIndex > 0
              ? boardTaskSubgroup(visibleTasks[taskOrdinalIndex - 1])
              : null;
            const subgroupHeading = pendingLane !== null && group !== "ordinary"
              && group !== precedingGroup
              ? group === "recurring"
                ? "Recurring tasks"
                : scheduledGroupHeading(scheduledGroupCount, pendingLane)
              : null;
            const doneHeading = pendingLane === null ? doneFirstRow.get(task.id) : undefined;
            const reorderable = pendingLane !== null
              && presentationReorderEnabled
              && isManualReorderTask(task);
            const actionsEnabled = reorderable
              && interactionReorderEnabled
              && mutationPendingTaskId === null
              && pendingLane !== null;
            const pendingLaneIndex = pendingLane === null ? -1 : PENDING_LANES.indexOf(pendingLane);
            const laneLeft = pendingLaneIndex > 0 ? PENDING_LANES[pendingLaneIndex - 1] : undefined;
            const laneRight = pendingLaneIndex >= 0 && pendingLaneIndex < PENDING_LANES.length - 1
              ? PENDING_LANES[pendingLaneIndex + 1]
              : undefined;
            const onMoveLaneLeft = actionsEnabled && laneLeft && pendingLane
              ? () => onMoveAcrossLane(task, pendingLane, laneLeft)
              : undefined;
            const onMoveLaneRight = actionsEnabled && laneRight && pendingLane
              ? () => onMoveAcrossLane(task, pendingLane, laneRight)
              : undefined;
            const titleEditor = editorState?.kind === "edit" && editorState.taskId === task.id
              ? {
                  value: sharedTitle.text,
                  pending: editorMutationPending || sharedTitle.busy,
                  ready: sharedTitle.ready,
                  conflict: sharedTitle.conflict,
                  error: sharedTitle.error,
                  saved: sharedTitle.saved,
                  onKeep: sharedTitle.keep,
                  onRefresh: sharedTitle.refresh,
                  onChange: onEditTitleChange,
                  onSubmit: onSubmitTitleEdit,
                  onCancel: onCancelEditor,
                }
              : undefined;
            const metricEditor = editorState?.kind === "metric" && editorState.taskId === task.id
              ? {
                  metric: editorState.metric,
                  value: sharedMetric.text,
                  pending: editorMutationPending || sharedMetric.busy,
                  ready: sharedMetric.ready,
                  conflict: sharedMetric.conflict,
                  error: sharedMetric.error,
                  onKeep: sharedMetric.keep,
                  onRefresh: sharedMetric.refresh,
                  onChange: onMetricValueChange,
                  onSubmit: onSubmitMetricEdit,
                  onCancel: onCancelEditor,
                }
              : undefined;
            const liveState = liveStateForTask(timerPayload, task.id);
            const isLiveTask = liveState !== null && liveState !== "idle";
            const liveMetricEditable = liveState === "paused" || liveState === "overtime_paused";
            const canEditMetric = canStartTaskEditor && (!isLiveTask || liveMetricEditable);
            const canEditSchedule = canStartScheduleEditor && task.completedAt === null && !isLiveTask;
            const canUseTaskMenu = canStartTaskEditor && !isLiveTask;
            const canChangeList = canUseTaskMenu
              && pendingLane !== null
              && task.completedAt === null
              && canChangeListTask(task);
            const canToggleNotes = Boolean(noteControls)
              && (noteControls?.taskId === task.id || Boolean(noteControls?.canOpen));
            const canToggleSubtasks = Boolean(subtaskControls)
              && (subtaskControls?.panel?.taskId === task.id || Boolean(subtaskControls?.canOpen));
            const taskActions = canToggleSubtasks
              || canToggleNotes
              || onMoveLaneLeft
              || onMoveLaneRight
              || canUseTaskMenu
              || canEditSchedule
              ? {
                  onSubtasks: canToggleSubtasks ? () => subtaskControls?.onToggle(task) : undefined,
                  onNotes: canToggleNotes ? () => noteControls?.onToggle(task) : undefined,
                  onMoveLaneLeft,
                  onMoveLaneRight,
                  onSchedule: canEditSchedule ? () => onStartScheduleEdit(task) : undefined,
                  onRemoveSchedule: canEditSchedule && canQuickRemoveSchedule(task)
                    ? () => onQuickRemoveSchedule(task) : undefined,
                  onRemoveRecurring: canEditSchedule && Boolean(task.recurrenceRuleId)
                    ? () => onRemoveRecurring(task) : undefined,
                  onChangeList: canChangeList ? () => onChangeListTask(task) : undefined,
                  onDuplicate: canUseTaskMenu ? () => onDuplicateTask(task) : undefined,
                  onDelete: canUseTaskMenu ? () => onDeleteTask(task) : undefined,
                }
              : undefined;
            const noteExpanded = noteControls?.taskId === task.id;
            const taskSubtaskPanel = subtaskControls?.panel?.taskId === task.id
              ? subtaskControls.panel
              : null;
            const subtaskModel = taskSubtaskPanel
              ? {
                  expanded: true,
                  loading: taskSubtaskPanel.loading,
                  error: taskSubtaskPanel.error,
                  mutable: Boolean(taskSubtaskPanel.snapshot?.mutable),
                  subtasks: taskSubtaskPanel.snapshot?.subtasks ?? [],
                  createValue: subtaskControls!.createDraft.text,
                  editor: taskSubtaskPanel.editor ? { ...taskSubtaskPanel.editor, value: subtaskControls!.editDraft.text } : null,
                  createDraft: subtaskControls!.createDraft,
                  editDraft: subtaskControls!.editDraft,
                  pending: taskSubtaskPanel.pending,
                }
              : undefined;
            const dragging = dragState?.taskId === task.id;
            const settling = settlingTaskId === task.id;
            const pending = mutationPendingTaskId === task.id
              || Boolean(titleEditor?.pending)
              || Boolean(metricEditor?.pending)
              || Boolean(taskSubtaskPanel?.pending);
            const placeholderBefore = laneDropTarget?.beforeTaskId === task.id;
            const placeholderAfter = laneDropTarget?.beforeTaskId === null
              && appendAfterId === task.id;

            return (
              <div key={task.id} className="list-board-task-slot">
                {doneHeading ? (
                  <h3
                    className="list-board-lane__subgroup-heading list-board-lane__done-heading type-metadata"
                    data-board-done-date={doneHeading.dayKey}
                    data-board-done-date-count={doneHeading.tasks.length}
                    aria-label={`${doneHeading.label}, ${doneHeading.tasks.length} ${doneHeading.tasks.length === 1 ? "task" : "tasks"}`}
                  >
                    <span className="list-board-lane__done-date">{doneHeading.label}</span>
                    <span className="list-board-lane__done-count">
                      {doneHeading.tasks.length} {doneHeading.tasks.length === 1 ? "task" : "tasks"}
                    </span>
                  </h3>
                ) : subgroupHeading ? (
                  <h3 className="list-board-lane__subgroup-heading type-metadata" data-board-task-subgroup={group}>
                    {subgroupHeading}
                  </h3>
                ) : null}
                {placeholderBefore ? <DropPlaceholder height={dragState?.sourceHeight} /> : null}
                <div
                  role="listitem"
                  className="list-board-task-drag-shell"
                  data-board-drag-task={task.id}
                  data-task-reorderable={reorderable ? "true" : "false"}
                  data-task-dragging={dragging ? "true" : "false"}
                  data-task-settling={settling ? "true" : "false"}
                  data-task-mutation-pending={pending ? "true" : "false"}
                  draggable={false}
                  tabIndex={reorderable && interactionReorderEnabled ? 0 : -1}
                  aria-describedby={reorderable && interactionReorderEnabled
                    ? "list-board-reorder-instructions"
                    : undefined}
                  onPointerDown={reorderable && interactionReorderEnabled && pendingLane !== null
                    ? (event) => onTaskPointerDown(task, pendingLane, event)
                    : undefined}
                  onKeyDown={reorderable && interactionReorderEnabled && pendingLane !== null
                    ? (event) => onTaskKeyDown(task, pendingLane, event)
                    : undefined}
                >
                  <TaskCard
                    onTagEditor={onTagEditor}
                    task={task}
                    historyEnabled={historyEnabled}
                    historyTimezone={displayTimezone}
                    aggregateView={aggregateView}
                    ordinal={taskOrdinalIndex + 1}
                    actions={taskActions}
                    interactionDisabled={deleteTargetId !== null}
                    deleteConfirmation={deleteTargetId === task.id ? {
                      pending: deletePending,
                      error: deleteError,
                      onCancel: onCancelDelete,
                      onConfirm: onConfirmDelete,
                    } : undefined}
                    onComplete={canStartTaskEditor && task.completedAt === null && !task.recurrenceRuleId
                      ? () => onCompleteTask(task)
                      : undefined}
                    onTitleEdit={canStartTaskEditor && !isLiveTask
                      ? () => onStartTitleEdit(task)
                      : undefined}
                    titleEditor={titleEditor}
                    onEstimateEdit={canEditMetric
                      ? () => onStartMetricEdit(task, "estimate", isLiveTask)
                      : undefined}
                    onTimeTakenEdit={canEditMetric
                      ? () => onStartMetricEdit(task, "time_taken", isLiveTask)
                      : undefined}
                    metricEditor={metricEditor}
                    onScheduleEdit={canEditSchedule ? () => onStartScheduleEdit(task) : undefined}
                    scheduleEditorHost={protectedTaskId === task.id ? scheduleEditorHost : null}
                    notes={noteControls ? {
                      expanded: Boolean(noteExpanded),
                      canExpand: noteExpanded ? true : noteControls.canOpen,
                      readOnly: false,
                      onToggleExpanded: () => noteControls.onToggle(task),
                      onMutationStatus: noteControls.onMutationStatus,
                      onRefreshBlocked: noteControls.onRefreshBlocked,
                    } : undefined}
                    subtasks={subtaskControls ? {
                      model: subtaskModel,
                      canExpand: taskSubtaskPanel ? !taskSubtaskPanel.pending : subtaskControls.canOpen,
                      onToggleExpanded: () => subtaskControls.onToggle(task),
                      onCreateValueChange: subtaskControls.onCreateValueChange,
                      onCreate: subtaskControls.onCreate,
                      onStartEdit: subtaskControls.onStartEdit,
                      onEditValueChange: subtaskControls.onEditValueChange,
                      onSaveEdit: subtaskControls.onSaveEdit,
                      onCancelEdit: subtaskControls.onCancelEdit,
                      onToggleCompleted: subtaskControls.onToggleCompleted,
                      onMove: subtaskControls.onMove,
                      onDelete: subtaskControls.onDelete,
                    } : undefined}
                    liveState={liveState}
                    hideTaskTimes={hideTaskTimes}
                  />
                </div>
                {placeholderAfter ? <DropPlaceholder height={dragState?.sourceHeight} /> : null}
              </div>
            );
          })
        ) : laneDropTarget ? null : (
          <div className="list-board-lane__empty type-metadata" data-board-empty={limited ? "filtered" : "clear"}>{limited ? "No matching tasks" : "All Clear"}</div>
        )}
        {showLaneEndPlaceholder ? <DropPlaceholder height={dragState?.sourceHeight} /> : null}
        {createEditor && !createEditor.insertAtTop ? (
          <InlineCreateEditor
            tags={createEditor.tags} onTagsChange={onCreateTagsChange}
            title={createEditor.title}
            est={createEditor.est}
            autoParseEstFromTitle={autoParseEstFromTitle}
            pending={editorMutationPending}
            resetOrdinal={createEditor.resetOrdinal}
            laneTitle={title}
            onChange={onCreateTitleChange}
            onEstChange={onCreateEstChange}
            onSubmit={onSubmitCreate}
            onCancel={onCancelEditor}
          />
        ) : null}
      </div>

      {pendingLane !== null && !aggregateView ? (
        <div className="list-board-lane__add-region" data-board-add-slot="bottom">
          {!createEditor ? (
            <button
              type="button"
              className="list-board-lane__add-task motion-interactive"
              onClick={() => onStartCreate(pendingLane, false)}
              disabled={!canStartCreate}
              aria-label={`Add task to ${title}`}
              data-board-add-task={pendingLane}
            >
              <span aria-hidden="true">+</span> Add task
            </button>
          ) : (
            <span className="list-board-lane__add-placeholder type-metadata" aria-hidden="true">
              Adding task
            </span>
          )}
        </div>
      ) : (
        <div
          className="list-board-lane__reserved-action list-board-lane__reserved-action--bottom"
          aria-hidden="true"
          data-board-add-slot="reserved"
        />
      )}

      {laneKey === "today" ? <BlitzEntryButton visuallyMuted={!hasActionableTodayPreview(unfilteredLane.tasks)} /> : null}
    </section>
  );
}

function fixtureOptions(snapshot: ListBoardSnapshot | undefined): ListBoardOption[] {
  if (!snapshot || snapshot.target.kind !== "list" || !snapshot.target.id) return [];
  return [{ id: snapshot.target.id, title: snapshot.target.title, color: snapshot.target.color }];
}

// Shared production read states: render the authoritative error or loading state,
// never a misleading empty task list while the native projection is unavailable.
export function BoardReadState({ error, errorRef }: { error: string | null; errorRef?: React.Ref<HTMLElement> }) {
  return error ? (
    <section ref={errorRef} tabIndex={-1} className="list-board list-board--message" data-list-board="error" role="alert">
      <strong className="type-section-title">List board could not be loaded.</strong>
      <span className="type-task-title">{error}</span>
    </section>
  ) : (
    <section className="list-board list-board--message" data-list-board="loading" role="status">
      <strong className="type-section-title">Loading your local planning board…</strong>
    </section>
  );
}

export function ListBoard({
  target,
  filters: savedFilters,
  onFiltersChange,
  searchFocusRequest = null,
  fixtureSnapshot,
  fixtureShowFilters = false,
  fixturePlanning,
  fixtureReorderState,
  onTargetChange,
}: ListBoardProps) {
  const [localFilters, setLocalFilters] = useState<BoardFilters>({});
  const filters = savedFilters ?? localFilters;
  const [tagEditors, setTagEditors] = useState(() => new Set<string>());
  const onTagEditor = useCallback((id: string, open: boolean) => {
    setTagEditors(current => {
      const next = new Set(current);
      if (open) next.add(id); else next.delete(id);
      return next;
    });
  }, []);
  const [searchReveal, setSearchReveal] = useState<string | null>(null);
  const planningFixture = fixtureSnapshot ? fixturePlanning : undefined;
  const [planningView, setPlanningView] = useState<"board" | "calendar" | "matrix">(planningFixture?.initialView ?? "board");
  const detailView = planningView !== "board";
  const [capacity, setCapacity] = useState<CalendarCapacity>(planningFixture?.capacity ?? { working:false, weekdays:false, from:"09:00", to:"17:00" });
  const dayMinutes = capacity.working && capacity.from && capacity.to && capacity.from < capacity.to
    ? minuteOfDay(capacity.to) - minuteOfDay(capacity.from) : 480;
  const [calendarTask, setCalendarTask] = useState<string | null>(null);
  const calendarTrigger = useRef<HTMLElement | null>(null);
  const closeCalendarTask = () => {
    setCalendarTask(null);
    calendarTrigger.current?.focus({ preventScroll: true });
  };
  const [routinesOpen, setRoutinesOpen] = useState(false);
  const routinesTrigger = useRef<HTMLButtonElement>(null);
  const [snapshot, setSnapshot] = useState<ListBoardSnapshot | null>(fixtureSnapshot ?? null);
  const [searchFocusOutcome, setSearchFocusOutcome] = useState<{ request: BoardTaskFocusRequest; message: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mutationError, setMutationError] = useState<string | null>(null);
  const [mutationStatus, setMutationStatus] = useState<string>("");
  const [savedDrop, setSavedDrop] = useState<string | null>(null);
  const [mutationRefreshBlocked, setMutationRefreshBlocked] = useState(false);
  const [listOptions, setListOptions] = useState<ListBoardOption[]>(() => fixtureOptions(fixtureSnapshot));
  const [dragState, setDragState] = useState<DragState | null>(null);
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null);
  const [mutationPendingTaskId, setMutationPendingTaskId] = useState<string | null>(null);
  const [editorState, setEditorState] = useState<TaskEditorState | null>(null);
  const sharedTitle = useSharedTitleDraft(editorState?.kind === "edit" ? {
    taskId: editorState.taskId, listId: editorState.listId, saved: editorState.expectedTitle,
  } : null);
  const titleSaveInFlight = useRef(false);
  const metricSaveInFlight = useRef(false);
  const metricTask = editorState?.kind === "metric" ? [snapshot?.today, snapshot?.thisWeek, snapshot?.backlog, snapshot?.done].flatMap(lane => lane?.tasks ?? []).find(task => task.id === editorState.taskId && task.listId === editorState.listId) : undefined;
  const sharedMetric = useSharedTitleDraft(editorState?.kind === "metric" ? {
    taskId: editorState.taskId, listId: editorState.listId, metric: editorState.metric,
    saved: metricTask ? (editorState.metric === "estimate" ? estimateDraft(metricTask.estSeconds) : timeTakenDraft(metricTask.timeTakenSeconds)) : editorState.initialValue,
  } : null);
  const [editorMutationPending, setEditorMutationPending] = useState(false);
  const [scheduleEditorTaskId, setScheduleEditorTaskId] = useState<string | null>(null);
  const scheduleEditorHost = useInlineTaskEditorHost(scheduleEditorTaskId);
  const [notePanelTaskId, setNotePanelTaskId] = useState<string | null>(null);
  const [subtaskPanel, setSubtaskPanel] = useState<SubtaskPanelState | null>(null);
  const subtaskMutationRef = useRef(false);
  const draftPanel = !fixtureSnapshot && subtaskPanel?.snapshot?.mutable ? subtaskPanel : null;
  const draftChild = draftPanel?.snapshot?.subtasks.find(child => child.id === draftPanel?.editor?.id);
  const subtaskCreateDraft = useSharedTitleDraft(draftPanel ? { taskId: draftPanel.taskId, listId: draftPanel.listId, subtaskId: null, saved: "" } : null);
  const subtaskEditDraft = useSharedTitleDraft(draftPanel && draftChild ? { taskId: draftPanel.taskId, listId: draftPanel.listId, subtaskId: draftChild.id, saved: draftChild.title } : null);
  const committedSubtaskRefreshBlockedRef = useRef(false);
  const subtaskProjection = useSubtaskProjection({
    taskId: subtaskPanel?.taskId, listId: subtaskPanel?.listId,
    enabled: !fixtureSnapshot && Boolean(subtaskPanel) && !mutationRefreshBlocked,
    onLoad: () => setSubtaskPanel(current => current ? { ...current, loading: true } : current),
    onSnapshot: payload => {
      if (committedSubtaskRefreshBlockedRef.current) return;
      setSubtaskPanel(current => current?.taskId === payload.taskId && current.listId === payload.listId
        ? { ...current, loading: false, snapshot: payload, error: null } : current);
    },
    onError: failure => {
      if (committedSubtaskRefreshBlockedRef.current) return;
      setSubtaskPanel(current => current
        ? { ...current, loading: false, error: formatInvokeError(failure) } : current);
    },
  });
  const [changeListState, setChangeListState] = useState<ChangeListState | null>(null);
  const [changeListPending, setChangeListPending] = useState(false);
  const [changeListError, setChangeListError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ListBoardTask | null>(null);
  const [deletePending, setDeletePending] = useState(false);
  const deleteInFlightRef = useRef(false);
  const createInFlightRef = useRef(false);
  const duplicateInFlightRef = useRef(false);
  const removeRecurringInFlightRef = useRef(false);
  const quickRemoveScheduleInFlightRef = useRef(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [settlingTaskId, setSettlingTaskId] = useState<string | null>(null);
  const [timerPayload, setTimerPayload] = useState<TimerSessionPayload | null>(null);
  const committedTimerRef = useRef<TimerSessionPayload | null>(null);
  useLayoutEffect(() => { committedTimerRef.current = timerPayload; }, [timerPayload]);
  const [timerProjectionError, setTimerProjectionError] = useState<string | null>(null);
  const settleTimer = useRef<number | null>(null);
  const externalRefreshRevisionRef = useRef(0);
  // Fence readbacks when a different board target commits, before passive
  // effect cleanup. Old post-write responses must never paint a new target.
  const committedTargetKeyRef = useRef(target.kind === "list" ? `list:${target.id}` : "all");
  const targetEpochRef = useRef(0);
  const projectionTargetKeyRef = useRef<string | null>(null);
  useLayoutEffect(() => {
    const committedKey = target.kind === "list" ? `list:${target.id}` : "all";
    if (committedTargetKeyRef.current !== committedKey) {
      committedTargetKeyRef.current = committedKey;
      targetEpochRef.current += 1;
      subtaskMutationRef.current = false;
      projectionTargetKeyRef.current = null;
      ++externalRefreshRevisionRef.current;
    }
  }, [target.kind, target.kind === "list" ? target.id : null]);
  const planningError = usePlanningClock(
    fixtureSnapshot ? null : snapshot, target, externalRefreshRevisionRef,
    mutationPendingTaskId !== null || editorMutationPending || changeListPending || deletePending,
    setSnapshot,
  );
  const pointerDragCleanup = useRef<(() => void) | null>(null);
  // React pending state may not render between rapid keyboard/pointer requests.
  // A saved move/reorder must own admission through authoritative readback.
  const boardReorderInFlightRef = useRef(false);
  const pointerDropInFlightRef = useRef(false);
  const pointerDragEpochRef = useRef(0);
  const preferences = usePreferenceSettingsProjection(Boolean(fixtureSnapshot));
  const hideTaskTimes = preferences.snapshot?.general.hideTaskTimes ?? false;
  const autoParseEstFromTitle = preferences.snapshot?.general.autoParseEstFromTitle ?? false;

  useEffect(() => () => {
    if (settleTimer.current !== null) window.clearTimeout(settleTimer.current);
    pointerDragEpochRef.current++;
    pointerDragCleanup.current?.();
  }, []);

  useEffect(() => {
    // An external snapshot cancels an active drag. Our own committed readback
    // must retain the preview until the replacement DOM is committed below.
    if (pointerDropInFlightRef.current) return;
    pointerDragCleanup.current?.();
    pointerDragCleanup.current = null;
  }, [snapshot]);

  useEffect(() => {
    pointerDragEpochRef.current++;
    pointerDropInFlightRef.current = false;
    pointerDragCleanup.current?.();
    pointerDragCleanup.current = null;
  }, [target.kind, target.kind === "list" ? target.id : null, editorState,
    scheduleEditorTaskId, notePanelTaskId, subtaskPanel, changeListState, deleteTarget, mutationRefreshBlocked]);

  useEffect(() => {
    if (fixtureSnapshot) {
      projectionTargetKeyRef.current = target.kind === "list" ? `list:${target.id}` : "all";
      setSnapshot(fixtureSnapshot);
      setError(null);
      setMutationError(null);
      setMutationStatus("");
      setMutationRefreshBlocked(false);
      setEditorState(null);
      setEditorMutationPending(false);
      setScheduleEditorTaskId(null);
      setNotePanelTaskId(null);
      committedSubtaskRefreshBlockedRef.current = false;
      setSubtaskPanel(null);
      setChangeListState(null);
      setChangeListPending(false);
      setChangeListError(null);
      setDeleteTarget(null);
      setDeletePending(false);
      setDeleteError(null);
      setListOptions(fixtureOptions(fixtureSnapshot));
      return;
    }

    let disposed = false;
    setSearchReveal(null);
    setSavedDrop(null);
    setSnapshot(null);
    setError(null);
    setMutationError(null);
    setMutationStatus("");
    setMutationRefreshBlocked(false);
    setEditorState(null);
    setEditorMutationPending(false);
    setScheduleEditorTaskId(null);
    setNotePanelTaskId(null);
    committedSubtaskRefreshBlockedRef.current = false;
    setSubtaskPanel(null);
    setChangeListState(null);
    setChangeListPending(false);
    setChangeListError(null);
    setDeleteTarget(null);
    setDeletePending(false);
    setDeleteError(null);
    // A cross-window invalidation may start a newer read before this initial
    // request settles. Share its revision clock so an old initial snapshot
    // cannot overwrite the fresher externally refreshed board.
    const initialRevision = externalRefreshRevisionRef.current;
    void getListBoardSnapshot(target)
      .then((payload) => {
        if (!disposed && initialRevision === externalRefreshRevisionRef.current) {
          projectionTargetKeyRef.current = target.kind === "list" ? `list:${target.id}` : "all";
          setSnapshot(payload);
          setError(null);
        }
      })
      .catch((failure: unknown) => {
        if (!disposed && initialRevision === externalRefreshRevisionRef.current) {
          projectionTargetKeyRef.current = target.kind === "list" ? `list:${target.id}` : "all";
          setSnapshot(null);
          setError(formatInvokeError(failure));
        }
      });

    return () => {
      disposed = true;
    };
  }, [fixtureSnapshot, target.kind, target.kind === "list" ? target.id : null]);

  useEffect(() => {
    if (fixtureSnapshot) return;

    let disposed = false;
    let stopListening: (() => void) | undefined;
    void listenForBoardInvalidation(() => {
      const revision = externalRefreshRevisionRef.current + 1;
      externalRefreshRevisionRef.current = revision;
      const refreshTarget = target;
      void getListBoardSnapshot(refreshTarget)
        .then((payload) => {
          if (!disposed && revision === externalRefreshRevisionRef.current) {
            projectionTargetKeyRef.current = refreshTarget.kind === "list" ? `list:${refreshTarget.id}` : "all";
            setSnapshot(payload);
            setError(null);
          }
        })
        .catch((failure: unknown) => {
          if (!disposed && revision === externalRefreshRevisionRef.current) {
            if (projectionTargetKeyRef.current === null) {
              projectionTargetKeyRef.current = refreshTarget.kind === "list" ? `list:${refreshTarget.id}` : "all";
              setError(formatInvokeError(failure));
            }
            setMutationError(`The board changed, but this view could not refresh. ${formatInvokeError(failure)}`);
          }
        });
    })
      .then((unlisten) => {
        if (disposed) unlisten();
        else stopListening = unlisten;
      })
      .catch((failure: unknown) => {
        if (!disposed) {
          setMutationError(`Cross-window board refresh could not start. ${formatInvokeError(failure)}`);
        }
      });

    return () => {
      disposed = true;
      externalRefreshRevisionRef.current += 1;
      stopListening?.();
    };
  }, [fixtureSnapshot, target.kind, target.kind === "list" ? target.id : null]);

  useEffect(() => {
    if (fixtureSnapshot) {
      setTimerPayload(null);
      setTimerProjectionError(null);
      return;
    }

    let disposed = false;
    let stopListening: (() => void) | undefined;
    setTimerPayload(null);
    setTimerProjectionError(null);
    void connectTimerSessionProjection((incoming) => {
      if (!disposed) {
        setTimerPayload((current) => applyTimerSessionProjection(current, incoming));
        setTimerProjectionError(null);
      }
    })
      .then((unlisten) => {
        if (disposed) {
          unlisten();
        } else {
          stopListening = unlisten;
        }
      })
      .catch((failure: unknown) => {
        if (!disposed) setTimerProjectionError(formatInvokeError(failure));
      });

    return () => {
      disposed = true;
      stopListening?.();
    };
  }, [fixtureSnapshot]);

  useEffect(() => {
    if (fixtureSnapshot) return;

    let disposed = false;
    void invoke<HomeSnapshot>("get_home_snapshot")
      .then((home) => {
        if (!disposed) {
          setListOptions(home.lists.map(({ id, title, color, iconAsset, iconId }) => ({ id, title, color, iconAsset, iconId })));
        }
      })
      .catch(() => {
        if (!disposed) setListOptions([]);
      });

    return () => {
      disposed = true;
    };
  }, [fixtureSnapshot]);

  const selectorOptions = useMemo(() => {
    const options = [...listOptions];
    if (
      snapshot?.target.kind === "list"
      && snapshot.target.id
      && !options.some((option) => option.id === snapshot.target.id)
    ) {
      options.push({ id: snapshot.target.id, title: snapshot.target.title, color: snapshot.target.color });
    }
    return options;
  }, [listOptions, snapshot]);

  const lanesRef = useRef<HTMLDivElement>(null);
  const boardHeadingRef = useRef<HTMLHeadingElement>(null);
  const boardErrorRef = useRef<HTMLElement>(null);
  const [compact, setCompact] = useState(false);
  const boardVisible = !!snapshot && !error;
  useLayoutEffect(() => {
    const lanes = lanesRef.current;
    if (!lanes || !boardVisible) return;
    const measure = () => setCompact(lanes.clientWidth < 960);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(lanes);
    return () => observer.disconnect();
  }, [boardVisible]);

  // Search navigation is a one-shot intent, independent of board mutations.
  const searchRequest = searchFocusRequest && searchFocusOutcome?.request !== searchFocusRequest
    && target.kind === "list" && target.id === searchFocusRequest.listId ? searchFocusRequest : null;
  const searchTargetKey = searchRequest ? `list:${searchRequest.listId}` : null;
  const searchProjectionReady = Boolean(searchRequest && snapshot
    && projectionTargetKeyRef.current === searchTargetKey);
  const searchTask = searchProjectionReady && snapshot && searchRequest
    && snapshot.target.kind === "list" && snapshot.target.id === searchRequest.listId
    ? LANES.flatMap(({ key }) => snapshot[key].tasks).find(task =>
      task.id === searchRequest.taskId && task.listId === searchRequest.listId)
    : undefined;
  useEffect(() => {
    if (!searchRequest || projectionTargetKeyRef.current !== searchTargetKey) return;
    if (detailView) {
      setPlanningView("board");
      setCalendarTask(null);
      return;
    }
    if (error) {
      boardErrorRef.current?.focus();
      setSearchFocusOutcome({ request: searchRequest, message: null });
      return;
    }
    if (!searchProjectionReady) return;
    const unavailable = () => {
      boardHeadingRef.current?.focus();
      setSearchFocusOutcome({
        request: searchRequest,
        message: "This task is no longer visible in this list. Return to Search and try again.",
      });
    };
    if (!searchTask) { unavailable(); return; }
    // Wait for live task controls to settle; if unavailable, focus the row.
    if (!fixtureSnapshot && timerPayload === null && !timerProjectionError) return;
    const row = Array.from(lanesRef.current?.querySelectorAll<HTMLElement>("[data-board-drag-task]") ?? [])
      .find(node => node.dataset.boardDragTask === searchRequest.taskId);
    if (!row || row.closest('[data-folded="true"]')) { unavailable(); return; }
    row.scrollIntoView({ block: "nearest", inline: "nearest" });
    const title = row.querySelector<HTMLButtonElement>('[data-task-title-control="open"]:not(:disabled)');
    (title ?? row).focus({ preventScroll: true });
    setSearchReveal(searchRequest.taskId);
    setSearchFocusOutcome({ request: searchRequest, message: null });
  }, [searchRequest, searchTargetKey, searchProjectionReady, searchTask, error,
    fixtureSnapshot, timerPayload, timerProjectionError, compact, detailView]);

  useEffect(() => {
    if (!scheduleEditorTaskId || !snapshot || projectionTargetKeyRef.current !== committedTargetKeyRef.current) return;
    if (LANES.some(({ key }) => snapshot[key].tasks.some(task => task.id === scheduleEditorTaskId))) return;
    setScheduleEditorTaskId(null);
    setMutationError("The scheduled task is no longer visible in this board. Reopen its current list before editing.");
  }, [scheduleEditorTaskId, snapshot]);

  const activeTaskId = timerPayload?.runtime.timer.task_id;
  const projection = useMemo(() => {
    if (!snapshot) return null;
    const tasks = boardInventory(snapshot);
    const tags = new Map<string, Tag>();
    for (const task of tasks) for (const tag of task.tags ?? []) tags.set(tag.id, tag);
    return { tags, ...selectBoardTasks(tasks, filters, snapshot.displayToday ?? "", activeTaskId, snapshot.weekStartsOn ?? 1) };
  }, [snapshot, filters, activeTaskId]);

  if (error) return <BoardReadState error={error} errorRef={boardErrorRef} />;

  if (!snapshot) return <BoardReadState error={null} />;

  // Keep the authoritative snapshot for mutations and Focus. Draft owners stay
  // mounted until they release the row, even when a saved edit removes a match.
  const protectedIds = new Set(tagEditors);
  for (const id of [editorState && editorState.kind !== "create" ? editorState.taskId : null,
    notePanelTaskId, subtaskPanel?.taskId, scheduleEditorTaskId, searchTask?.id, searchReveal,
    dragState?.taskId, mutationPendingTaskId, deleteTarget?.id]) {
    if (id) protectedIds.add(id);
  }
  const filteredLane = (key: LaneKey) => projection && filterCount(filters)
    ? visibleLane(snapshot[key], projection.matches, protectedIds) : snapshot[key];
  const aggregateView = snapshot.target.kind === "all_lists";
  const selectedTarget = aggregateView ? ALL_LISTS_VALUE : snapshot.target.id ?? ALL_LISTS_VALUE;
  const interactionBoardEnabled = !fixtureSnapshot
    && !mutationRefreshBlocked
    && (
      (target.kind === "list"
        && snapshot.target.kind === "list"
        && snapshot.target.id === target.id)
      || (target.kind === "all" && snapshot.target.kind === "all_lists")
    );
  const interactionIdle = interactionBoardEnabled
    && mutationPendingTaskId === null
    && editorState === null
    && !editorMutationPending
    && scheduleEditorTaskId === null
    && notePanelTaskId === null
    && subtaskPanel === null
    && changeListState === null
    && deleteTarget === null;
  const interactionReorderEnabled = !detailView && interactionIdle
    && tagEditors.size === 0
    && target.kind === "list"
    && snapshot.target.kind === "list";
  const canStartCreate = interactionIdle
    && target.kind === "list"
    && snapshot.target.kind === "list";
  const canStartTaskEditor = interactionIdle
    && timerPayload !== null
    && timerProjectionError === null;
  const canStartScheduleEditor = interactionIdle
    && timerPayload !== null
    && timerProjectionError === null;
  const canOpenNotes = !fixtureSnapshot
    && !mutationRefreshBlocked
    && mutationPendingTaskId === null
    && editorState === null
    && !editorMutationPending
    && scheduleEditorTaskId === null
    && notePanelTaskId === null
    && subtaskPanel === null
    && changeListState === null
    && deleteTarget === null;
  const canOpenSubtasks = !fixtureSnapshot
    && !mutationRefreshBlocked
    && mutationPendingTaskId === null
    && editorState === null
    && !editorMutationPending
    && scheduleEditorTaskId === null
    && notePanelTaskId === null
    && subtaskPanel === null
    && changeListState === null
    && deleteTarget === null;
  const presentationReorderEnabled = interactionReorderEnabled || fixtureReorderState !== undefined;
  const displayedDragState = fixtureReorderState?.draggingTaskId && fixtureReorderState.sourceLane
    ? {
        taskId: fixtureReorderState.draggingTaskId,
        sourceLane: fixtureReorderState.sourceLane,
        sourceHeight: 72,
      }
    : dragState;
  const displayedDropTarget = fixtureReorderState?.dropLane
    ? {
        lane: fixtureReorderState.dropLane,
        beforeTaskId: fixtureReorderState.beforeTaskId ?? null,
      }
    : dropTarget;
  const displayedSettlingTaskId = fixtureReorderState?.settlingTaskId ?? settlingTaskId;

  const findTask = (taskId: string): ListBoardTask | null => {
    for (const { key } of LANES) {
      const task = snapshot[key].tasks.find((candidate) => candidate.id === taskId);
      if (task) return task;
    }
    return null;
  };
  const scheduleEditorTask = scheduleEditorTaskId ? findTask(scheduleEditorTaskId) : null;
  const scheduleOriginEpoch = targetEpochRef.current;
  const todayDone = Math.max(0, snapshot.todayCompletionCount);
  const todayProgress = {
    done: todayDone,
    total: todayDone + Math.max(0, snapshot.today.count),
  };
  // Independent This Week lane: do not infer a historical Today-superset formula.
  const thisWeekDone = Math.max(0, snapshot.thisWeekCompletionCount);
  const thisWeekProgress = {
    done: thisWeekDone,
    total: thisWeekDone + Math.max(0, snapshot.thisWeek.count),
  };

  const markSettling = (taskId: string) => {
    setSettlingTaskId(taskId);
    if (settleTimer.current !== null) window.clearTimeout(settleTimer.current);
    settleTimer.current = window.setTimeout(() => {
      setSettlingTaskId(null);
      settleTimer.current = null;
    }, SETTLE_DURATION_MS);
  };

  const refreshAfterMutation = async (taskId: string) => {
    // Initial loads, cross-window invalidations, subtask readbacks and saved
    // mutations must use one revision clock. Otherwise a delayed older read
    // can repaint stale cards after a newer accepted board snapshot.
    const revision = ++externalRefreshRevisionRef.current;
    const payload = await getListBoardSnapshot(target);
    if (revision !== externalRefreshRevisionRef.current) {
      // A newer projection may have succeeded or failed; never acknowledge
      // an uncertain post-commit read as fresh and invite an unsafe retry.
      throw new Error("The board changed while confirming the saved task mutation. Reopen this board before making further changes.");
    }
    setSnapshot(payload);
    markSettling(taskId);
    return payload;
  };

  const handleCommittedRefreshFailure = (failure: unknown) => {
    setMutationRefreshBlocked(true);
    setMutationError(
      `Task change was saved, but the board could not refresh. ${formatInvokeError(failure)} Switch lists or reopen this board before making more task changes.`,
    );
  };

  const requestTaskChangeList = (task: ListBoardTask) => {
    if (mutationPendingTaskId || mutationRefreshBlocked) return;
    const destination = selectorOptions.find((option) => option.id !== task.listId);
    if (!destination) {
      setMutationStatus("");
      setMutationError("No other active list is available for this task.");
      return;
    }
    setMutationError(null);
    setMutationStatus("");
    setChangeListError(null);
    setChangeListState({
      task,
      targetListId: destination.id,
    });
  };

  const confirmTaskChangeList = async () => {
    if (!changeListState || changeListPending || mutationRefreshBlocked) return;
    const destination = selectorOptions.find(
      (option) => option.id === changeListState.targetListId && option.id !== changeListState.task.listId,
    );
    if (!destination) {
      setChangeListError("Choose another active list.");
      return;
    }

    const { task } = changeListState;
    setChangeListPending(true);
    setMutationPendingTaskId(task.id);
    setChangeListError(null);
    try {
      await changeListBoardTask({
        taskId: task.id,
        expectedListId: task.listId,
        targetListId: destination.id,
      });
      setMutationStatus(`Moved ${task.title} to ${destination.title}.`);
      setMutationError(null);
      setChangeListState(null);
      try {
        await refreshAfterMutation(task.id);
        setMutationRefreshBlocked(false);
      } catch (failure: unknown) {
        handleCommittedRefreshFailure(failure);
      }
    } catch (failure: unknown) {
      setChangeListError(formatInvokeError(failure));
    } finally {
      setChangeListPending(false);
      setMutationPendingTaskId(null);
    }
  };

  const duplicateTaskFromBoard = async (task: ListBoardTask) => {
    if (mutationPendingTaskId || mutationRefreshBlocked || duplicateInFlightRef.current) return;
    duplicateInFlightRef.current = true;
    setMutationPendingTaskId(task.id);
    setMutationError(null);
    setMutationStatus("");
    try {
      const duplicateTaskId = await duplicateListBoardTask({
        taskId: task.id,
        expectedListId: task.listId,
      });
      setMutationStatus(`Duplicated ${task.title}.`);
      try {
        await refreshAfterMutation(duplicateTaskId);
        setMutationRefreshBlocked(false);
      } catch (failure: unknown) {
        handleCommittedRefreshFailure(failure);
      }
    } catch (failure: unknown) {
      setMutationError(`Could not duplicate ${task.title}. ${formatInvokeError(failure)}`);
    } finally {
      duplicateInFlightRef.current = false;
      setMutationPendingTaskId(null);
    }
  };

  const handleCommittedSubtaskRefreshFailure = (failure: unknown) => {
    // Latch before React renders: an already in-flight successful detail read
    // must not clear the unsafe-retry error after the paired board read fails.
    committedSubtaskRefreshBlockedRef.current = true;
    setMutationRefreshBlocked(true);
    setMutationError(
      `Subtask change was saved, but authoritative task details could not refresh. ${formatInvokeError(failure)} Switch lists or reopen this board before making more task changes.`,
    );
    setSubtaskPanel((current) => current
      ? {
          ...current,
          loading: false,
          pending: false,
          error: "Subtasks changed, but this panel is stale. Reopen the board before editing again.",
        }
      : current);
  };

  const refreshSubtasksAndBoard = async (taskId: string, listId: string) => {
    const epoch = targetEpochRef.current;
    const revision = ++externalRefreshRevisionRef.current;
    const [, boardPayload] = await Promise.all([
      subtaskProjection.refresh(),
      getListBoardSnapshot(target),
    ]);
    if (epoch !== targetEpochRef.current) return;
    if (revision === externalRefreshRevisionRef.current) setSnapshot(boardPayload);
    setSubtaskPanel(current => current?.taskId === taskId && current.listId === listId
      ? { ...current, pending: false } : current);
    markSettling(taskId);
  };

  const restoreScheduleFocus = (taskId: string, targetKey: string) => {
    window.requestAnimationFrame(() => {
      if (targetKey !== committedTargetKeyRef.current) return;
      const row = Array.from(lanesRef.current?.querySelectorAll<HTMLElement>("[data-board-drag-task]") ?? [])
        .find(node => node.dataset.boardDragTask === taskId);
      const control = row?.querySelector<HTMLButtonElement>('[data-task-schedule-control="open"]:not(:disabled)')
        ?? row?.querySelector<HTMLButtonElement>('[data-task-title-control="open"]:not(:disabled)');
      (control ?? (row && !row.closest('[data-folded="true"]') ? row : boardHeadingRef.current))?.focus();
    });
  };

  const handleScheduleCommitted = async (
    taskId: string,
    message: string,
    warning?: string | null,
  ) => {
    const targetKey = committedTargetKeyRef.current;
    setMutationPendingTaskId(taskId);
    setScheduleEditorTaskId(null);
    setMutationStatus(message);
    setMutationError(warning
      ? `Recurrence change was saved, but immediate occurrence materialization failed. ${warning} Background recurrence processing will retry.`
      : null);
    try {
      await refreshAfterMutation(taskId);
      setMutationRefreshBlocked(false);
    } catch (failure: unknown) {
      handleCommittedRefreshFailure(failure);
    } finally {
      setMutationPendingTaskId(null);
      restoreScheduleFocus(taskId, targetKey);
    }
  };

  const handleQuickRemoveSchedule = async (task: ListBoardTask) => {
    if (
      !canStartScheduleEditor
      || !canQuickRemoveSchedule(task)
      || liveStateForTask(timerPayload, task.id) !== null
      || quickRemoveScheduleInFlightRef.current
    ) return;
    quickRemoveScheduleInFlightRef.current = true;
    setMutationPendingTaskId(task.id);
    setMutationError(null);
    setMutationStatus("");
    setDragState(null);
    setDropTarget(null);

    // Verify the identity, linked-child relation and visible date against a
    // fresh authoritative read. The persisted timezone remains untouched.
    let expectedSchedule;
    let expectedUpdatedAt;
    let expectedRecurrenceParentTaskId;
    try {
      const latest = await getTaskScheduleEditor(task.id, task.listId);
      expectedSchedule = expectedQuickRemoveSchedule(task, latest);
      if (!expectedSchedule || !latest.updatedAt) {
        throw new Error("This task schedule changed. Refresh the board before trying again.");
      }
      expectedUpdatedAt = latest.updatedAt;
      expectedRecurrenceParentTaskId = latest.recurrenceParentTaskId;
    } catch (failure: unknown) {
      setMutationError(formatInvokeError(failure));
      setMutationStatus("Could not verify the current schedule.");
      quickRemoveScheduleInFlightRef.current = false;
      setMutationPendingTaskId(null);
      return;
    }

    try {
      await quickClearTaskSchedule({
        taskId: task.id,
        listId: task.listId,
        expectedSchedule,
        expectedUpdatedAt,
        expectedRecurrenceParentTaskId,
      });
      await handleScheduleCommitted(task.id, "Removed schedule from task.");
    } catch (failure: unknown) {
      // The commit may already have happened if event delivery failed. Fail
      // closed rather than instructing the user to blindly repeat the write.
      setMutationRefreshBlocked(true);
      setMutationError(`Could not confirm schedule removal. ${formatInvokeError(failure)} Reopen the board before trying again.`);
      setMutationStatus("Schedule status requires refresh.");
    } finally {
      quickRemoveScheduleInFlightRef.current = false;
      setMutationPendingTaskId(null);
    }
  };

  const handleRemoveRecurring = async (task: ListBoardTask) => {
    if (
      !canStartScheduleEditor
      || !task.recurrenceRuleId
      || task.completedAt
      || liveStateForTask(timerPayload, task.id) !== null
      || removeRecurringInFlightRef.current
    ) return;
    removeRecurringInFlightRef.current = true;
    setMutationPendingTaskId(task.id);
    setMutationError(null);
    setMutationStatus("");
    setDragState(null);
    setDropTarget(null);

    // Read the authoritative expected-version token before attempting a
    // non-destructive parent detach; never infer it from the board card.
    let recurrence;
    try {
      const current = await getTaskScheduleEditor(task.id, task.listId);
      if (
        current.taskId !== task.id
        || current.listId !== task.listId
        || current.recurrenceParentTaskId !== null
        || !current.recurrence
        || current.recurrence.id !== task.recurrenceRuleId
        || !current.recurrence.updatedAt?.trim()
      ) {
        throw new Error("This recurring task changed. Refresh the board before trying again.");
      }
      recurrence = current.recurrence;
    } catch (failure: unknown) {
      setMutationError(formatInvokeError(failure));
      setMutationStatus("Could not load the current recurring rule.");
      removeRecurringInFlightRef.current = false;
      setMutationPendingTaskId(null);
      return;
    }

    try {
      const outcome = await removeTaskRecurrence({
        taskId: task.id,
        listId: task.listId,
        expectedRuleId: recurrence.id,
        expectedRuleUpdatedAt: recurrence.updatedAt,
        deleteExistingTasks: false,
      });
      await handleScheduleCommitted(
        task.id,
        `Stopped repeating ${task.title}; ${outcome.preservedExistingCount} existing occurrence${outcome.preservedExistingCount === 1 ? "" : "s"} kept.`,
      );
    } catch (failure: unknown) {
      // An IPC after-commit notification may fail; never encourage an unsafe
      // duplicate mutation without a fresh authoritative read.
      setMutationRefreshBlocked(true);
      setMutationError(`Could not confirm recurrence removal. ${formatInvokeError(failure)} Reopen the board before trying again.`);
      setMutationStatus("Recurrence status requires refresh.");
    } finally {
      removeRecurringInFlightRef.current = false;
      setMutationPendingTaskId(null);
    }
  };

  const commitDrop = async (
    taskId: string,
    sourceLane: PendingLaneKey,
    targetLane: PendingLaneKey,
    beforeTaskId: string | null,
  ) => {
    if (
      !interactionReorderEnabled
      || target.kind !== "list"
      || mutationPendingTaskId
      || mutationRefreshBlocked
      || boardReorderInFlightRef.current
    ) return "restored";
    const task = findTask(taskId);
    if (!task || !isManualReorderTask(task)) return "restored";

    if (sourceLane === targetLane && filterCount(filters)) {
      const shown = manualTasks(filteredLane(sourceLane));
      const index = taskIndex(shown, taskId);
      if (index < 0 || (shown[index + 1]?.id ?? null) === beforeTaskId) return "restored";
    }

    // Keep the lifted source collapsed and its target gap visible until
    // the authoritative refreshed snapshot is ready for a single handoff.
    boardReorderInFlightRef.current = true;
    setMutationPendingTaskId(taskId);
    setMutationError(null);

    const sameLane = sourceLane === targetLane;
    const successMessage = sameLane
      ? `Reordered ${task.title}.`
      : `Moved ${task.title} to ${LANES.find((lane) => lane.key === targetLane)?.title ?? "lane"}.`;

    try {
      if (sameLane) {
        await reorderListBoardTask({
          taskId,
          listId: target.id,
          sourceLane: LANE_TOKEN[sourceLane],
          beforeTaskId,
          expectedOrder: snapshot.orderVersion ?? [],
        });
      } else {
        await moveListBoardTask({
          taskId,
          listId: target.id,
          sourceLane: LANE_TOKEN[sourceLane],
          targetLane: LANE_TOKEN[targetLane],
          beforeTaskId,
          expectedOrder: snapshot.orderVersion ?? [],
        });
      }
    } catch (failure: unknown) {
      setMutationError(formatInvokeError(failure));
      setMutationStatus(`${sameLane ? "Could not reorder" : "Could not move"} ${task.title}.`);
      boardReorderInFlightRef.current = false;
      setMutationPendingTaskId(null);
      return "restored";
    }

    let refreshBlocked = false;
    try {
      const fresh = await refreshAfterMutation(taskId);
      const full = groupedBoardTasks(fresh[targetLane].tasks);
      const position = full.findIndex(item => item.id === taskId);
      setMutationStatus(position < 0 ? successMessage :
        `${successMessage} Position ${position + 1} of ${full.length} in the full lane.`);
      setMutationRefreshBlocked(false);
    } catch (failure: unknown) {
      // The write succeeded but placement is now uncertain. Keep the old
      // source card hidden and the target placeholder inert until reopening
      // the board; exposing the old lane would falsely invite a second move.
      refreshBlocked = true;
      setSavedDrop(taskId);
      handleCommittedRefreshFailure(failure);
    } finally {
      boardReorderInFlightRef.current = false;
      setMutationPendingTaskId(null);
    }
    return refreshBlocked ? "needs_refresh" : "settled";
  };

  const retrySavedDrop = async () => {
    if (!savedDrop || boardReorderInFlightRef.current) return;
    boardReorderInFlightRef.current = true;
    const epoch = targetEpochRef.current;
    try {
      await refreshAfterMutation(savedDrop);
      if (targetEpochRef.current !== epoch) return;
      setDragState(null);
      setDropTarget(null);
      setMutationError(null);
      setMutationStatus("Board refreshed.");
      setMutationRefreshBlocked(false);
      setSavedDrop(null);
    } catch (failure) {
      if (targetEpochRef.current === epoch) handleCommittedRefreshFailure(failure);
    } finally {
      boardReorderInFlightRef.current = false;
    }
  };

  const submitCreate = async () => {
    if (
      !interactionBoardEnabled
      || target.kind !== "list"
      || editorState?.kind !== "create"
      || editorMutationPending
      || mutationPendingTaskId
      || createInFlightRef.current
    ) return;
    const title = editorState.title.trim();
    if (!title) {
      setMutationError("Task title must not be empty.");
      setMutationStatus("Could not add task.");
      return;
    }

    const parsedEstimate = parseMetricDuration(editorState.est, "estimate");
    if (!parsedEstimate.ok) {
      setMutationError(parsedEstimate.message);
      setMutationStatus("Could not add task.");
      return;
    }
    const automaticEstimate = parsedEstimate.seconds === null && autoParseEstFromTitle
      ? parseEstimateSuffix(title)
      : null;
    const estSeconds = parsedEstimate.seconds ?? automaticEstimate?.seconds ?? null;
    const persistedTitle = automaticEstimate?.titleWithoutSuffix ?? title;

    createInFlightRef.current = true;
    setEditorMutationPending(true);
    setMutationError(null);
    let createdTaskId: string;
    try {
      createdTaskId = await createListBoardTask({
        listId: target.id,
        lane: LANE_TOKEN[editorState.lane],
        title: persistedTitle,
        tags: editorState.tags,
        estSeconds,
        // The source bottom form stays below the list while each new task
        // prepends. Reuse atomic rank allocation; never reorder existing IDs.
        insertAtTop: true,
      });
    } catch (failure: unknown) {
      setMutationError(formatInvokeError(failure));
      setMutationStatus(`Could not add ${persistedTitle}.`);
      createInFlightRef.current = false;
      setEditorMutationPending(false);
      return;
    }

    setMutationStatus(`Added ${persistedTitle} to the top.`);
    try {
      await refreshAfterMutation(createdTaskId);
      setMutationRefreshBlocked(false);
      // Keep the inline create owner for consecutive tasks, but always reset
      // both draft fields and return focus only after authoritative refresh.
      setEditorState((current) => current?.kind === "create"
        ? { ...current, title: "", est: "", tags: [], resetOrdinal: current.resetOrdinal + 1 }
        : current);
    } catch (failure: unknown) {
      setEditorState(null);
      handleCommittedRefreshFailure(failure);
    } finally {
      createInFlightRef.current = false;
      setEditorMutationPending(false);
    }
  };

  const submitTitleEdit = async () => {
    if (!interactionBoardEnabled || editorState?.kind !== "edit" || editorMutationPending
      || mutationPendingTaskId || titleSaveInFlight.current || !sharedTitle.ready || sharedTitle.conflict || sharedTitle.error) return;
    const title = sharedTitle.text.trim();
    if (!title) {
      setMutationError("Task title must not be empty.");
      setMutationStatus("Could not save task title.");
      return;
    }
    if (liveStateForTask(timerPayload, editorState.taskId) !== null) {
      setMutationError("Live task titles cannot be edited from the List Board.");
      setMutationStatus("Could not save task title.");
      return;
    }
    titleSaveInFlight.current = true;
    setEditorMutationPending(true);
    setMutationError(null);
    const targetEpoch = targetEpochRef.current;
    try {
      if (title === sharedTitle.saved) {
        if (await sharedTitle.discard() && targetEpoch === targetEpochRef.current) setEditorState(null);
        return;
      }
      const staged = await sharedTitle.prepareSave();
      if (!staged || targetEpoch !== targetEpochRef.current) return;
      const { request, committed } = staged;
      try {
        await updateListBoardTaskTitle({ ...request });
      } catch (failure: unknown) {
        if (targetEpoch === targetEpochRef.current) {
          setMutationError(formatInvokeError(failure));
          setMutationStatus("Could not save task title.");
          sharedTitle.refresh();
        }
        return;
      }
      committed();
      if (targetEpoch !== targetEpochRef.current) return;
      setEditorState(null);
      setMutationStatus("Renamed " + request.expectedTitle + " to " + title + ".");
      try {
        await refreshAfterMutation(request.taskId);
        setMutationRefreshBlocked(false);
      } catch (failure: unknown) {
        handleCommittedRefreshFailure(failure);
      }
    } finally {
      titleSaveInFlight.current = false;
      if (targetEpoch === targetEpochRef.current) setEditorMutationPending(false);
    }
  };

  const submitMetricEdit = async () => {
    if (!interactionBoardEnabled || editorState?.kind !== "metric" || editorMutationPending
      || mutationPendingTaskId || metricSaveInFlight.current || !sharedMetric.ready || sharedMetric.conflict || sharedMetric.error) return;
    const owner = editorState;
    const epoch = targetEpochRef.current;
    const parsed = parseMetricDuration(sharedMetric.text, owner.metric);
    if (!parsed.ok) {
      setMutationError(parsed.message);
      setMutationStatus("Could not save task metric.");
      return;
    }
    const taskId = owner.taskId;
    const metricLabel = owner.metric === "estimate" ? "EST" : "Time Taken";
    metricSaveInFlight.current = true;
    setEditorMutationPending(true);
    setMutationError(null);
    try {
      if (sharedMetric.text.trim() === sharedMetric.saved) {
        if (await sharedMetric.discard() && epoch === targetEpochRef.current) setEditorState(null);
        return;
      }
      const staged = await sharedMetric.prepareSave();
      if (!staged || epoch !== targetEpochRef.current) return;
      const base = metricBaseSeconds(staged.request.expectedTitle);
      const draftRevision = staged.request.draftRevision;
      const currentTimer = committedTimerRef.current;
      const liveState = liveStateForTask(currentTimer, taskId);
      const isLive = liveState !== null && liveState !== "idle";
      if (owner.live !== isLive || (owner.live && (!owner.sessionId
        || owner.sessionId !== currentTimer?.runtime.open_session_id
        || (liveState !== "paused" && liveState !== "overtime_paused")))) {
        throw new Error("The active session changed. Reopen the duration editor before saving.");
      }
      if (owner.metric === "estimate") {
        const request = { taskId, listId: owner.listId, expectedEstSeconds: base === null ? null : Number(base), estSeconds: parsed.seconds, draftRevision };
        if (owner.live && owner.sessionId) {
          const payload = await setPausedTimerEstimate({ ...request, sessionId: owner.sessionId });
          setTimerPayload(current => applyTimerSessionProjection(current, payload));
        } else await updateListBoardTaskEstimate({ ...request });
      } else {
        if (base === null || parsed.seconds === null) throw new Error("Time Taken must not be blank.");
        const request = { taskId, expectedTotalSeconds: base.toString(), totalSeconds: parsed.seconds, draftRevision };
        if (owner.live && owner.sessionId) {
          const payload = await setPausedTimerTimeTaken({ ...request, sessionId: owner.sessionId });
          setTimerPayload(current => applyTimerSessionProjection(current, payload));
        } else await updateListBoardTaskTimeTaken({ ...request, listId: owner.listId });
      }
      staged.committed();
      if (epoch !== targetEpochRef.current) return;
      setEditorState(null);
      setMutationStatus(`${metricLabel} saved.`);
      try {
        await refreshAfterMutation(taskId);
        setMutationRefreshBlocked(false);
      } catch (failure: unknown) {
        handleCommittedRefreshFailure(failure);
      }
    } catch (failure: unknown) {
      if (epoch === targetEpochRef.current) {
        setMutationError(formatInvokeError(failure));
        setMutationStatus(`Could not save ${metricLabel}.`);
        sharedMetric.refresh();
      }
    } finally {
      metricSaveInFlight.current = false;
      if (epoch === targetEpochRef.current) setEditorMutationPending(false);
    }
  };

  const completeTaskFromBoard = async (task: ListBoardTask) => {
    if (!canStartTaskEditor || mutationPendingTaskId || task.completedAt !== null) return;
    setMutationPendingTaskId(task.id);
    setMutationError(null);
    setMutationStatus("");
    try {
      const liveState = liveStateForTask(timerPayload, task.id);
      if (liveState !== null && liveState !== "idle") {
        const payload = await completeTimerTask(task.id, timerPayload);
        setTimerPayload((current) => applyTimerSessionProjection(current, payload));
      } else {
        await completeListBoardTask({ taskId: task.id, listId: task.listId });
      }
    } catch (failure: unknown) {
      setMutationError(formatInvokeError(failure));
      setMutationStatus(`Could not complete ${task.title}.`);
      setMutationPendingTaskId(null);
      return;
    }

    setMutationStatus(`Completed ${task.title}.`);
    try {
      await refreshAfterMutation(task.id);
      setMutationRefreshBlocked(false);
    } catch (failure: unknown) {
      handleCommittedRefreshFailure(failure);
    } finally {
      setMutationPendingTaskId(null);
    }
  };

  const requestTaskDelete = (task: ListBoardTask) => {
    if (!canStartTaskEditor || mutationPendingTaskId) return;
    const liveState = liveStateForTask(timerPayload, task.id);
    if (liveState !== null && liveState !== "idle") {
      setMutationError("Stop or complete the live task before permanently deleting it.");
      return;
    }
    setMutationError(null);
    setDeleteError(null);
    setDeleteTarget(task);
  };

  const confirmTaskDelete = async () => {
    if (!deleteTarget || deletePending || deleteInFlightRef.current) return;
    // React's pending state renders after the handler returns. Reserve this
    // authority synchronously so rapid Confirm activations cannot submit twice.
    deleteInFlightRef.current = true;
    const task = deleteTarget;
    setDeletePending(true);
    setDeleteError(null);
    setMutationPendingTaskId(task.id);
    try {
      await permanentlyDeleteListBoardTask({ taskId: task.id, listId: task.listId });
    } catch (failure: unknown) {
      setDeleteError(formatInvokeError(failure));
      deleteInFlightRef.current = false;
      setMutationPendingTaskId(null);
      setDeletePending(false);
      return;
    }

    setDeleteTarget(null);
    setDeletePending(false);
    setMutationStatus(`Permanently deleted ${task.title}.`);
    setMutationError(null);
    try {
      const payload = await getListBoardSnapshot(target);
      setSnapshot(payload);
      setMutationRefreshBlocked(false);
    } catch (failure: unknown) {
      handleCommittedRefreshFailure(failure);
    } finally {
      setMutationPendingTaskId(null);
      deleteInFlightRef.current = false;
    }
  };

  const toggleNotePanel = (task: ListBoardTask) => {
    if (notePanelTaskId === task.id) {
      setNotePanelTaskId(null);
      return;
    }
    if (!canOpenNotes) return;
    setDragState(null);
    setDropTarget(null);
    setMutationError(null);
    setMutationStatus("");
    setNotePanelTaskId(task.id);
  };

  const toggleSubtaskPanel = (task: ListBoardTask) => {
    if (subtaskPanel?.taskId === task.id) {
      if (!subtaskPanel.pending && !subtaskMutationRef.current) setSubtaskPanel(null);
      return;
    }
    if (!canOpenSubtasks) return;

    setDragState(null);
    setDropTarget(null);
    setMutationError(null);
    setSubtaskPanel({
      taskId: task.id,
      listId: task.listId,
      loading: true,
      snapshot: null,
      error: null,
      createValue: "",
      editor: null,
      pending: false,
    });

  };

  const beginSubtaskMutation = (): SubtaskPanelState | null => {
    if (
      !interactionBoardEnabled
      || committedSubtaskRefreshBlockedRef.current
      || subtaskMutationRef.current
      || !subtaskPanel
      || subtaskPanel.loading
      || subtaskPanel.error
      || !subtaskPanel.snapshot?.mutable
      || subtaskPanel.pending
      || !subtaskProjection.isCurrent(subtaskPanel.snapshot)
    ) return null;
    subtaskMutationRef.current = true;
    setSubtaskPanel((current) => current ? { ...current, pending: true } : current);
    setMutationError(null);
    return subtaskPanel;
  };

  const finishSubtaskCommit = async (
    panel: SubtaskPanelState,
    message: string,
  ) => {
    const epoch = targetEpochRef.current;
    setMutationStatus(message);
    try {
      await refreshSubtasksAndBoard(panel.taskId, panel.listId);
      if (epoch === targetEpochRef.current) setMutationRefreshBlocked(false);
    } catch (failure: unknown) {
      if (epoch === targetEpochRef.current) handleCommittedSubtaskRefreshFailure(failure);
    }
  };

  const failSubtaskMutation = (failure: unknown, message: string) => {
    setMutationError(formatInvokeError(failure));
    setMutationStatus(message);
    setSubtaskPanel((current) => current ? { ...current, pending: false } : current);
  };

  const cancelSubtaskEdit = async () => {
    if (!subtaskPanel?.editor) return;
    const owner = beginSubtaskMutation();
    if (!owner) return;
    const epoch = targetEpochRef.current;
    let discarded = false;
    try {
      discarded = await subtaskEditDraft.discard();
    } finally {
      if (epoch === targetEpochRef.current) {
        subtaskMutationRef.current = false;
        setSubtaskPanel(current => current && current.taskId === owner.taskId && current.listId === owner.listId
          ? { ...current, pending: false, editor: discarded && current.editor?.id === owner.editor?.id ? null : current.editor }
          : current);
      }
    }
  };

  const submitSubtaskCreate = async () => {
    if (!subtaskCreateDraft.ready || subtaskCreateDraft.conflict || subtaskCreateDraft.error) return;
    const title = subtaskCreateDraft.text.trim();
    if (!title) return;
    const panel = beginSubtaskMutation();
    if (!panel) return;
    const epoch = targetEpochRef.current;
    try {
      const staged = await subtaskCreateDraft.prepareSave();
      if (!staged || epoch !== targetEpochRef.current) return;
      await createListBoardSubtask({
        taskId: staged.request.taskId, listId: staged.request.listId,
        title: staged.request.title, draftRevision: staged.request.draftRevision,
      });
      staged.committed();
      if (epoch !== targetEpochRef.current) return;
      await finishSubtaskCommit(panel, `Added subtask ${title}.`);
    } catch (failure: unknown) {
      if (epoch === targetEpochRef.current) {
        failSubtaskMutation(failure, `Could not add ${title}.`);
        subtaskCreateDraft.refresh();
      }
    } finally {
      if (epoch === targetEpochRef.current) subtaskMutationRef.current = false;
      if (epoch === targetEpochRef.current) setSubtaskPanel(current => current?.taskId === panel.taskId && current.listId === panel.listId
        ? { ...current, pending: false } : current);
    }
  };

  const submitSubtaskTitleEdit = async () => {
    if (!subtaskPanel?.editor || !subtaskEditDraft.ready || subtaskEditDraft.conflict || subtaskEditDraft.error) return;
    const title = subtaskEditDraft.text.trim();
    if (!title) return;
    const panel = beginSubtaskMutation();
    if (!panel?.editor) return;
    const childId = panel.editor.id;
    const epoch = targetEpochRef.current;
    try {
      if (title === subtaskEditDraft.saved) {
        if (await subtaskEditDraft.discard() && epoch === targetEpochRef.current) {
          setSubtaskPanel(current => current?.taskId === panel.taskId && current.editor?.id === childId
            ? { ...current, editor: null } : current);
        }
        return;
      }
      const staged = await subtaskEditDraft.prepareSave();
      if (!staged || epoch !== targetEpochRef.current) return;
      await updateListBoardSubtaskTitle({ ...staged.request, subtaskId: childId });
      staged.committed();
      if (epoch !== targetEpochRef.current) return;
      setSubtaskPanel(current => current?.taskId === panel.taskId && current.editor?.id === childId
        ? { ...current, editor: null } : current);
      await finishSubtaskCommit(panel, `Renamed subtask to ${title}.`);
    } catch (failure: unknown) {
      if (epoch === targetEpochRef.current) {
        failSubtaskMutation(failure, "Could not rename subtask.");
        subtaskEditDraft.refresh();
      }
    } finally {
      if (epoch === targetEpochRef.current) subtaskMutationRef.current = false;
      if (epoch === targetEpochRef.current) setSubtaskPanel(current => current?.taskId === panel.taskId && current.listId === panel.listId
        ? { ...current, pending: false } : current);
    }
  };

  // A second event can arrive before React publishes pending. Reserve the
  // same owner as draft saves until both authoritative reads finish.
  const writeSubtask = async (
    subtask: BoardSubtask,
    write: (panel: SubtaskPanelState) => Promise<unknown>,
    success: string,
    rejected: string,
  ) => {
    if (!subtaskPanel || subtask.taskId !== subtaskPanel.taskId
      || !subtaskPanel.snapshot?.subtasks.some(child => child.id === subtask.id)) return;
    const panel = beginSubtaskMutation();
    if (!panel) return;
    const epoch = targetEpochRef.current;
    try {
      await write(panel);
      if (epoch === targetEpochRef.current) await finishSubtaskCommit(panel, success);
    } catch (failure: unknown) {
      if (epoch === targetEpochRef.current) failSubtaskMutation(failure, rejected);
    } finally {
      if (epoch === targetEpochRef.current) subtaskMutationRef.current = false;
    }
  };

  const toggleSubtaskCompleted = async (subtask: BoardSubtask) => {
    const completed = subtask.completedAt === null;
    return writeSubtask(subtask, panel => setListBoardSubtaskCompletion({
        subtaskId: subtask.id,
        taskId: panel.taskId,
        listId: panel.listId,
        expectedCompletedAt: subtask.completedAt,
        completed,
      }), `${completed ? "Completed" : "Reopened"} ${subtask.title}.`,
      `Could not ${completed ? "complete" : "reopen"} ${subtask.title}.`);
  };

  const moveSubtask = async (subtask: BoardSubtask, direction: SubtaskDirection) => {
    if (!subtaskPanel?.snapshot || subtask.taskId !== subtaskPanel.taskId) return;
    const expectedOrder = subtaskPanel.snapshot.subtasks.map((item) => item.id);
    const index = expectedOrder.indexOf(subtask.id);
    const targetIndex = direction === "up" ? index - 1 : index + 1;
    if (index < 0 || targetIndex < 0 || targetIndex >= expectedOrder.length) return;
    const orderedIds = [...expectedOrder];
    [orderedIds[index], orderedIds[targetIndex]] = [orderedIds[targetIndex], orderedIds[index]];
    return writeSubtask(subtask, panel => reorderListBoardSubtasks({
        taskId: panel.taskId,
        listId: panel.listId,
        expectedOrder,
        orderedIds,
      }), `Moved ${subtask.title} ${direction}.`,
      `Could not move ${subtask.title}.`);
  };

  const deleteSubtask = async (subtask: BoardSubtask) => {
    return writeSubtask(subtask, panel => deleteListBoardSubtask({
        subtaskId: subtask.id,
        taskId: panel.taskId,
        listId: panel.listId,
        expectedUpdatedAt: subtask.updatedAt,
      }), `Deleted subtask ${subtask.title}.`,
      `Could not delete ${subtask.title}.`);
  };

  const handleTaskPointerDown = (
    task: ListBoardTask,
    lane: PendingLaneKey,
    event: ReactPointerEvent<HTMLDivElement>,
  ) => {
    if (!event.isPrimary || event.button !== 0 || !interactionReorderEnabled || mutationPendingTaskId) return;
    pointerDragCleanup.current?.();
    const epoch = ++pointerDragEpochRef.current;
    pointerDragCleanup.current = beginBoardTaskPointerDrag({
      source: event.currentTarget, target: event.target, pointerId: event.pointerId,
      x: event.clientX, y: event.clientY, taskId: task.id, sourceLane: lane,
      onLift: (sourceHeight) => {
        setDragState({ taskId: task.id, sourceLane: lane, sourceHeight });
        setMutationError(null);
      },
      onTarget: setDropTarget,
      onFinish: (drop) => {
        if (!drop) {
          pointerDragCleanup.current = null;
          setDragState(null);
          setDropTarget(null);
          return;
        }
        // The helper retains the inert lifted preview while this promise is
        // pending. Release the source collapse only after commit+fresh board,
        // or on a rejected (uncommitted) move. A committed refresh failure
        // instead keeps the source hidden under the existing fail-closed gate.
        pointerDropInFlightRef.current = true;
        return commitDrop(task.id, lane, drop.lane, drop.beforeTaskId).then((result) => {
          if (pointerDragEpochRef.current !== epoch) return;
          // Promise settlement only means data is ready. Commit the real row's
          // unhide before the helper releases its imperative preview pixels.
          flushSync(() => {
            if (result !== "needs_refresh") {
              setDragState(null);
              setDropTarget(null);
            }
          });
          pointerDropInFlightRef.current = false;
          pointerDragCleanup.current = null;
          return result === "restored" ? "restored" as const : undefined;
        });
      },
    });
    if (pointerDragCleanup.current) event.preventDefault();
  };

  const handleMoveWithinLane = (
    task: ListBoardTask,
    lane: PendingLaneKey,
    direction: WithinLaneDirection,
  ) => {
    if (mutationPendingTaskId) return;
    const eligible = manualTasks(filteredLane(lane));
    const index = taskIndex(eligible, task.id);
    if (index < 0) return;

    if (direction === "up" && index > 0) {
      void commitDrop(task.id, lane, lane, eligible[index - 1].id);
      return;
    }
    if (direction === "down" && index < eligible.length - 1) {
      void commitDrop(task.id, lane, lane, eligible[index + 2]?.id ?? null);
    }
  };

  const handleMoveAcrossLane = (
    task: ListBoardTask,
    sourceLane: PendingLaneKey,
    targetLane: PendingLaneKey,
  ) => {
    if (mutationPendingTaskId || sourceLane === targetLane) return;
    void commitDrop(task.id, sourceLane, targetLane, null);
  };

  const handleTaskKeyDown = (
    task: ListBoardTask,
    lane: PendingLaneKey,
    event: ReactKeyboardEvent<HTMLDivElement>,
  ) => {
    if (!event.altKey || mutationPendingTaskId) return;
    const eligible = manualTasks(filteredLane(lane));
    const index = taskIndex(eligible, task.id);
    if (index < 0) return;

    if (event.key === "ArrowUp" && index > 0) {
      event.preventDefault();
      handleMoveWithinLane(task, lane, "up");
      return;
    }
    if (event.key === "ArrowDown" && index < eligible.length - 1) {
      event.preventDefault();
      handleMoveWithinLane(task, lane, "down");
      return;
    }
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      const laneIndex = PENDING_LANES.indexOf(lane);
      const direction = event.key === "ArrowLeft" ? -1 : 1;
      const targetLane = PENDING_LANES[laneIndex + direction];
      if (!targetLane) return;
      event.preventDefault();
      void commitDrop(task.id, lane, targetLane, null);
    }
  };

  const noteControls: BoardNoteControls | undefined = fixtureSnapshot
    ? undefined
    : {
        taskId: notePanelTaskId,
        canOpen: canOpenNotes,
        onToggle: toggleNotePanel,
        onMutationStatus: (status, error) => {
          setMutationStatus(status);
          setMutationError(error);
        },
        onRefreshBlocked: (message) => {
          setMutationRefreshBlocked(true);
          setMutationError(message);
        },
      };

  const subtaskControls: BoardSubtaskControls | undefined = fixtureSnapshot
    ? undefined
    : {
        panel: subtaskPanel,
        createDraft: subtaskCreateDraft,
        editDraft: subtaskEditDraft,
        canOpen: canOpenSubtasks,
        onToggle: toggleSubtaskPanel,
        onCreateValueChange: value => {
          if (!subtaskMutationRef.current && !committedSubtaskRefreshBlockedRef.current) subtaskCreateDraft.change(value);
        },
        onCreate: () => void submitSubtaskCreate(),
        onStartEdit: (subtask) => {
          if (!subtaskPanel?.snapshot?.mutable || subtaskPanel.pending || subtaskMutationRef.current) return;
          setSubtaskPanel((current) => current
            ? {
                ...current,
                editor: { id: subtask.id, expectedTitle: subtask.title, value: subtask.title },
              }
            : current);
          setMutationError(null);
          setMutationStatus("");
        },
        onEditValueChange: value => {
          if (!subtaskMutationRef.current && !committedSubtaskRefreshBlockedRef.current) subtaskEditDraft.change(value);
        },
        onSaveEdit: () => void submitSubtaskTitleEdit(),
        onCancelEdit: () => void cancelSubtaskEdit(),
        onToggleCompleted: (subtask) => void toggleSubtaskCompleted(subtask),
        onMove: (subtask, direction) => void moveSubtask(subtask, direction),
        onDelete: (subtask) => void deleteSubtask(subtask),
      };

  return (
    <section
      className="list-board"
      data-list-board="main"
      data-planning-view={planningView}
      data-board-target={snapshot.target.kind}
      data-board-reorder-enabled={interactionReorderEnabled ? "true" : "false"}
      data-board-task-editor={editorState?.kind ?? "idle"}
      data-board-metric-editor={editorState?.kind === "metric" ? editorState.metric : "none"}
      data-board-schedule-editor={scheduleEditorTaskId ? "open" : "closed"}
      data-board-note-panel={notePanelTaskId ?? "closed"}
      data-board-subtask-panel={subtaskPanel?.taskId ?? "closed"}
      data-board-timer-projection={timerPayload ? "ready" : timerProjectionError ? "error" : "loading"}
      aria-labelledby="list-board-title"
      aria-describedby="list-board-description"
    >
      <p id="list-board-reorder-instructions" className="list-board__reorder-instructions">
        Reorder an unscheduled task with Alt plus Up or Down. Move it between Backlog, This Week, and Today with Alt plus Left or Right.
      </p>
      <div className="list-board__reorder-status" aria-live="polite" aria-atomic="true">
        {mutationStatus}
      </div>
      {searchFocusOutcome?.request === searchFocusRequest && searchFocusOutcome?.message ? (
        <div className="list-board__mutation-error type-metadata" role="status" data-search-task-feedback="true">
          {searchFocusOutcome.message}
        </div>
      ) : null}
      {mutationError ? (
        <div className="list-board__mutation-error type-metadata" role="alert">
          {mutationError}
          {savedDrop && <button type="button" onClick={() => void retrySavedDrop()}>Refresh board</button>}
        </div>
      ) : null}
      {planningError && <div className="list-board__mutation-error type-metadata" role="alert">{planningError}</div>}
      {timerProjectionError ? (
        <div className="list-board__mutation-error type-metadata" role="alert">
          Task editing is unavailable because live timer state could not be loaded. {timerProjectionError}
        </div>
      ) : null}

      <header className="list-board__header">
        <div className="list-board__identity">
          <span
            className="list-board__accent"
            aria-hidden="true"
            style={safeListAccent(snapshot.target.color)}
          />
          <div>
            <p className="list-board__eyebrow type-metadata">Planning</p>
            <h1 ref={boardHeadingRef} tabIndex={-1} id="list-board-title" className="list-board__title type-page-title">
              {snapshot.target.title}
            </h1>
          </div>
          <BoardListPicker
            selectedTarget={selectedTarget}
            options={selectorOptions}
            onTargetChange={onTargetChange}
            disabled={!onTargetChange
              || mutationPendingTaskId !== null
              || editorMutationPending
              || scheduleEditorTaskId !== null
              || notePanelTaskId !== null
              || subtaskPanel !== null
              || deleteTarget !== null}
          />
          {(!fixtureSnapshot || fixtureShowFilters) && projection && <BoardFilterPicker
            filters={filters} tags={projection.tags} counts={projection.counts}
            total={projection.total} matches={projection.matches.size}
            change={next => {
              setSearchReveal(null);
              (onFiltersChange ?? setLocalFilters)(next);
            }} />}
          {!fixtureSnapshot && <button type="button" className="routines-trigger motion-interactive"
            ref={routinesTrigger} aria-expanded={routinesOpen} aria-controls={routinesOpen ? "board-routines" : undefined}
            onClick={() => setRoutinesOpen(open => !open)}>Routines</button>}
          {!fixtureSnapshot && routinesOpen && (
            <div className="board-routines" id="board-routines">
              <RoutinesPanel displayTimezone={snapshot.displayTimezone}
                renderHabits={query => <HabitRoutines listId={null} displayTimezone={snapshot.displayTimezone} query={query} />}
                onClose={() => {
                  setRoutinesOpen(false);
                  routinesTrigger.current?.focus({ preventScroll: true });
                }} />
            </div>
          )}
        </div>

        <div className="list-board__controls">
          {(!fixtureSnapshot || planningFixture) && <div role="group" aria-label="Planning view" className="planning-switch">
            {(["board","matrix","calendar"] as const).map(view =>
              <button type="button" key={view} aria-pressed={planningView === view}
                disabled={(!interactionIdle && !planningFixture) || tagEditors.size > 0}
                onClick={() => { setPlanningView(view); setCalendarTask(null); }}>
                {view[0].toUpperCase() + view.slice(1)}
              </button>)}
          </div>}
          <p className="list-board__helper" id="list-board-description">
            {aggregateView
              ? "Tasks from your active lists, organized into one planning view."
              : "Plan this list across Backlog, This Week, Today, and Done."}
          </p>
        </div>
      </header>

      {planningView === "matrix" && <MatrixView key={snapshot.target.id ?? "all"} board={snapshot}
        fixtureSnapshot={planningFixture?.matrix}
        dayMinutes={dayMinutes} weekMinutes={dayMinutes * (capacity.weekdays ? 5 : 7)}
        tasks={boardInventory(snapshot).filter(t => projection?.matches.has(t.id))}
        onEdit={task => {
          if (!interactionIdle || tagEditors.size > 0) return;
          calendarTrigger.current = document.activeElement as HTMLElement | null;
          setCalendarTask(task.id);
        }} />}
      {planningView === "calendar" && <CalendarView key={snapshot.target.id ?? "all"} board={snapshot}
        fixture={planningFixture?.calendar}
        capacity={capacity} setCapacity={setCapacity}
        tasks={boardInventory(snapshot).filter(t => projection?.matches.has(t.id))}
        filtersActive={filterCount(filters) > 0}
        onWeekStartChange={async startsOn => {
          if (planningFixture) throw new Error("Read-only visual fixture cannot perform native writes.");
          await invoke("set_calendar_week", { expected: snapshot.weekStartsOn ?? 1, startsOn });
          await emitBoardInvalidated();
        }}
        onStart={async task => {
          if (planningFixture) throw new Error("Read-only visual fixture cannot start a native timer.");
          await startTimerTask(task.id, focusModeForTask(timerPayload?.runtime.timer.mode ?? null, task),
            { ...focusQueueAdmission(snapshot, task, false), calendarStart: true });
          await presentStartedTask();
        }}
        onEdit={task => {
          if (!interactionIdle || tagEditors.size > 0) return;
          calendarTrigger.current = document.activeElement as HTMLElement | null;
          setCalendarTask(task.id);
        }} />}
      <div ref={lanesRef} className="list-board__lanes" data-board-lane-count={LANES.length}
        hidden={detailView && !calendarTask} data-calendar-card={detailView || undefined}
        onKeyDown={e => {
          if (detailView && interactionIdle && !tagEditors.size && e.key === "Escape" && !e.defaultPrevented) {
            e.stopPropagation();
            closeCalendarTask();
          }
        }}>
        {detailView && calendarTask && <>
          <button type="button" autoFocus disabled={!interactionIdle || tagEditors.size > 0}
            onClick={closeCalendarTask}>Close task</button>
          {!findTask(calendarTask) && <span role="status">Task no longer in this view.</span>}
        </>}
        {LANES.filter(({ key }) => !detailView || snapshot[key].tasks.some(t => t.id === calendarTask)).map(({ key, title }) => (
          <BoardLane
            key={key}
            compactSide={!detailView && compact && (key === "backlog" || key === "done")}
            protectedTaskId={scheduleEditorTaskId}
            scheduleEditorHost={scheduleEditorHost}
            searchFocusTaskId={searchTask?.id}
            habits={!detailView && key === "today" && !fixtureSnapshot
              ? <TodayHabits listId={snapshot.target.id} displayTimezone={snapshot.displayTimezone} onStart={startHabitTimer} />
              : undefined}
            laneKey={key}
            lane={detailView ? visibleLane(snapshot[key], new Set([calendarTask ?? ""]), new Set()) : filteredLane(key)}
            unfilteredLane={snapshot[key]}
            onTagEditor={onTagEditor}
            title={title}
            displayTimezone={snapshot.displayTimezone}
            doneMonthCompletionCount={key === "done" ? snapshot.doneMonthCompletionCount : undefined}
            todayProgress={key === "today" ? todayProgress : undefined}
            thisWeekProgress={key === "thisWeek" ? thisWeekProgress : undefined}
            aggregateView={aggregateView}
            presentationReorderEnabled={!detailView && presentationReorderEnabled}
            interactionReorderEnabled={interactionReorderEnabled}
            canStartCreate={canStartCreate}
            canStartTaskEditor={canStartTaskEditor}
            canStartScheduleEditor={canStartScheduleEditor}
            canChangeListTask={(task) => selectorOptions.some((option) => option.id !== task.listId)}
            timerPayload={timerPayload}
            historyEnabled={!fixtureSnapshot}
            hideTaskTimes={hideTaskTimes}
            autoParseEstFromTitle={autoParseEstFromTitle}
            editorState={editorState}
            editorMutationPending={editorMutationPending}
            dragState={displayedDragState}
            dropTarget={displayedDropTarget}
            settlingTaskId={displayedSettlingTaskId}
            mutationPendingTaskId={mutationPendingTaskId}
            noteControls={noteControls}
            subtaskControls={subtaskControls}
            onTaskPointerDown={handleTaskPointerDown}
            onTaskKeyDown={handleTaskKeyDown}
            onMoveAcrossLane={handleMoveAcrossLane}
            onStartCreate={(lane, insertAtTop) => {
              if (!canStartCreate) return;
              setMutationError(null);
              setMutationStatus("");
              setEditorState({ kind: "create", lane, title: "", est: "", tags: [], insertAtTop, resetOrdinal: 0 });
            }}
            onCreateTitleChange={(value) => {
              setEditorState((current) => current?.kind === "create"
                ? { ...current, title: value }
                : current);
            }}
            onCreateTagsChange={(tags) => {
              setEditorState(current => current?.kind === "create" ? { ...current, tags } : current);
            }}
            onCreateEstChange={(value) => {
              setEditorState((current) => current?.kind === "create"
                ? { ...current, est: value }
                : current);
            }}
            onSubmitCreate={() => void submitCreate()}
            onCompleteTask={(task) => void completeTaskFromBoard(task)}
            onChangeListTask={requestTaskChangeList}
            onDuplicateTask={(task) => void duplicateTaskFromBoard(task)}
            onDeleteTask={requestTaskDelete}
            deleteTargetId={deleteTarget?.id ?? null}
            deletePending={deletePending}
            deleteError={deleteError}
            onCancelDelete={() => {
              if (deletePending || deleteInFlightRef.current) return;
              setDeleteTarget(null);
              setDeleteError(null);
            }}
            onConfirmDelete={() => void confirmTaskDelete()}
            onStartTitleEdit={(task) => {
              if (!canStartTaskEditor || liveStateForTask(timerPayload, task.id) !== null) return;
              setMutationError(null);
              setMutationStatus("");
              setEditorState({
                kind: "edit",
                taskId: task.id,
                listId: task.listId,
                expectedTitle: task.title,
                title: task.title,
              });
            }}
            sharedTitle={sharedTitle}
            sharedMetric={sharedMetric}
            onEditTitleChange={sharedTitle.change}
            onSubmitTitleEdit={() => void submitTitleEdit()}
            onStartMetricEdit={(task, metric, live) => {
              if (!canStartTaskEditor) return;
              const sessionId = live ? timerPayload?.runtime.open_session_id ?? null : null;
              if (live && !sessionId) return;
              const initialValue = metric === "estimate"
                ? estimateDraft(task.estSeconds)
                : timeTakenDraft(task.timeTakenSeconds);
              setMutationError(null);
              setMutationStatus("");
              setEditorState({
                kind: "metric",
                taskId: task.id,
                listId: task.listId,
                metric,
                value: initialValue,
                initialValue,
                expectedEstSeconds: task.estSeconds,
                expectedTimeTakenSeconds: task.timeTakenSeconds,
                live,
                sessionId,
              });
            }}
            onMetricValueChange={sharedMetric.change}
            onSubmitMetricEdit={() => void submitMetricEdit()}
            onQuickRemoveSchedule={(task) => void handleQuickRemoveSchedule(task)}
            onRemoveRecurring={(task) => void handleRemoveRecurring(task)}
            onStartScheduleEdit={(task) => {
              if (!canStartScheduleEditor || liveStateForTask(timerPayload, task.id) !== null) return;
              setMutationError(null);
              setMutationStatus("");
              setDragState(null);
              setDropTarget(null);
              setScheduleEditorTaskId(task.id);
            }}
            onCancelEditor={() => {
              if (editorMutationPending || titleSaveInFlight.current || metricSaveInFlight.current) return;
              if (editorState?.kind === "metric") {
                void sharedMetric.discard().then(discarded => {
                  if (discarded) setEditorState(current => current === editorState ? null : current);
                });
                return;
              }
              if (editorState?.kind === "edit") {
                void sharedTitle.discard().then(discarded => {
                  if (discarded) setEditorState(current => current === editorState ? null : current);
                });
                return;
              }
              setEditorState(null);
              setMutationError(null);
            }}
          />
        ))}
      </div>

      {changeListState ? (
        <TaskChangeListDialog
          taskTitle={changeListState.task.title}
          options={selectorOptions.filter((option) => option.id !== changeListState.task.listId)}
          selectedListId={changeListState.targetListId}
          pending={changeListPending}
          error={changeListError}
          onSelectedListChange={(targetListId) => {
            if (changeListPending) return;
            setChangeListState((current) => current ? { ...current, targetListId } : current);
            setChangeListError(null);
          }}
          onCancel={() => {
            if (changeListPending) return;
            setChangeListState(null);
            setChangeListError(null);
          }}
          onConfirm={() => void confirmTaskChangeList()}
        />
      ) : null}

      {scheduleEditorTask && scheduleEditorHost ? createPortal(
        <TaskScheduleDialog
          taskId={scheduleEditorTask.id}
          listId={scheduleEditorTask.listId}
          taskTitle={scheduleEditorTask.title}
          displayTimezone={snapshot.displayTimezone}
          presentation="inline"
          onClose={() => {
            setScheduleEditorTaskId(null);
            restoreScheduleFocus(scheduleEditorTask.id, committedTargetKeyRef.current);
          }}
          onCommitted={async (taskId, message, warning) => {
            if (scheduleOriginEpoch !== targetEpochRef.current) return;
            await handleScheduleCommitted(taskId, message, warning);
          }}
        />, scheduleEditorHost
      ) : null}
    </section>
  );
}
