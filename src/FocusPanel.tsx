import type { Tag } from "./tagDraft";
import { TaskTags, useQuickTags } from "./TaskTags";
import { TaskHistoryPopover } from "./TaskHistoryPopover";
import { formatTaskDuration as formatDuration } from "./taskDuration";
import { ActionIcon } from "./ActionIcon";
import { isEligibleTodayTask } from "./blitzEntryPresentation";
import { createPortal, flushSync } from "react-dom";
import { InlineTaskEditorMount, useInlineTaskEditorHost } from "./InlineTaskEditorMount";
import { invoke } from "@tauri-apps/api/core";
import { type PointerEvent as ReactPointerEvent, type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { formatDeadline, formatVisibleDate, formatVisibleTime } from "./dateTimeFormat";
import { focusOverdueAge } from "./focusOverdueAge";
import { usePlanningClock } from "./usePlanningClock";
import { listenForBoardInvalidation } from "./boardInvalidation";
import { formatInvokeError } from "./diagnosticApi";
import { focusTimerPresentation, focusTimerStateLabel } from "./focusTimerPresentation";
import { FocusLiveActions, focusModeForTask, type FocusAutomaticAdvanceState } from "./FocusLiveActions";
import type { FocusCompletionSuccessState } from "./FocusCompletionSuccess";
import { FocusLiveTitle } from "./FocusLiveTitle";
import { FocusLiveSubtasks } from "./FocusLiveSubtasks";
import { FocusQuickPreferences } from "./FocusQuickPreferences";
import { FocusTaskRowTitle } from "./FocusTaskRowTitle";
import { useFocusListCatalog } from "./useFocusListCatalog";
import {
  changeListBoardTask,
  completeListBoardTask,
  createListBoardTask,
  duplicateListBoardTask,
  getFocusBoardSnapshot,
  permanentlyDeleteListBoardTask,
  reorderListBoardTask,
  type ListBoardRequestTarget,
  type ListBoardSnapshot,
  type ListBoardTask,
} from "./listBoardApi";
import { Tooltip } from "./overlayPrimitives";
import { BoardListPicker } from "./BoardListPicker";
import { TaskChangeListDialog } from "./TaskChangeListDialog";
import { TaskDeleteConfirmDialog } from "./TaskDeleteConfirmDialog";
import { parseEstimateSuffix } from "./taskEstimateParser";
import { beginFocusTaskPointerDrag } from "./focusTaskPointerDrag";
import { usePreferenceSettingsProjection } from "./usePreferenceSettingsProjection";
import type { FocusListOption } from "./useFocusListCatalog";
import { TaskNotes } from "./TaskNotes";
import { focusBreakPresentation } from "./focusBreakPresentation";
import { focusHeaderEstimateSeconds } from "./focusBreakEstimate";
import { focusDoneBreakDayRange, type FocusDoneBreak } from "./focusDoneBreaks";
import { useFocusDoneBreaks } from "./useFocusDoneBreaks";
import { TaskScheduleDialog } from "./TaskScheduleDialog";
import {
  applyTimerSessionProjection,
  connectLiveTimerSessionProjection,
  pauseTimerForFocusHome,
  resumeTimerFromFocusHome,
  snapshotTimerSession,
  startTimerTask,
  switchTimerTask,
  focusQueueAdmission,
  type TimerSessionPayload,
} from "./timerSessionApi";
import { waitForPresentedFrame } from "./presentationFrame";
import "./focusPanel.css";

const ALL_LISTS_VALUE = "__all_lists__";

type FocusChangeListState = {
  task: ListBoardTask;
  targetListId: string;
};

export type FocusPanelProps = {
  fixtureBoard?: ListBoardSnapshot;
  fixtureLists?: FocusListOption[];
  fixtureTimer?: TimerSessionPayload | null;
  /** Deterministic visual-fixture rows, never real task or persisted-session writes. */
  fixtureDoneBreaks?: FocusDoneBreak[];
  /** Fixed calendar clock for the explicitly opted-in overdue visual fixture only. */
  fixtureOverdueNow?: Date;
  sharedTimerProjection?: {
    payload: TimerSessionPayload | null;
    settled: boolean;
  };
  target?: ListBoardRequestTarget;
  onTargetChange?: (target: ListBoardRequestTarget) => void;
  presentationActive?: boolean;
  onRequestCompact?: () => void;
  compactTransitionPending?: boolean;
  modeTransitionError?: string | null;
  shortcutStatus?: string | null;
  refreshKey?: number;
  onPresentationReady?: (payload: TimerSessionPayload | null) => void;
  onCompletionSuccess?: (state: FocusCompletionSuccessState) => void;
  /** Success is embedded in the active card without swallowing the Focus queue. */
  completionSuccessContent?: ReactNode;
};

type FocusTaskRowProps = {
  task: ListBoardTask;
  aggregateView: boolean;
  displayTimezone: string;
  nowForOverdueAge: Date;
  allowFixtureOverdueAge?: boolean;
  done?: boolean;
  scheduled?: boolean;
  suspended?: boolean;
  disabled: boolean;
  notesExpanded: boolean;
  subtasksExpanded: boolean;
  scheduleEditorHost?: HTMLDivElement | null;
  target: ListBoardRequestTarget;
  fixtureMode: boolean;
  canMakeLive: boolean;
  canMoveUp: boolean;
  canMoveDown: boolean;
  canReorder: boolean;
  onMakeLive: () => void;
  onPointerReorder: (event: ReactPointerEvent<HTMLElement>) => void;
  onKeyboardReorder: (direction: "up" | "down") => void;
  onComplete: () => void;
  onToggleSubtasks: () => void;
  onSubtasksExpandedChange: (expanded: boolean) => void;
  onToggleNotes: () => void;
  onSchedule: () => void;
  onChangeList: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onMutationStatus: (status: string, error: string | null) => void;
  onRefreshBlocked: (message: string) => void;
  hideTaskTimes: boolean;
};

function formatEstimate(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) return "—";
  const totalMinutes = Math.max(1, Math.ceil(totalSeconds / 60));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${minutes}min`;
  if (minutes === 0) return `${hours}hr`;
  return `${hours}hr ${minutes}min`;
}

function taskScheduleLabel(task: ListBoardTask): string | null {
  if (!task.scheduledLocalDate) return null;
  try {
    if (task.scheduledLocalTime) return formatVisibleTime(task.scheduledLocalTime);
    return formatVisibleDate(task.scheduledLocalDate);
  } catch {
    return task.scheduledLocalTime ?? task.scheduledLocalDate;
  }
}

function subtaskLabel(task: ListBoardTask): string | null {
  const total = task.subtaskTotalCount ?? 0;
  if (total <= 0) return null;
  return `${task.subtaskCompletedCount ?? 0}/${total} subtasks`;
}

function FocusTaskRow({
  task,
  aggregateView,
  displayTimezone,
  nowForOverdueAge,
  allowFixtureOverdueAge = false,
  done = false,
  scheduled = false,
  suspended = false,
  disabled,
  notesExpanded,
  subtasksExpanded,
  scheduleEditorHost,
  target,
  fixtureMode,
  canMakeLive,
  canMoveUp,
  canMoveDown,
  canReorder,
  onMakeLive,
  onPointerReorder,
  onKeyboardReorder,
  onComplete,
  onToggleSubtasks,
  onSubtasksExpandedChange,
  onToggleNotes,
  onSchedule,
  onChangeList,
  onDuplicate,
  onDelete,
  onMutationStatus,
  onRefreshBlocked,
  hideTaskTimes,
}: FocusTaskRowProps) {
  const [moreOpen, setMoreOpen] = useState(false);
  const [tagsOpen, setTagsOpen] = useState(false);
  const schedule = taskScheduleLabel(task);
  const deadlineLabel = formatDeadline(task.deadline);
  const ageDate = task.deadlineDisplayDate ?? (fixtureMode ? task.scheduledLocalDate : null);
  const overdueAge = task.isOverdue && (!fixtureMode || allowFixtureOverdueAge) && ageDate
    ? focusOverdueAge(ageDate, displayTimezone, nowForOverdueAge)
    : null;
  const ordinary = !done;

  const runMoreAction = (action: () => void) => {
    if (disabled) return;
    setMoreOpen(false);
    action();
  };

  return (
    <article
      className={`focus-panel__task-row${done ? " focus-panel__task-row--done" : ""}${task.isOverdue ? " focus-panel__task-row--overdue" : ""}`}
      data-focus-task-row={done ? "done" : scheduled ? "scheduled" : "remaining"}
      data-focus-break-suspended-work={suspended ? "true" : undefined}
      data-focus-overdue={task.isOverdue ? "true" : "false"}
      data-focus-task-times-hidden={hideTaskTimes ? "true" : "false"}
      data-focus-drag-task={ordinary && canReorder ? task.id : undefined}
      data-focus-reorderable={ordinary && canReorder ? "true" : "false"}
      data-task-id={task.id}
      tabIndex={ordinary && canReorder ? 0 : undefined}
      onPointerDown={ordinary && canReorder && !moreOpen ? onPointerReorder : undefined}
      onKeyDown={ordinary && canReorder && !moreOpen ? (event) => {
        if (
          event.target instanceof Element
          && event.target.closest("button, input, select, textarea, [contenteditable]")
        ) return;
        if (!event.altKey || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
        const direction = event.key === "ArrowUp" ? "up" : "down";
        if ((direction === "up" && !canMoveUp) || (direction === "down" && !canMoveDown)) return;
        event.preventDefault();
        onKeyboardReorder(direction);
      } : undefined}
    >
      <div className="focus-panel__task-row-mainline">
        <span className="focus-panel__task-completion-slot">
          {ordinary ? (
            <Tooltip content="Complete task" boundarySelector=".focus-panel__task-row">
              <button
                type="button"
                className="focus-panel__row-action focus-panel__row-action--complete motion-interactive"
                data-focus-row-action="complete"
                aria-label={`Complete task: ${task.title}`}
                disabled={disabled}
                onClick={onComplete}
              >
                <ActionIcon name="circle" />
              </button>
            </Tooltip>
          ) : (
            <span className="focus-panel__done-mark"><ActionIcon name="check" /></span>
          )}
        </span>

        <div className="focus-panel__task-main">
          <div className="focus-panel__task-title-row">
            <FocusTaskRowTitle title={task.title} />
            {aggregateView ? (
              <span
                className="focus-panel__list-chip"
                title={task.listTitle}
                style={task.listColor ? { borderColor: task.listColor } : undefined}
              >
                {task.listTitle}
              </span>
            ) : null}
          </div>
          <div className="focus-panel__task-meta type-metadata" data-deadline={deadlineLabel ? "true" : undefined}>
            {task.isOverdue ? (
              <span className="focus-panel__overdue" data-focus-overdue-age={overdueAge ?? "unknown"}>
                {overdueAge ?? "Overdue"}
              </span>
            ) : null}
            {schedule ? <span>{schedule}</span> : null}
            {deadlineLabel && <span title={deadlineLabel}>Deadline {deadlineLabel}</span>}
            {subtaskLabel(task) ? <span>{subtaskLabel(task)}</span> : null}
          </div>
        </div>

        {ordinary ? (
          <div
            className="focus-panel__row-action-slot"
            data-focus-row-action-slot="reserved"
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.stopPropagation();
                setMoreOpen(false);
              }
            }}
          >
            <div className="focus-panel__row-actions">
              <Tooltip content="Make live" boundarySelector=".focus-panel__task-row">
                <button
                  type="button"
                  className="focus-panel__row-action motion-interactive"
                  data-focus-row-action="make-live"
                  aria-label={`Make live: ${task.title}`}
                  disabled={disabled || !canMakeLive}
                  onClick={onMakeLive}
                >
                  <ActionIcon name="rocket" />
                </button>
              </Tooltip>
              <Tooltip content="Subtasks" boundarySelector=".focus-panel__task-row">
                <button
                  type="button"
                  className="focus-panel__row-action motion-interactive"
                  data-focus-row-action="subtasks"
                  aria-label={`Subtasks: ${task.title}`}
                  aria-expanded={subtasksExpanded}
                  disabled={disabled}
                  onClick={onToggleSubtasks}
                >
                  <ActionIcon name="list" />
                </button>
              </Tooltip>
              <Tooltip content="Notes" boundarySelector=".focus-panel__task-row">
                <button
                  type="button"
                  className="focus-panel__row-action motion-interactive"
                  data-focus-row-action="notes"
                  aria-label={`Notes: ${task.title}`}
                  aria-expanded={notesExpanded}
                  disabled={disabled}
                  onClick={onToggleNotes}
                >
                  <ActionIcon name="notes" />
                </button>
              </Tooltip>
              {!task.habitPeriod && <Tooltip content="More task actions" boundarySelector=".focus-panel__task-row">
                <button
                  type="button"
                  className="focus-panel__row-action motion-interactive"
                  data-focus-row-action="more"
                  aria-label={`More actions for ${task.title}`}
                  aria-expanded={moreOpen}
                  disabled={disabled}
                  onClick={() => setMoreOpen((open) => !open)}
                >
                  <ActionIcon name="more" />
                </button>
              </Tooltip>}
            </div>
            {moreOpen && !suspended ? (
              <div className="focus-panel__row-menu" role="menu" aria-label={`Actions for ${task.title}`}>
                <button type="button" role="menuitem" disabled={disabled} onClick={() => runMoreAction(onSchedule)}>
                  Schedule
                </button>
                {!fixtureMode && task.tags && <button type="button" role="menuitem" disabled={disabled}
                  onClick={() => runMoreAction(() => setTagsOpen(true))}>Tags</button>}
                <button type="button" role="menuitem" disabled={disabled} onClick={() => runMoreAction(onChangeList)}>
                  Change list
                </button>
                <button type="button" role="menuitem" disabled={disabled} onClick={() => runMoreAction(onDuplicate)}>
                  Duplicate
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="focus-panel__row-menu-delete"
                  disabled={disabled}
                  onClick={() => runMoreAction(onDelete)}
                >
                  Delete
                </button>
              </div>
            ) : null}
          </div>
        ) : (
          fixtureMode ? <span className="focus-panel__done-time type-metadata">{formatDuration(task.timeTakenSeconds)}</span> :
            <TaskHistoryPopover key={task.id} taskId={task.id} surface="done" timeZone={displayTimezone}
              value={formatDuration(task.timeTakenSeconds)} refreshToken={task.timeTakenSeconds} />
        )}
      </div>

      <TaskTags key={task.id} task={task} open={tagsOpen && !suspended} disabled={disabled}
        expanded={Boolean(notesExpanded || subtasksExpanded)}
        onOpen={!fixtureMode && ordinary ? () => setTagsOpen(true) : undefined} onClose={() => setTagsOpen(false)} />

      {ordinary && subtasksExpanded ? (
        <div className="focus-panel__row-subtasks">
          <FocusLiveSubtasks
            task={task}
            target={target}
            fixtureMode={fixtureMode}
            expanded
            onExpandedChange={(expanded) => {
              onSubtasksExpandedChange(expanded);
              return true;
            }}
          />
        </div>
      ) : null}

      {ordinary && scheduleEditorHost ? <InlineTaskEditorMount host={scheduleEditorHost} /> : null}

      {ordinary && notesExpanded ? (
        <div className="focus-panel__row-notes">
          <TaskNotes
            taskId={task.id}
            listId={task.listId}
            taskTitle={task.title}
            expanded
            canExpand
            readOnly={false}
            onToggleExpanded={onToggleNotes}
            onMutationStatus={onMutationStatus}
            onRefreshBlocked={onRefreshBlocked}
          />
        </div>
      ) : null}
    </article>
  );
}

function targetKey(target: ListBoardRequestTarget): string {
  return target.kind === "all" ? "all" : `list:${target.id}`;
}

function sameTarget(left: ListBoardRequestTarget, right: ListBoardRequestTarget): boolean {
  if (left.kind !== right.kind) return false;
  if (left.kind === "all") return true;
  return right.kind === "list" && left.id === right.id;
}

export function FocusPanel({
  fixtureBoard,
  fixtureLists,
  fixtureTimer = null,
  fixtureDoneBreaks,
  fixtureOverdueNow,
  sharedTimerProjection,
  target: controlledTarget,
  onTargetChange,
  presentationActive = true,
  onRequestCompact,
  compactTransitionPending = false,
  modeTransitionError = null,
  shortcutStatus = null,
  refreshKey = 0,
  onPresentationReady,
  onCompletionSuccess,
  completionSuccessContent = null,
}: FocusPanelProps) {
  const [localTarget, setLocalTarget] = useState<ListBoardRequestTarget>(() =>
    fixtureBoard?.target.kind === "list" && fixtureBoard.target.id
      ? { kind: "list", id: fixtureBoard.target.id }
      : { kind: "all" },
  );
  const target = controlledTarget ?? localTarget;
  const setFocusTarget = (
    next: ListBoardRequestTarget | ((current: ListBoardRequestTarget) => ListBoardRequestTarget),
  ) => {
    const resolved = typeof next === "function" ? next(target) : next;
    if (sameTarget(target, resolved)) return;
    if (controlledTarget === undefined) setLocalTarget(resolved);
    onTargetChange?.(resolved);
  };
  const [board, setBoard] = useState<ListBoardSnapshot | null>(fixtureBoard ?? null);
  const { lists, loaded: catalogLoaded, error: catalogError } = useFocusListCatalog(
    fixtureLists, refreshKey, presentationActive,
  );
  const [timer, setTimer] = useState<TimerSessionPayload | null>(fixtureTimer);
  const [error, setError] = useState<string | null>(null);
  const [boardReadyTargetKey, setBoardReadyTargetKey] = useState<string | null>(null);
  const [boardReadyRefreshKey, setBoardReadyRefreshKey] = useState(0);
  const [timerSettled, setTimerSettled] = useState(Boolean(fixtureBoard));
  const [mutationPendingTaskId, setMutationPendingTaskId] = useState<string | null>(null);
  const [mutationFeedback, setMutationFeedback] = useState<{
    message: string; liveIdentity?: { taskId: string; sessionId: string | null };
  } | null>(null);
  const setMutationStatus = (message: string | null) => setMutationFeedback(message ? { message } : null);
  // Live announcements may not outlive their authoritative task/session, even
  // when another temporary status masks them until its timeout expires.
  const liveIdentity = mutationFeedback?.liveIdentity;
  const mutationStatus = !liveIdentity || (timer?.runtime.timer.task_id === liveIdentity.taskId
    && timer.runtime.open_session_id === liveIdentity.sessionId)
    ? mutationFeedback?.message ?? null : null;
  // Done unmounts the old live card before its auto-next and board IPC settle.
  // The persistent Focus Panel owns the interim, noninteractive presentation.
  const [automaticAdvanceState, setAutomaticAdvance] = useState<FocusAutomaticAdvanceState | null>(null);
  const completionIntentRef = useRef<FocusAutomaticAdvanceState | null>(null);
  const [completionBoardTaskId, setCompletionBoardTaskId] = useState<string | null>(null);
  // Success and its queue/header/Done must describe the same committed board.
  // A failed private read keeps success available, but cannot expose stale rows.
  const completionBoardPending = completionBoardTaskId !== null && (!board
    || board.today.tasks.some(task => task.id === completionBoardTaskId)
    || !board.done.tasks.some(task => task.id === completionBoardTaskId));
  useEffect(() => {
    if (completionBoardTaskId !== null && !completionBoardPending) setCompletionBoardTaskId(null);
  }, [completionBoardPending, completionBoardTaskId]);
  // Arm synchronously before dispatch, but keep the live component/drafts until
  // authoritative idle proves the commit. Rejection must not unmount Notes.
  const automaticAdvance = automaticAdvanceState
    ?? (timer?.runtime.timer.task_id === null ? completionIntentRef.current : null)
    ?? (completionBoardPending && completionBoardTaskId !== null ? {
      completedTaskId: completionBoardTaskId, nextTaskId: null, nextTaskTitle: null,
      phase: "refresh-blocked" as const,
    } : null);
  const [notesTaskId, setNotesTaskId] = useState<string | null>(null);
  const [subtasksTaskId, setSubtasksTaskId] = useState<string | null>(null);
  const [scheduleTaskId, setScheduleTaskId] = useState<string | null>(null);
  const scheduleEditorHost = useInlineTaskEditorHost(scheduleTaskId);
  const [scheduleRefreshBlocked, setScheduleRefreshBlocked] = useState(false);
  const panelRootRef = useRef<HTMLElement>(null);
  const [changeListState, setChangeListState] = useState<FocusChangeListState | null>(null);
  const [changeListPending, setChangeListPending] = useState(false);
  const [changeListError, setChangeListError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ListBoardTask | null>(null);
  const [deletePending, setDeletePending] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [addTaskOpen, setAddTaskOpen] = useState(false);
  const [addTaskTitle, setAddTaskTitle] = useState("");
  const [addTaskListId, setAddTaskListId] = useState("");
  const [addTaskPending, setAddTaskPending] = useState(false);
  const [addTaskTags, setAddTaskTags] = useState<Tag[]>([]);
  const quickTags = useQuickTags(addTaskTitle, setAddTaskTitle, addTaskTags, setAddTaskTags, addTaskPending);
  const addTaskEditorRef = useRef<HTMLFormElement>(null);
  useLayoutEffect(() => {
    if (addTaskOpen && presentationActive) {
      // Input autofocus alone may leave the action row below the compact queue.
      addTaskEditorRef.current?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
    }
  }, [addTaskOpen, presentationActive]);
  // Synchronous per-mounted ownership; React pending state updates after event handlers.
  const rowMutationInFlightRef = useRef(false);
  const addTaskInFlightRef = useRef(false);
  // A per-mounted, synchronous owner prevents conflicting Focus commands from
  // racing each other before React publishes any pending UI state.
  const focusMutationOwnerRef = useRef<"row" | "add" | "make-live" | "change-list" | "delete" | "home" | null>(null);
  const [homePending, setHomePending] = useState(false);
  const [quickPreferencesOpen, setQuickPreferencesOpen] = useState(false);
  const fixtureMode = Boolean(fixtureBoard);
  const currentTargetKey = targetKey(target);
  const currentTargetKeyRef = useRef(currentTargetKey);
  const completionTargetRef = useRef({ key: currentTargetKey, epoch: 0 });
  if (completionTargetRef.current.key !== currentTargetKey) {
    completionTargetRef.current = { key: currentTargetKey, epoch: completionTargetRef.current.epoch + 1 };
  }
  const completionTargetEpoch = completionTargetRef.current.epoch;
  const currentRefreshKeyRef = useRef(refreshKey);
  currentRefreshKeyRef.current = refreshKey;
  const externalBoardRefreshRevisionRef = useRef(0);
  // Shared cross-path read epoch: response completion order must not decide freshness.
  const boardReadRevisionRef = useRef(0);
  const boardReadLifetimeRef = useRef({ mounted: true });
  const sharedBoardRefreshOwnerRef = useRef<string | null>(null);
  const focusPointerDragCleanupRef = useRef<(() => void) | null>(null);
  currentTargetKeyRef.current = currentTargetKey;
  const latestSharedTimerProjectionRef = useRef<TimerSessionPayload | null>(
    sharedTimerProjection?.payload ?? null,
  );
  latestSharedTimerProjectionRef.current = sharedTimerProjection?.payload ?? null;
  const preferences = usePreferenceSettingsProjection(fixtureMode);
  const scrollingTitleEnabled = preferences.snapshot?.focus.scrollingTitle ?? false;
  const hideTaskTimes = preferences.snapshot?.general.hideTaskTimes ?? false;
  const autoParseEstFromTitle = preferences.snapshot?.general.autoParseEstFromTitle ?? false;
  // Read-only Break history follows the exact Focus list and board timezone.
  // No query is sent until the selected board target is settled.
  let doneBreakDayKey: string | null = null;
  if (board?.displayTimezone) {
    try {
      doneBreakDayKey = focusDoneBreakDayRange(new Date(), board.displayTimezone).dayKey;
    } catch {
      // An unavailable timezone must not crash the authoritative Focus queue.
    }
  }
  const doneBreakHistory = useFocusDoneBreaks({
    enabled: !fixtureMode && presentationActive && boardReadyTargetKey === currentTargetKey,
    targetKey: currentTargetKey,
    listId: target.kind === "list" ? target.id : null,
    timeZone: board?.displayTimezone ?? null,
    dayKey: doneBreakDayKey,
    refreshKey,
    changeRevision: timer?.change ? timer.revision : null,
  });

  useEffect(() => {
    const lifetime = boardReadLifetimeRef.current;
    lifetime.mounted = true;
    return () => {
      lifetime.mounted = false;
      boardReadRevisionRef.current += 1;
    };
  }, []);

  useEffect(() => () => {
    focusPointerDragCleanupRef.current?.();
    focusPointerDragCleanupRef.current = null;
  }, []);

  useEffect(() => {
    if (fixtureBoard) {
      setBoard(fixtureBoard);
      setBoardReadyRefreshKey(currentRefreshKeyRef.current);
      setFocusTarget(
        fixtureBoard.target.kind === "list" && fixtureBoard.target.id
          ? { kind: "list", id: fixtureBoard.target.id }
          : { kind: "all" },
      );
      setError(null);
      return;
    }

    let disposed = false;
    const readRevision = ++boardReadRevisionRef.current;
    const requestedTargetKey = targetKey(target);
    const stillLatest = () => !disposed && readRevision === boardReadRevisionRef.current
      && currentTargetKeyRef.current === requestedTargetKey;
    const retainCurrentBoard = board !== null && boardReadyTargetKey === currentTargetKey;
    if (!retainCurrentBoard) {
      setBoard(null);
      setBoardReadyTargetKey(null);
    }
    void getFocusBoardSnapshot(target)
      .then((snapshot) => {
        if (stillLatest()) {
          setBoard(snapshot);
          setBoardReadyRefreshKey(currentRefreshKeyRef.current);
          setBoardReadyTargetKey(requestedTargetKey);
          setError(null);
        }
      })
      .catch((failure: unknown) => {
        if (stillLatest()) {
          if (!retainCurrentBoard) setBoard(null);
          setBoardReadyRefreshKey(currentRefreshKeyRef.current);
          setBoardReadyTargetKey(requestedTargetKey);
          setError(formatInvokeError(failure));
        }
      });
    return () => {
      disposed = true;
    };
  }, [fixtureBoard, refreshKey, target.kind, target.kind === "list" ? target.id : null]);

  useEffect(() => {
    if (fixtureMode) return;

    let disposed = false;
    let stopListening: (() => void) | undefined;
    void listenForBoardInvalidation(() => {
      const revision = externalBoardRefreshRevisionRef.current + 1;
      externalBoardRefreshRevisionRef.current = revision;
      const readRevision = ++boardReadRevisionRef.current;
      const refreshTarget = target;
      const expectedTargetKey = targetKey(refreshTarget);
      void getFocusBoardSnapshot(refreshTarget)
        .then((snapshot) => {
          if (
            !disposed
            && revision === externalBoardRefreshRevisionRef.current
            && readRevision === boardReadRevisionRef.current
            && currentTargetKeyRef.current === expectedTargetKey
          ) {
            setBoard(snapshot);
            setBoardReadyRefreshKey(currentRefreshKeyRef.current);
            setBoardReadyTargetKey(expectedTargetKey);
            setError(null);
          }
        })
        .catch((failure: unknown) => {
          if (
            !disposed
            && revision === externalBoardRefreshRevisionRef.current
            && readRevision === boardReadRevisionRef.current
            && currentTargetKeyRef.current === expectedTargetKey
          ) {
            setError(`Focus data changed, but this view could not refresh. ${formatInvokeError(failure)}`);
          }
        });
    })
      .then((unlisten) => {
        if (disposed) unlisten();
        else stopListening = unlisten;
      })
      .catch((failure: unknown) => {
        if (!disposed) setError(`Cross-window Focus refresh could not start. ${formatInvokeError(failure)}`);
      });

    return () => {
      disposed = true;
      externalBoardRefreshRevisionRef.current += 1;
      stopListening?.();
    };
  }, [fixtureMode, target.kind, target.kind === "list" ? target.id : null]);

  useEffect(() => {
    focusPointerDragCleanupRef.current?.();
    focusPointerDragCleanupRef.current = null;
    setNotesTaskId(null);
    setSubtasksTaskId(null);
    setScheduleTaskId(null);
    setScheduleRefreshBlocked(false);
    setChangeListState(null);
    setChangeListPending(false);
    setChangeListError(null);
    setDeleteTarget(null);
    setDeleteError(null);
    setAddTaskOpen(false);
    setAddTaskTitle("");
    setAddTaskTags([]);
    completionIntentRef.current = null;
    setCompletionBoardTaskId(null);
    setAutomaticAdvance(null);
    setMutationStatus(null);
  }, [target.kind, target.kind === "list" ? target.id : null]);

  useEffect(() => {
    if (!catalogLoaded || fixtureMode) return;
    setFocusTarget((current) => current.kind === "list" && !lists.some(({ id }) => id === current.id)
      ? { kind: "all" } : current);
    setAddTaskListId((current) => current && !lists.some(({ id }) => id === current) ? "" : current);
  }, [catalogLoaded, lists, fixtureMode]);

  useEffect(() => {
    if (fixtureMode) {
      setTimer(fixtureTimer);
      setTimerSettled(true);
      return;
    }

    let disposed = false;
    if (sharedTimerProjection !== undefined) {
      const projected = sharedTimerProjection.payload;
      setTimer(projected);
      setTimerSettled(sharedTimerProjection.settled);
      const owner = projected ? JSON.stringify([
        projected.revision, projected.runtime.timer.task_id, projected.runtime.open_session_id,
        currentTargetKey, currentRefreshKeyRef.current,
      ]) : null;
      const previousOwner = sharedBoardRefreshOwnerRef.current;
      sharedBoardRefreshOwnerRef.current = owner;
      if (projected && (projected.change || (previousOwner !== null && previousOwner !== owner))) {
        const lifetime = boardReadLifetimeRef.current;
        const refreshTarget = target;
        const readRevision = ++boardReadRevisionRef.current;
        const expectedTargetKey = currentTargetKey;
        const expectedRefreshKey = currentRefreshKeyRef.current;
        const expectedRevision = projected.revision;
        const expectedTaskId = projected.runtime.timer.task_id;
        const expectedSessionId = projected.runtime.open_session_id;
        const refreshStillCurrent = () => {
          const latest = latestSharedTimerProjectionRef.current;
          // Progress samples dispose this effect without changing the read's owner.
          // Only unmount, a newer read or a semantic owner change invalidates it.
          return lifetime.mounted
            && readRevision === boardReadRevisionRef.current
            && currentTargetKeyRef.current === expectedTargetKey
            && currentRefreshKeyRef.current === expectedRefreshKey
            && latest?.revision === expectedRevision
            && latest.runtime.timer.task_id === expectedTaskId
            && latest.runtime.open_session_id === expectedSessionId;
        };

        void getFocusBoardSnapshot(refreshTarget)
          .then((snapshot) => {
            if (refreshStillCurrent()) {
              setBoard(snapshot);
              setBoardReadyRefreshKey(currentRefreshKeyRef.current);
              setBoardReadyTargetKey(expectedTargetKey);
              setError(null);
            }
          })
          .catch((failure: unknown) => {
            if (refreshStillCurrent()) setError(formatInvokeError(failure));
          });
      }
      return () => {
        disposed = true;
      };
    }

    sharedBoardRefreshOwnerRef.current = null;
    let stopListening: (() => void) | undefined;
    setTimerSettled(false);
    void connectLiveTimerSessionProjection(
      (incoming) => {
        if (disposed) return;
        setTimer((current) => applyTimerSessionProjection(current, incoming));
        if (incoming.change) {
          const refreshTarget = target;
          const expectedTargetKey = targetKey(refreshTarget);
          const readRevision = ++boardReadRevisionRef.current;
          const stillCurrent = () => !disposed && readRevision === boardReadRevisionRef.current
            && currentTargetKeyRef.current === expectedTargetKey;
          void getFocusBoardSnapshot(refreshTarget)
            .then((snapshot) => {
              if (stillCurrent()) {
                setBoard(snapshot);
                setBoardReadyRefreshKey(currentRefreshKeyRef.current);
                setBoardReadyTargetKey(expectedTargetKey);
                setError(null);
              }
            })
            .catch((failure: unknown) => {
              if (stillCurrent()) setError(formatInvokeError(failure));
            });
        }
      },
      (failure) => {
        if (!disposed) setError(formatInvokeError(failure));
      },
    )
      .then((unlisten) => {
        if (disposed) unlisten();
        else {
          stopListening = unlisten;
          setTimerSettled(true);
        }
      })
      .catch((failure: unknown) => {
        if (!disposed) {
          setTimerSettled(true);
          setError(formatInvokeError(failure));
        }
      });

    return () => {
      disposed = true;
      stopListening?.();
    };
  }, [
    fixtureMode,
    fixtureTimer,
    sharedTimerProjection,
    target.kind,
    target.kind === "list" ? target.id : null,
  ]);

  useEffect(() => {
    if (fixtureMode || (timerSettled && timer !== null
      && boardReadyTargetKey === currentTargetKey && boardReadyRefreshKey === refreshKey)) {
      onPresentationReady?.(timer);
    }
  }, [boardReadyRefreshKey, boardReadyTargetKey, currentTargetKey, fixtureMode, onPresentationReady, refreshKey, timer, timerSettled]);

  const selectorOptions = useMemo(() => {
    const options = [...lists];
    if (!catalogLoaded && board?.target.kind === "list" && board.target.id && !options.some((list) => list.id === board.target.id)) {
      options.push({ id: board.target.id, title: board.target.title, color: board.target.color });
    }
    return options;
  }, [board, lists, catalogLoaded]);

  const planningError = usePlanningClock(
    fixtureMode ? null : board, target, boardReadRevisionRef,
    mutationPendingTaskId !== null || addTaskPending || changeListPending || deletePending,
    (fresh) => {
      setBoard(fresh);
      setBoardReadyTargetKey(currentTargetKey);
      setBoardReadyRefreshKey(currentRefreshKeyRef.current);
    },
    true,
  );

  const refreshBoard = async (): Promise<ListBoardSnapshot> => {
    const readRevision = ++boardReadRevisionRef.current;
    const expectedTargetKey = currentTargetKey;
    const refreshed = await getFocusBoardSnapshot(target);
    if (readRevision === boardReadRevisionRef.current
      && currentTargetKeyRef.current === expectedTargetKey) {
      setBoard(refreshed);
      setBoardReadyRefreshKey(currentRefreshKeyRef.current);
      setBoardReadyTargetKey(expectedTargetKey);
      setError(null);
    }
    return refreshed;
  };

  const commitRowMutation = async (
    task: ListBoardTask,
    mutation: () => Promise<void>,
    success: string,
  ) => {
    if (fixtureMode || !presentationActive || mutationPendingTaskId !== null
      || focusMutationOwnerRef.current !== null || rowMutationInFlightRef.current) return;
    focusMutationOwnerRef.current = "row";
    rowMutationInFlightRef.current = true;
    setMutationPendingTaskId(task.id);
    setMutationStatus(null);
    setError(null);
    try {
      try {
        await mutation();
      } catch (failure: unknown) {
        setError(formatInvokeError(failure));
        return;
      }

      setMutationStatus(success);
      try {
        await refreshBoard();
      } catch (failure: unknown) {
        setError(
          `Task change was saved, but Focus could not refresh. ${formatInvokeError(failure)} Reopen Focus before making more task changes.`,
        );
      }
    } finally {
      rowMutationInFlightRef.current = false;
      focusMutationOwnerRef.current = null;
      setMutationPendingTaskId(null);
    }
  };

  const makeTaskLive = async (task: ListBoardTask) => {
    if (fixtureMode || !presentationActive || mutationPendingTaskId !== null) return;
    if (focusMutationOwnerRef.current !== null) return;
    focusMutationOwnerRef.current = "make-live";
    setMutationPendingTaskId(task.id);
    setMutationStatus(null);
    setError(null);
    try {
      const authoritative = await snapshotTimerSession();
      if (!timer || timer.runtime.open_session_id !== authoritative.runtime.open_session_id
        || timer.runtime.timer.task_id !== authoritative.runtime.timer.task_id) {
        setTimer((current) => applyTimerSessionProjection(current, authoritative));
        throw new Error("The live task changed. Check the current timer before switching.");
      }
      if (authoritative.runtime.timer.state === "break") {
        throw new Error("Resume work before switching the live task.");
      }
      if (!board) throw new Error("Refresh Focus before choosing a task.");
      const mode = focusModeForTask(authoritative.runtime.timer.mode, task);
      const admission = focusQueueAdmission(board, task, false);
      const payload = authoritative.runtime.timer.task_id === null
        || authoritative.runtime.timer.state === "idle"
        ? await startTimerTask(task.id, mode, admission)
        : await switchTimerTask(task.id, mode, timer, undefined, admission);
      setTimer((current) => applyTimerSessionProjection(current, payload));
      setNotesTaskId(null);
      setSubtasksTaskId(null);
      setMutationFeedback({ message: `${task.title} is now live.`, liveIdentity: {
        taskId: task.id, sessionId: payload.runtime.open_session_id,
      } });
      try {
        await refreshBoard();
      } catch (failure: unknown) {
        setError(`Task is live, but Focus could not refresh. ${formatInvokeError(failure)} Reopen Focus before making more task changes.`);
      }
    } catch (failure: unknown) {
      setError(formatInvokeError(failure));
    } finally {
      focusMutationOwnerRef.current = null;
      setMutationPendingTaskId(null);
    }
  };


  const requestTaskChangeList = (task: ListBoardTask) => {
    if (fixtureMode || !presentationActive || mutationPendingTaskId !== null || changeListPending) return;
    const destination = selectorOptions.find((option) => option.id !== task.listId);
    if (!destination) {
      setMutationStatus(null);
      setError("No other active list is available for this task.");
      return;
    }
    setNotesTaskId(null);
    setSubtasksTaskId(null);
    setMutationStatus(null);
    setError(null);
    setChangeListError(null);
    setChangeListState({ task, targetListId: destination.id });
  };

  const confirmTaskChangeList = async () => {
    if (!changeListState || changeListPending || mutationPendingTaskId !== null) return;
    if (focusMutationOwnerRef.current !== null) return;
    const destination = selectorOptions.find(
      (option) => option.id === changeListState.targetListId && option.id !== changeListState.task.listId,
    );
    if (!destination) {
      setChangeListError("Choose another active list.");
      return;
    }

    const task = changeListState.task;
    focusMutationOwnerRef.current = "change-list";
    setChangeListPending(true);
    setMutationPendingTaskId(task.id);
    setChangeListError(null);
    setError(null);
    try {
      await changeListBoardTask({
        taskId: task.id,
        expectedListId: task.listId,
        targetListId: destination.id,
      });
      setChangeListState(null);
      setMutationStatus(`Moved ${task.title} to ${destination.title}.`);
      try {
        await refreshBoard();
      } catch (failure: unknown) {
        setError(
          `Task change was saved, but Focus could not refresh. ${formatInvokeError(failure)} Reopen Focus before making more task changes.`,
        );
      }
    } catch (failure: unknown) {
      setChangeListError(formatInvokeError(failure));
    } finally {
      focusMutationOwnerRef.current = null;
      setChangeListPending(false);
      setMutationPendingTaskId(null);
    }
  };

  const duplicateTask = (task: ListBoardTask) => {
    void commitRowMutation(
      task,
      async () => {
        await duplicateListBoardTask({ taskId: task.id, expectedListId: task.listId });
      },
      `Duplicated ${task.title}.`,
    );
  };

  const exitFocusHome = async () => {
    if (fixtureMode || !presentationActive || homePending) return;
    if (focusMutationOwnerRef.current !== null) return;
    focusMutationOwnerRef.current = "home";
    setHomePending(true);
    setError(null);
    let pausedByHome = false;
    try {
      const paused = await pauseTimerForFocusHome();
      if (paused !== null) {
        pausedByHome = true;
        setTimer((current) => applyTimerSessionProjection(current, paused));
        await waitForPresentedFrame();
      }
      await invoke<void>("focus_surface_exit_to_main");
    } catch (failure: unknown) {
      if (pausedByHome) {
        try {
          const resumed = await resumeTimerFromFocusHome();
          if (resumed !== null) {
            setTimer((current) => applyTimerSessionProjection(current, resumed));
          }
        } catch (rollbackFailure: unknown) {
          setError(
            `${formatInvokeError(failure)} Home-pause rollback also failed. ${formatInvokeError(rollbackFailure)}`,
          );
          return;
        }
      }
      setError(formatInvokeError(failure));
    } finally {
      focusMutationOwnerRef.current = null;
      setHomePending(false);
    }
  };

  const submitAddTask = async () => {
    if (fixtureMode || !presentationActive || automaticAdvance !== null || addTaskPending
      || focusMutationOwnerRef.current !== null || addTaskInFlightRef.current) return;
    const title = addTaskTitle.trim();
    const listId = target.kind === "list" ? target.id : addTaskListId;
    if (!title) {
      setError("Task title must not be empty.");
      return;
    }
    if (!listId) {
      setError("Choose the list that will own this task.");
      return;
    }

    const automaticEstimate = autoParseEstFromTitle ? parseEstimateSuffix(title) : null;
    const persistedTitle = automaticEstimate?.titleWithoutSuffix ?? title;

    focusMutationOwnerRef.current = "add";
    addTaskInFlightRef.current = true;
    setAddTaskPending(true);
    setError(null);
    setMutationStatus(null);
    try {
      await createListBoardTask({
        listId,
        lane: "today",
        title: persistedTitle,
        tags: addTaskTags,
        estSeconds: automaticEstimate?.seconds ?? null,
        insertAtTop: false,
      });
      // A successful write must dismiss its editor before any fallible refetch.
      // Otherwise a refresh failure makes retry create a second independent task.
      setAddTaskTitle("");
      setAddTaskTags([]);
      setAddTaskOpen(false);
      setMutationStatus(`Added ${persistedTitle} to Today.`);
      try {
        await refreshBoard();
      } catch (failure: unknown) {
        setError(
          `Task was added, but Focus could not refresh. ${formatInvokeError(failure)} Reopen Focus before making more task changes.`,
        );
      }
    } catch (failure: unknown) {
      setError(formatInvokeError(failure));
    } finally {
      addTaskInFlightRef.current = false;
      focusMutationOwnerRef.current = null;
      setAddTaskPending(false);
    }
  };

  const confirmDelete = async () => {
    if (!presentationActive || !deleteTarget || deletePending) return;
    if (focusMutationOwnerRef.current !== null) return;
    focusMutationOwnerRef.current = "delete";
    const task = deleteTarget;
    setDeletePending(true);
    setDeleteError(null);
    setError(null);
    try {
      try {
        await permanentlyDeleteListBoardTask({ taskId: task.id, listId: task.listId });
      } catch (failure: unknown) {
        setDeleteError(formatInvokeError(failure));
        return;
      }

      // The write is committed. Dismiss the modal, but retain the mutation
      // owner until the independently fallible authoritative board refresh ends.
      setDeleteTarget(null);
      setNotesTaskId((current) => current === task.id ? null : current);
      setSubtasksTaskId((current) => current === task.id ? null : current);
      setMutationStatus(`Permanently deleted ${task.title}.`);
      try {
        await refreshBoard();
      } catch (failure: unknown) {
        setError(
          `Task was deleted, but Focus could not refresh. ${formatInvokeError(failure)} Reopen Focus before making more task changes.`,
        );
      }
    } finally {
      focusMutationOwnerRef.current = null;
      setDeletePending(false);
    }
  };

  useEffect(() => {
    if (!board || !scheduleTaskId || boardReadyTargetKey !== currentTargetKey) return;
    if (board.today.tasks.some(task => task.id === scheduleTaskId) && timer?.runtime.timer.task_id !== scheduleTaskId) return;
    setScheduleTaskId(null);
    setError("The scheduled task is no longer in Focus. Reopen its list before editing.");
  }, [board, scheduleTaskId, boardReadyTargetKey, currentTargetKey, timer?.runtime.timer.task_id]);

  const statusError = error ?? planningError ?? (completionBoardPending
    ? "Task completion was saved, but the Focus list needs refresh. Reopen Focus to reconcile the list."
    : preferences.error ?? modeTransitionError);

  if (quickPreferencesOpen) {
    return (
      <main className="focus-panel focus-panel--quick-preferences" data-focus-panel="main" data-focus-view="quick-preferences">
        <FocusQuickPreferences onBack={() => setQuickPreferencesOpen(false)} />
      </main>
    );
  }

  if (error && !board) {
    return (
      <main className="focus-panel focus-panel--message" data-focus-panel="error" role="alert">
        <strong>Focus Panel could not be loaded.</strong>
        <span>{error}</span>
      </main>
    );
  }

  if (!board) {
    return (
      <main className="focus-panel focus-panel--message" data-focus-panel="loading" role="status">
        Loading Focus Panel…
      </main>
    );
  }

  const aggregateView = board.target.kind === "all_lists";
  const nowForOverdueAge = fixtureMode && fixtureOverdueNow ? fixtureOverdueNow : new Date();
  const selectedValue = aggregateView ? ALL_LISTS_VALUE : board.target.id ?? ALL_LISTS_VALUE;
  const liveTaskId = timer?.runtime.timer.task_id ?? null;
  const liveTask = !automaticAdvance && liveTaskId
    ? board.today.tasks.find((task) => task.id === liveTaskId) ?? null
    : null;
  const headerEstimateSeconds = focusHeaderEstimateSeconds(
    board.today.aggregateEstSeconds,
    timer?.runtime.timer ?? null,
    liveTask !== null && (board.target.kind === "all_lists" || liveTask.listId === board.target.id),
  );
  const liveTimer = liveTask && timer ? focusTimerPresentation(timer.runtime.timer) : null;
  const breakView = focusBreakPresentation(
    timer?.runtime.timer.state ?? null,
    liveTaskId,
    liveTask?.title ?? null,
  );
  const remainingCandidates = board.today.tasks.filter((task) => (
    (task.id !== liveTaskId || breakView.suspendedTaskId === task.id)
    && task.id !== automaticAdvance?.completedTaskId
    && task.id !== automaticAdvance?.nextTaskId
  ));
  const scheduledTasks = remainingCandidates.filter(
    (task) => task.id !== breakView.suspendedTaskId && !isEligibleTodayTask(task),
  );
  const scheduledIds = new Set(scheduledTasks.map((task) => task.id));
  const remainingTasks = remainingCandidates.filter((task) => !scheduledIds.has(task.id));
  const reorderableTasks = target.kind === "list"
    ? remainingTasks.filter((task) => !task.habitPeriod && task.id !== breakView.suspendedTaskId
      && (task.scheduledLocalDate === null || task.autoMoveDoDate === false) && task.listId === target.id)
    : [];
  const reorderIndex = new Map(reorderableTasks.map((task, index) => [task.id, index]));
  const noEligibleVisualState = liveTask === null && remainingTasks.length === 0 && scheduledTasks.length > 0;
  const emptyTodayState = liveTask === null && remainingTasks.length === 0 && scheduledTasks.length === 0;
  const emptyStateKind = noEligibleVisualState ? "no-eligible" : emptyTodayState ? "empty" : "none";
  const doneTasks = board.done.tasks;
  const doneBreaks = fixtureMode ? fixtureDoneBreaks ?? [] : doneBreakHistory.rows;
  const todayDone = Math.max(0, board.todayCompletionCount);
  const totalCount = todayDone + Math.max(0, board.today.count);
  const donePercent = totalCount > 0 ? Math.min(100, Math.round((todayDone / totalCount) * 100)) : 0;
  const rowInteractionDisabled = fixtureMode
    || automaticAdvance !== null
    || !presentationActive
    || mutationPendingTaskId !== null
    || scheduleTaskId !== null
    || scheduleRefreshBlocked
    || changeListState !== null
    || changeListPending
    || deleteTarget !== null
    || addTaskPending;
  const scheduleTask = scheduleTaskId
    ? [...remainingTasks, ...scheduledTasks].find((task) => task.id === scheduleTaskId) ?? null
    : null;

  const commitFocusTaskReorder = (task: ListBoardTask, beforeTaskId: string | null, success: string) => {
    const index = reorderIndex.get(task.id);
    if (index === undefined) return;
    const currentBeforeTaskId = reorderableTasks[index + 1]?.id ?? null;
    if (beforeTaskId === task.id || beforeTaskId === currentBeforeTaskId) return;
    void commitRowMutation(
      task,
      () => reorderListBoardTask({
        expectedOrder: board.orderVersion ?? [],
        taskId: task.id,
        listId: task.listId,
        sourceLane: "today",
        beforeTaskId,
      }),
      success,
    );
  };

  const moveFocusTask = (task: ListBoardTask, direction: "up" | "down") => {
    const index = reorderIndex.get(task.id);
    if (index === undefined) return;
    const beforeTaskId = direction === "up"
      ? reorderableTasks[index - 1]?.id ?? null
      : reorderableTasks[index + 2]?.id ?? null;
    commitFocusTaskReorder(task, beforeTaskId, `Moved ${task.title} ${direction}.`);
  };

  const beginFocusTaskReorder = (task: ListBoardTask, event: ReactPointerEvent<HTMLElement>) => {
    if (rowInteractionDisabled || !reorderIndex.has(task.id)) return;
    focusPointerDragCleanupRef.current?.();
    const cleanup = beginFocusTaskPointerDrag({
      source: event.currentTarget,
      target: event.target,
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      taskId: task.id,
      onFinish: (drop) => {
        focusPointerDragCleanupRef.current = null;
        if (!drop) return;
        commitFocusTaskReorder(task, drop.beforeTaskId, `Reordered ${task.title}.`);
      },
    });
    focusPointerDragCleanupRef.current = cleanup;
  };

  const renderTaskRow = (task: ListBoardTask, scheduled = false) => {
    const suspendedWork = task.id === breakView.suspendedTaskId;
    const index = reorderIndex.get(task.id);
    return (
      <FocusTaskRow
        key={task.id}
        task={task}
        aggregateView={aggregateView}
        displayTimezone={board.displayTimezone}
        nowForOverdueAge={nowForOverdueAge}
        allowFixtureOverdueAge={fixtureMode && fixtureOverdueNow !== undefined}
        scheduled={scheduled}
        suspended={suspendedWork}
        disabled={rowInteractionDisabled || mutationPendingTaskId === task.id || suspendedWork}
        notesExpanded={!suspendedWork && notesTaskId === task.id}
        subtasksExpanded={!suspendedWork && subtasksTaskId === task.id}
        scheduleEditorHost={scheduleTaskId === task.id ? scheduleEditorHost : null}
        target={target}
        fixtureMode={fixtureMode}
        canMakeLive={!scheduled && !suspendedWork}
        canMoveUp={index !== undefined && index > 0}
        canMoveDown={index !== undefined && index < reorderableTasks.length - 1}
        canReorder={index !== undefined && !suspendedWork && notesTaskId !== task.id && subtasksTaskId !== task.id && scheduleTaskId !== task.id}
        onMakeLive={() => void makeTaskLive(task)}
        onPointerReorder={(event) => beginFocusTaskReorder(task, event)}
        onKeyboardReorder={(direction) => moveFocusTask(task, direction)}
        onComplete={() => void commitRowMutation(
          task,
          () => completeListBoardTask({ taskId: task.id, listId: task.listId }),
          `Completed ${task.title}.`,
        )}
        onToggleSubtasks={() => {
          setNotesTaskId(null);
          setSubtasksTaskId((current) => current === task.id ? null : task.id);
        }}
        onSubtasksExpandedChange={(expanded) => {
          setSubtasksTaskId(expanded ? task.id : null);
        }}
        onToggleNotes={() => {
          setSubtasksTaskId(null);
          setNotesTaskId((current) => current === task.id ? null : task.id);
        }}
        onSchedule={() => {
          setNotesTaskId(null);
          setSubtasksTaskId(null);
          setScheduleTaskId(task.id);
        }}
        onChangeList={() => requestTaskChangeList(task)}
        onDuplicate={() => duplicateTask(task)}
        onDelete={() => {
          setNotesTaskId(null);
          setSubtasksTaskId(null);
          setDeleteError(null);
          setDeleteTarget(task);
        }}
        onMutationStatus={(status, detail) => {
          setMutationStatus(status || null);
          setError(detail);
        }}
        onRefreshBlocked={(message) => {
          setMutationStatus(null);
          setError(message);
        }}
        hideTaskTimes={hideTaskTimes}
      />
    );
  };

  const restoreScheduleFocus = (taskId: string, expectedTarget: string) => {
    window.requestAnimationFrame(() => {
      if (expectedTarget !== currentTargetKeyRef.current) return;
      const row = Array.from(panelRootRef.current?.querySelectorAll<HTMLElement>("[data-focus-task-row][data-task-id]") ?? [])
        .find(node => node.dataset.taskId === taskId);
      (row?.querySelector<HTMLButtonElement>('[data-focus-row-action="more"]:not(:disabled)')
        ?? panelRootRef.current?.querySelector<HTMLElement>('.focus-panel__title'))?.focus();
    });
  };

  return (
    <main ref={panelRootRef} className="focus-panel" data-focus-panel="main" data-focus-target={board.target.kind}>
      <header className="focus-panel__topbar" inert={Boolean(completionSuccessContent)}>
        <div className="focus-panel__selector-wrap">
          <BoardListPicker
            variant="focus"
            selectedTarget={selectedValue}
            options={selectorOptions.map((list) => ({
              id: list.id,
              title: list.title,
              color: list.color ?? null,
              iconAsset: list.iconAsset ?? null,
              iconId: list.iconId ?? null,
            }))}
            disabled={mutationPendingTaskId !== null || addTaskPending || scheduleTaskId !== null || !presentationActive}
            onTargetChange={fixtureMode ? undefined : setFocusTarget}
          />
        </div>
        <h1 tabIndex={-1} className="focus-panel__title">Today</h1>
        <div className="focus-panel__quick-controls" aria-label="Focus Panel quick controls">
          <Tooltip content="Preferences">
            <button
              type="button"
              aria-label="Preferences"
              data-focus-preferences-control="true"
              disabled={!presentationActive}
              onClick={() => setQuickPreferencesOpen(true)}
            >
              <ActionIcon name="settings" />
            </button>
          </Tooltip>
          <Tooltip content="Home">
            <button
              type="button"
              aria-label="Home"
              data-focus-home-control="true"
              disabled={fixtureMode || homePending}
              onClick={() => void exitFocusHome()}
            >
              <ActionIcon name="home" />
            </button>
          </Tooltip>
          <Tooltip content="Compact view">
            <button
              type="button"
              aria-label="Compact view"
              data-focus-compact-control="true"
              disabled={!onRequestCompact || compactTransitionPending}
              onClick={onRequestCompact}
            >
              <ActionIcon name="panel-to-timer" />
            </button>
          </Tooltip>
        </div>
      </header>

      <section className="focus-panel__summary" aria-label="Today progress" inert={Boolean(completionSuccessContent)} aria-busy={automaticAdvance !== null && automaticAdvance.phase !== "refresh-blocked"}>
        <div className="focus-panel__summary-row">
          {automaticAdvance ? (
            <span className="type-metadata" data-focus-advance-summary="pending">Updating Today progress…</span>
          ) : (
            <>
              <span className="type-metadata">Est: {formatEstimate(headerEstimateSeconds)}</span>
              <span className="type-metadata" data-focus-done-count="true">{todayDone}/{totalCount} Done</span>
            </>
          )}
        </div>
        <div className="focus-panel__progress" role="progressbar" aria-label="Today completed"
          aria-valuenow={automaticAdvance ? undefined : donePercent}
          aria-valuetext={automaticAdvance ? "Updating" : `${todayDone} of ${totalCount} done`}>
          {!automaticAdvance && <span style={{ width: `${donePercent}%` }} />}
        </div>
      </section>

      <section className="focus-panel__queue" aria-label="Focus queue" tabIndex={0}>
        {catalogError ? <p className="focus-panel__action-error type-metadata" role="alert">{catalogError}</p> : null}
        {completionSuccessContent ? (
          <article className="focus-panel__live-card focus-panel__live-card--success"
            data-focus-live-card="success" data-focus-success-inline-card="true"
            aria-label={timer?.runtime.timer.break_kind === "post_completion" ? "Break" : "Completed Focus task"}>
            {completionSuccessContent}
          </article>
        ) : automaticAdvance ? (
          <article
            className="focus-panel__live-card focus-panel__live-card--advancing"
            data-focus-live-card="advancing"
            data-focus-advance-phase={automaticAdvance.phase}
            role="status"
            aria-live="polite"
            aria-busy={automaticAdvance.phase !== "refresh-blocked"}
          >
            <div className="focus-panel__live-heading">
              <span className="focus-panel__live-title">{automaticAdvance.phase === "refresh-blocked"
                ? "Focus list needs refresh"
                : automaticAdvance.phase === "completing"
                  ? "Completing task…"
                : automaticAdvance.nextTaskTitle
                  ? `Starting ${automaticAdvance.nextTaskTitle}…`
                  : "Finishing completed task…"}</span>
            </div>
            <div className="focus-panel__live-meta type-metadata">
              {automaticAdvance.phase === "refresh-blocked"
                ? "The task was saved. Reopen Focus to reconcile the list."
                : "Updating the next task and Today queue…"}
            </div>
          </article>
        ) : liveTask ? (
          <article
            className="focus-panel__live-card"
            data-focus-live-card="true"
            data-focus-break-card={breakView.showBreakCard ? "true" : undefined}
            data-timed-alert-flash-task-id={liveTask.id}
            data-task-id={liveTask.id}
            data-focus-live-state={timer?.runtime.timer.state ?? "idle"}
            onFocusCapture={(event) => {
              // Give WebView2 a deterministic keyboard-focus marker in addition
              // to :focus-within/:has; those selectors may repaint a frame late.
              if (event.target instanceof Element && event.target.closest(".focus-panel__live-actions")) {
                event.currentTarget.dataset.focusActionsKeyboard = "true";
              }
            }}
            onBlurCapture={(event) => {
              const next = event.relatedTarget;
              if (!(next instanceof Element)
                || !event.currentTarget.contains(next)
                || !next.closest(".focus-panel__live-actions")) {
                delete event.currentTarget.dataset.focusActionsKeyboard;
              }
            }}
          >
            <div className="focus-panel__live-heading">
              <FocusLiveTitle title={breakView.liveTitle} scrollingEnabled={scrollingTitleEnabled} />
              {liveTimer ? (
                <span
                  className="focus-panel__live-timer timer-numerals"
                  data-focus-live-timer="true"
                  data-focus-live-timer-mode={liveTimer.mode}
                  data-focus-timer-overtime={timer?.runtime.timer.state === "overtime_running" || timer?.runtime.timer.state === "overtime_paused" ? "true" : "false"}
                  data-timed-alert-flash-task-id={liveTask.id}
                  data-timer-numerals="true"
                  aria-label={liveTimer.label}
                  aria-live="off"
                >
                  {liveTimer.text}
                </span>
              ) : null}
            </div>
            <div className="focus-panel__live-meta type-metadata">
              {timer?.runtime.timer.mode?.kind === "pomodoro" ? (
                <span className="focus-panel__pomodoro-badge" data-focus-pomodoro-badge="true" aria-label="Pomodoro mode">POMO</span>
              ) : null}
              {aggregateView && !breakView.showBreakCard ? <span className="focus-panel__list-chip">{liveTask.listTitle}</span> : null}
              {!breakView.showBreakCard && subtaskLabel(liveTask) ? <span>{subtaskLabel(liveTask)}</span> : null}
              {timer ? <span className="focus-panel__live-state">{focusTimerStateLabel(timer.runtime.timer)}</span> : null}
            </div>
            {timer ? (
              <FocusLiveActions
                key={liveTask.id}
                task={liveTask}
                target={target}
                timer={timer}
                fixtureMode={fixtureMode}
                presentationActive={presentationActive}
                onTimerPayload={(incoming) => {
                  setTimer((current) => applyTimerSessionProjection(current, incoming));
                }}
                onTaskMutationCommitted={async () => {
                  await refreshBoard();
                }}
                onAutomaticAdvance={(state, feedback, failure) => {
                  // A completion from the previous list must not publish into a newer target.
                  if (currentTargetKeyRef.current !== currentTargetKey) return;
                  if (completionTargetRef.current.epoch !== completionTargetEpoch) return;
                  if (state?.phase === "completing") {
                    completionIntentRef.current = state;
                    setMutationStatus(null);
                    setError(null);
                  } else {
                    completionIntentRef.current = null;
                    setAutomaticAdvance(state);
                  }
                  if (feedback) setMutationStatus(feedback);
                  if (failure) setError(failure);
                }}
                onCompletionSuccess={(state, snapshot) => {
                  if (currentTargetKeyRef.current !== currentTargetKey) return;
                  if (completionTargetRef.current.epoch !== completionTargetEpoch) return;
                  // A private postcommit read must replace the parent board in
                  // the very commit that publishes success. Retire older reads;
                  // a later reply cannot roll this projection back.
                  boardReadRevisionRef.current += 1;
                  flushSync(() => {
                    // Success ends completion intent in this same DOM commit.
                    // Otherwise idle+old intent hides the eligible next row
                    // until an unrelated parent refresh renders the cleared ref.
                    completionIntentRef.current = null;
                    setAutomaticAdvance(null);
                    setCompletionBoardTaskId(state.completedTaskId);
                    if (snapshot) {
                      setBoard(snapshot);
                      setBoardReadyTargetKey(currentTargetKey);
                      setBoardReadyRefreshKey(currentRefreshKeyRef.current);
                    }
                    onCompletionSuccess?.(state);
                  });
                }}
              />
            ) : null}
          </article>
        ) : (
          <div
            className={`focus-panel__live-card focus-panel__live-card--empty${noEligibleVisualState ? " focus-panel__live-card--no-eligible" : ""}`}
            data-focus-live-card="false"
            data-focus-live-state={noEligibleVisualState ? "no-eligible" : "idle"}
            data-focus-empty-state={emptyStateKind}
          >
            {noEligibleVisualState ? (
              <div className="focus-panel__empty-state">
                <strong>Nothing eligible yet</strong>
                <span className="type-metadata">Scheduled tasks will be ready when due.</span>
              </div>
            ) : emptyTodayState ? (
              <div className="focus-panel__empty-state">
                <strong>All Clear</strong>
                <span className="type-metadata">No Today tasks left to focus on.</span>
              </div>
            ) : (
              <span className="type-metadata">No live task in this view</span>
            )}
          </div>
        )}

        <div className="focus-panel__remaining" inert={Boolean(completionSuccessContent || automaticAdvance)} data-focus-group="remaining" data-focus-reorder-zone="true">
          {!completionBoardPending && remainingTasks.length > 0 && (
            <h2 className="focus-panel__group-title" data-focus-next-count="true">Up next · {remainingTasks.length}</h2>
          )}
          {!completionBoardPending && remainingTasks.map((task) => renderTaskRow(task))}
        </div>

        {!addTaskOpen ? (
          <button
            className="focus-panel__add-task"
            type="button"
            data-focus-add-task="open"
            disabled={fixtureMode || !presentationActive || Boolean(completionSuccessContent || automaticAdvance) || addTaskPending || mutationPendingTaskId !== null}
            aria-label="Add task in Focus Panel"
            onClick={() => {
              setAddTaskOpen(true);
              setAddTaskTitle("");
              setAddTaskTags([]);
              setAddTaskListId(target.kind === "list" ? target.id : selectorOptions[0]?.id ?? "");
              setError(null);
            }}
          >
            + ADD TASK
          </button>
        ) : (
          <form
            ref={addTaskEditorRef}
            className="focus-panel__add-task-editor"
            data-focus-add-task="editor"
            inert={Boolean(completionSuccessContent || automaticAdvance)}
            onSubmit={(event) => {
              event.preventDefault();
              void submitAddTask();
            }}
          >
            {aggregateView ? (
              <label>
                <span className="type-metadata">List</span>
                <select
                  value={addTaskListId}
                  data-focus-add-task-list="true"
                  disabled={addTaskPending}
                  onChange={(event) => setAddTaskListId(event.target.value)}
                >
                  <option value="">Choose list</option>
                  {selectorOptions.map((list) => (
                    <option key={list.id} value={list.id}>{list.title}</option>
                  ))}
                </select>
              </label>
            ) : null}
            <label>
              <span className="type-metadata">Task title</span>
              <input
                value={addTaskTitle}
                data-focus-add-task-title="true"
                autoFocus
                disabled={addTaskPending}
                onChange={(event) => quickTags.change(event.currentTarget)}
                onKeyDown={quickTags.keyDown}
                placeholder="What needs doing?"
              />
            </label>
            {quickTags.content}
            <div className="focus-panel__add-task-actions">
              <button
                type="button"
                disabled={addTaskPending}
                onClick={() => {
                  setAddTaskOpen(false);
                  setAddTaskTitle("");
                  setAddTaskTags([]);
                  setError(null);
                }}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={addTaskPending || addTaskTitle.trim().length === 0 || (aggregateView && !addTaskListId)}
              >
                {addTaskPending ? "Adding…" : "Add task"}
              </button>
            </div>
          </form>
        )}

        {!completionBoardPending ? (<>
        <section className="focus-panel__group" inert={Boolean(completionSuccessContent || automaticAdvance)} data-focus-group="scheduled" aria-labelledby="focus-scheduled-title">
          <h2 id="focus-scheduled-title" className="focus-panel__group-title">
            {scheduledTasks.length} Scheduled {scheduledTasks.length === 1 ? "task" : "tasks"}
          </h2>
          {scheduledTasks.map((task) => renderTaskRow(task, true))}
        </section>

        <section className="focus-panel__group" data-focus-group="done" aria-labelledby="focus-done-title">
          <h2 id="focus-done-title" className="focus-panel__group-title">
            {doneTasks.length + doneBreaks.length} Done
          </h2>
          {doneBreakHistory.error && !fixtureMode
            ? <p className="focus-panel__action-error type-metadata" role="alert">Break history could not refresh: {doneBreakHistory.error}</p>
            : null}
          {doneBreaks.map((session) => (
            <article
              key={session.id}
              className="focus-panel__task-row focus-panel__task-row--done focus-panel__break-done-row"
              data-focus-done-break-session-id={session.id}
              aria-label={`Completed Break, ${formatDuration(session.durationSeconds)}`}
            >
              <div className="focus-panel__task-row-mainline">
                <span className="focus-panel__task-completion-slot"><span className="focus-panel__done-mark"><ActionIcon name="check" /></span></span>
                <div className="focus-panel__task-main">
                  <div className="focus-panel__task-title-row">
                    <span className="focus-panel__break-done-title">Break</span>
                  </div>
                </div>
                <span className="focus-panel__done-time type-metadata">{formatDuration(session.durationSeconds)}</span>
              </div>
            </article>
          ))}
          {doneTasks.map((task) => (
            <FocusTaskRow
              key={task.id}
              task={task}
              aggregateView={aggregateView}
              displayTimezone={board.displayTimezone}
              nowForOverdueAge={nowForOverdueAge}
        allowFixtureOverdueAge={fixtureMode && fixtureOverdueNow !== undefined}
              done
              disabled
              notesExpanded={false}
              subtasksExpanded={false}
              target={target}
              fixtureMode={fixtureMode}
              canMakeLive={false}
              canMoveUp={false}
              canMoveDown={false}
              canReorder={false}
              onMakeLive={() => {}}
              onPointerReorder={() => {}}
              onKeyboardReorder={() => {}}
              onComplete={() => {}}
              onToggleSubtasks={() => {}}
              onSubtasksExpandedChange={() => {}}
              onToggleNotes={() => {}}
              onSchedule={() => {}}
              onChangeList={() => {}}
              onDuplicate={() => {}}
              onDelete={() => {}}
              onMutationStatus={() => {}}
              onRefreshBlocked={() => {}}
              hideTaskTimes={hideTaskTimes}
            />
          ))}
        </section>
        </>) : null}
      </section>

      {changeListState ? (
        <TaskChangeListDialog
          taskTitle={changeListState.task.title}
          options={selectorOptions}
          selectedListId={changeListState.targetListId}
          pending={changeListPending}
          error={changeListError}
          onSelectedListChange={(targetListId) => setChangeListState((current) => current ? { ...current, targetListId } : current)}
          onCancel={() => {
            if (changeListPending) return;
            setChangeListState(null);
            setChangeListError(null);
          }}
          onConfirm={() => void confirmTaskChangeList()}
        />
      ) : null}

      {deleteTarget ? (
        <TaskDeleteConfirmDialog
          taskTitle={deleteTarget.title}
          pending={deletePending}
          error={deleteError}
          onCancel={() => {
            if (deletePending) return;
            setDeleteTarget(null);
            setDeleteError(null);
          }}
          onConfirm={() => void confirmDelete()}
        />
      ) : null}

      {scheduleTask && scheduleEditorHost ? createPortal(
        <TaskScheduleDialog
          taskId={scheduleTask.id}
          listId={scheduleTask.listId}
          taskTitle={scheduleTask.title}
          displayTimezone={board.displayTimezone}
          presentation="inline"
          onClose={() => {
            setScheduleTaskId(null);
            restoreScheduleFocus(scheduleTask.id, currentTargetKey);
          }}
          onCommitted={async (taskId, message, warning) => {
            if (currentTargetKeyRef.current !== currentTargetKey || completionTargetRef.current.epoch !== completionTargetEpoch) return;
            setMutationPendingTaskId(taskId);
            setScheduleTaskId(null);
            setMutationStatus(warning ? message + " " + warning : message);
            try {
              await refreshBoard();
            } catch (failure: unknown) {
              if (currentTargetKeyRef.current === currentTargetKey && completionTargetRef.current.epoch === completionTargetEpoch) {
                setScheduleRefreshBlocked(true);
                setError("Schedule was saved, but Focus could not refresh. " + formatInvokeError(failure));
              }
            } finally {
              if (currentTargetKeyRef.current === currentTargetKey && completionTargetRef.current.epoch === completionTargetEpoch) {
                setMutationPendingTaskId(null);
                restoreScheduleFocus(taskId, currentTargetKey);
              }
            }
          }}
        />, scheduleEditorHost
      ) : null}

      {shortcutStatus || mutationStatus ? (
        <div className="focus-panel__status type-metadata" role="status">{shortcutStatus ?? mutationStatus}</div>
      ) : null}
      {statusError ? <div className="focus-panel__error type-metadata" role="alert">{statusError}</div> : null}
    </main>
  );
}
