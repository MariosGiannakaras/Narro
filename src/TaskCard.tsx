import { formatTaskDuration as formatTimeTaken } from "./taskDuration";
import { ActionIcon, type ActionIconName } from "./ActionIcon";
import type { CSSProperties, FormEvent, KeyboardEvent } from "react";
import { useLayoutEffect, useRef, useState } from "react";
import { TaskTags } from "./TaskTags";
import { formatDeadline, formatVisibleDate, formatVisibleDateTime } from "./dateTimeFormat";
import type { BoardSubtask, ListBoardTask } from "./listBoardApi";
import { Menu, MenuItem, Tooltip } from "./overlayPrimitives";
import { TaskNotes } from "./TaskNotes";
import { TaskHistoryPopover } from "./TaskHistoryPopover";
import { InlineTaskEditorMount } from "./InlineTaskEditorMount";
import { TaskSubtasks, type TaskSubtasksModel } from "./TaskSubtasks";
import type { TimerStateKind } from "./timerSessionApi";

type FixturePresentationState =
  | "normal"
  | "action_revealed"
  | "scheduled"
  | "overdue"
  | "done"
  | "inline_create"
  | "notes_expanded"
  | "subtasks_expanded"
  | "paused_editable"
  | "destructive_confirm";

export type TaskCardActions = {
  onSubtasks?: () => void;
  onNotes?: () => void;
  onMoveLaneLeft?: () => void;
  onMoveLaneRight?: () => void;
  onSchedule?: () => void;
  onTags?: () => void;
  onRemoveSchedule?: () => void;
  onRemoveRecurring?: () => void;
  onChangeList?: () => void;
  onDuplicate?: () => void;
  onDelete?: () => void;
};

export type TaskCardDeleteConfirmation = {
  pending: boolean;
  error: string | null;
  onConfirm: () => void;
  onCancel: () => void;
};

export type TaskCardTitleEditor = {
  value: string;
  pending: boolean;
  ready?: boolean;
  conflict?: boolean;
  error?: string | null;
  saved?: string;
  onKeep?: () => void;
  onRefresh?: () => void;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onCancel: () => void;
};

export type TaskCardMetricKind = "estimate" | "time_taken";

export type TaskCardMetricEditor = {
  metric: TaskCardMetricKind;
  value: string;
  pending: boolean;
  ready?: boolean;
  conflict?: boolean;
  error?: string | null;
  onKeep?: () => void;
  onRefresh?: () => void;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onCancel: () => void;
};

export type TaskCardNotes = {
  expanded: boolean;
  canExpand: boolean;
  readOnly: boolean;
  onToggleExpanded: () => void;
  onMutationStatus: (status: string, error: string | null) => void;
  onRefreshBlocked: (message: string) => void;
};

export type TaskCardSubtasks = {
  model?: TaskSubtasksModel;
  canExpand: boolean;
  onToggleExpanded: () => void;
  onCreateValueChange: (value: string) => void;
  onCreate: () => void;
  onStartEdit: (subtask: BoardSubtask) => void;
  onEditValueChange: (value: string) => void;
  onSaveEdit: () => void;
  onCancelEdit: () => void;
  onToggleCompleted: (subtask: BoardSubtask) => void;
  onMove: (subtask: BoardSubtask, direction: "up" | "down") => void;
  onDelete: (subtask: BoardSubtask) => void;
};

type TaskCardProps = {
  onTagEditor?: (id: string, open: boolean) => void;
  task: ListBoardTask;
  aggregateView: boolean;
  fixtureState?: FixturePresentationState;
  actions?: TaskCardActions;
  onComplete?: () => void;
  onTitleEdit?: () => void;
  titleEditor?: TaskCardTitleEditor;
  onEstimateEdit?: () => void;
  onTimeTakenEdit?: () => void;
  historyEnabled?: boolean;
  historyTimezone?: string;
  metricEditor?: TaskCardMetricEditor;
  onScheduleEdit?: () => void;
  scheduleEditorHost?: HTMLDivElement | null;
  notes?: TaskCardNotes;
  subtasks?: TaskCardSubtasks;
  liveState?: TimerStateKind | null;
  hideTaskTimes?: boolean;
  ordinal?: number;
  deleteConfirmation?: TaskCardDeleteConfirmation;
  interactionDisabled?: boolean;
};

const HEX_COLOR = /^#[0-9a-f]{6}$/i;
const fixtureAction = () => undefined;
const FIXTURE_REORDER_ACTIONS: TaskCardActions = {
  onSubtasks: fixtureAction,
  onNotes: fixtureAction,
  onMoveLaneLeft: fixtureAction,
  onMoveLaneRight: fixtureAction,
  onSchedule: fixtureAction,
};

function safeListAccent(color: string | null): CSSProperties | undefined {
  if (!color || !HEX_COLOR.test(color)) return undefined;
  return { "--list-board-task-accent": color } as CSSProperties;
}

function formatEstimate(totalSeconds: number | null): string {
  if (totalSeconds === null || !Number.isFinite(totalSeconds) || totalSeconds <= 0) return "—";
  const totalMinutes = Math.max(1, Math.ceil(totalSeconds / 60));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${minutes}m`;
  if (minutes === 0) return `${hours}h`;
  return `${hours}h ${minutes}m`;
}

function scheduleLabel(task: ListBoardTask): string | null {
  if (!task.scheduledLocalDate) return null;
  return task.scheduledLocalTime
    ? formatVisibleDateTime(task.scheduledLocalDate, task.scheduledLocalTime)
    : formatVisibleDate(task.scheduledLocalDate);
}

function recurrenceLabel(task: ListBoardTask): string | null {
  if (task.recurrenceRuleId) {
    switch (task.recurrenceCadence) {
      case "daily": return "Daily";
      case "weekdays": return "Weekdays";
      case "custom": return "Custom";
      default: return "Repeats"; // Legacy/fixture payloads without authoritative metadata.
    }
  }
  if (task.recurrenceParentTaskId) return "Occurrence";
  return null;
}

function recurrenceState(task: ListBoardTask): "parent" | "occurrence" | "none" {
  if (task.recurrenceRuleId) return "parent";
  if (task.recurrenceParentTaskId) return "occurrence";
  return "none";
}

function derivedState(task: ListBoardTask): FixturePresentationState {
  if (task.completedAt) return "done";
  if (task.isOverdue) return "overdue";
  if (task.scheduledLocalDate) return "scheduled";
  return "normal";
}

function liveStateLabel(state: TimerStateKind | null | undefined): string | null {
  switch (state) {
    case "paused":
      return "Live · Paused";
    case "overtime_paused":
      return "Live · Overtime paused";
    case "running":
      return "Live · Running";
    case "overtime_running":
      return "Live · Overtime";
    case "break":
      return "Live · Break";
    case "time_up":
      return "Live · Time's up";
    case "idle":
    case null:
    case undefined:
      return null;
  }
}

function TaskActionButton({
  label,
  glyph,
  action,
  actionId,
  disabled = false,
}: {
  label: string;
  glyph: ActionIconName;
  action: () => void;
  actionId: "subtasks" | "notes" | "lane-left" | "lane-right";
  disabled?: boolean;
}) {
  return (
    <Tooltip content={label}>
      <button
        type="button"
        className="list-board-task__action-button motion-interactive"
        aria-label={label}
        data-task-action={actionId}
        draggable={false}
        disabled={disabled}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={action}
      >
        <ActionIcon name={glyph} size={14} />
      </button>
    </Tooltip>
  );
}

function TaskOverflowMenu({
  actions,
  scheduleActionLabel,
  quickRemoveScheduleLabel,
  confirmation,
}: {
  actions: TaskCardActions;
  scheduleActionLabel: "Schedule" | "Update Schedule" | "Update Recurring";
  quickRemoveScheduleLabel: string | null;
  confirmation?: TaskCardDeleteConfirmation;
}) {
  const rootRef = useRef<HTMLSpanElement>(null);
  const hadConfirmation = useRef(false);
  const confirming = Boolean(confirmation);
  useLayoutEffect(() => {
    if (confirmation?.pending) return;
    if (!confirming && !hadConfirmation.current) return;
    hadConfirmation.current = confirming;
    if (!rootRef.current?.querySelector('[role="menu"][data-open="true"]')) return;
    const control = rootRef.current.querySelector<HTMLButtonElement>(confirming
      ? '[data-task-delete-control="confirm"]' : '[data-destructive="true"]');
    control?.focus();
  }, [confirming, confirmation?.pending]);
  const hasMenuAction = Boolean(
    actions.onSchedule || actions.onRemoveSchedule || actions.onRemoveRecurring
    || actions.onChangeList || actions.onDuplicate || actions.onDelete,
  );
  if (!hasMenuAction) return null;

  return (
    <span
      ref={rootRef}
      className="list-board-task__overflow"
      data-task-action="overflow"
      onPointerDown={(event) => event.stopPropagation()}
    >
      <Menu
        triggerLabel="Task actions"
        align="end"
        trigger={<ActionIcon name="more" size={14} />}
        onDismiss={confirmation?.onCancel}
        dismissDisabled={confirmation?.pending}
      >
        {actions.onSchedule ? (
          <MenuItem disabled={confirming} onSelect={actions.onSchedule}>{scheduleActionLabel}</MenuItem>
        ) : null}
        {actions.onTags && <MenuItem disabled={confirming} onSelect={actions.onTags}>Tags</MenuItem>}
        {actions.onRemoveSchedule && quickRemoveScheduleLabel ? (
          <div
            className="list-board-task__quick-unschedule-row"
            data-task-schedule-quick-remove="true"
            role="group"
            aria-label={`Scheduled for ${quickRemoveScheduleLabel}`}
          >
            <span className="list-board-task__quick-unschedule-date">{quickRemoveScheduleLabel}</span>
            <MenuItem
              disabled={confirming}
              ariaLabel={`Remove schedule for ${quickRemoveScheduleLabel}`}
              onSelect={actions.onRemoveSchedule}
            >
              <span className="list-board-task__quick-unschedule-x"><ActionIcon name="close" /></span>
            </MenuItem>
          </div>
        ) : null}
        {actions.onRemoveSchedule ? (
          <div role="separator" className="overlay-menu__separator" data-task-schedule-quick-separator="true" />
        ) : null}
        {actions.onRemoveRecurring ? (
          <MenuItem disabled={confirming} onSelect={actions.onRemoveRecurring}>Remove Recurring</MenuItem>
        ) : null}
        {actions.onChangeList ? (
          <MenuItem disabled={confirming} onSelect={actions.onChangeList}>Change List</MenuItem>
        ) : null}
        {actions.onDuplicate ? (
          <MenuItem disabled={confirming} onSelect={actions.onDuplicate}>Duplicate</MenuItem>
        ) : null}
        {(actions.onDelete || confirmation) ? (
          <div role="separator" className="overlay-menu__separator" data-task-overflow-separator="true" />
        ) : null}
        {confirmation ? <InlineDeleteConfirmation confirmation={confirmation} /> : actions.onDelete ? (
          <MenuItem destructive closeOnSelect={false} onSelect={actions.onDelete}>Delete</MenuItem>
        ) : null}
      </Menu>
    </span>
  );
}

function TaskActionRail({
  actions,
  scheduleActionLabel,
  quickRemoveScheduleLabel,
  confirmation,
}: {
  actions: TaskCardActions;
  scheduleActionLabel: "Schedule" | "Update Schedule" | "Update Recurring";
  quickRemoveScheduleLabel: string | null;
  confirmation?: TaskCardDeleteConfirmation;
}) {
  return (
    <span className="list-board-task__actions" data-task-actions="source-hover-rail">
      <span className="list-board-task__action-position" data-task-action-position="subtasks">
        {actions.onSubtasks ? (
          <TaskActionButton
            label="Subtasks"
            glyph="list"
            action={actions.onSubtasks}
            actionId="subtasks"
            disabled={Boolean(confirmation)}
          />
        ) : null}
      </span>
      <span className="list-board-task__action-position" data-task-action-position="notes">
        {actions.onNotes ? (
          <TaskActionButton
            label="Notes"
            glyph="notes"
            action={actions.onNotes}
            actionId="notes"
            disabled={Boolean(confirmation)}
          />
        ) : null}
      </span>
      <span className="list-board-task__action-position" data-task-action-position="lane-left">
        {actions.onMoveLaneLeft ? (
          <TaskActionButton
            label="Move task one lane left"
            glyph="arrow-left"
            action={actions.onMoveLaneLeft}
            actionId="lane-left"
            disabled={Boolean(confirmation)}
          />
        ) : null}
      </span>
      <span className="list-board-task__action-position" data-task-action-position="lane-right">
        {actions.onMoveLaneRight ? (
          <TaskActionButton
            label="Move task one lane right"
            glyph="arrow-right"
            action={actions.onMoveLaneRight}
            actionId="lane-right"
            disabled={Boolean(confirmation)}
          />
        ) : null}
      </span>
      <span className="list-board-task__action-position" data-task-action-position="overflow">
        <TaskOverflowMenu
          actions={actions}
          scheduleActionLabel={scheduleActionLabel}
          quickRemoveScheduleLabel={quickRemoveScheduleLabel}
          confirmation={confirmation}
        />
      </span>
    </span>
  );
}

function InlineDeleteConfirmation({
  confirmation,
}: {
  confirmation: TaskCardDeleteConfirmation;
}) {
  return (
    <span
      className="list-board-task__delete-confirm"
      data-task-delete-confirm="inline"
      aria-label="Confirm permanent task deletion"
    >
      <button
        type="button"
        className="list-board-task__delete-confirm-action motion-interactive"
        data-task-delete-control="confirm"
        role="menuitem"
        data-menu-close-on-select="false"
        disabled={confirmation.pending}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={confirmation.onConfirm}
      >
        <svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
          <path d="M3 4h10M6 4V2h4v2M4 4l1 10h6l1-10M6.5 6v6M9.5 6v6" />
        </svg>
        {confirmation.pending ? "Deleting…" : "Confirm"}
      </button>
      <Tooltip content="Cancel delete">
        <button
          type="button"
          className="list-board-task__delete-cancel motion-interactive"
          aria-label="Cancel permanent task deletion"
          data-task-delete-control="cancel"
          role="menuitem"
          data-menu-close-on-select="false"
          disabled={confirmation.pending}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={confirmation.onCancel}
        >
          <ActionIcon name="close" />
        </button>
      </Tooltip>
      {confirmation.error ? (
        <span className="list-board-task__delete-error type-metadata" role="alert">
          {confirmation.error}
        </span>
      ) : null}
    </span>
  );
}

function InlineTitleEditor({ editor, done }: { editor: TaskCardTitleEditor; done: boolean }) {
  const inputRef = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => { if (editor.ready !== false) inputRef.current?.focus(); }, [editor.ready]);
  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!editor.pending && editor.ready !== false && !editor.conflict && !editor.error) editor.onSubmit();
  };
  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Escape" || event.defaultPrevented || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (!editor.pending) editor.onCancel();
  };

  return (
    <>
    <form
      className="list-board-task__title-row list-board-task__title-row--editing"
      data-task-title-editor="true"
      onSubmit={handleSubmit}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <span className="list-board-task__completion-slot" aria-hidden="true">
        <span className="list-board-task__completion-mark">{done ? <ActionIcon name="check" /> : null}</span>
      </span>
      <input
        className="list-board-task__title-input"
        data-task-title-control="input"
        aria-label="Task title"
        value={editor.value}
        onChange={(event) => editor.onChange(event.target.value)}
        onKeyDown={handleKeyDown}
        disabled={editor.pending || editor.ready === false}
        ref={inputRef}
      />
      <span className="list-board-task__action-slot" data-task-action-slot="reserved">
        <span className="list-board-task__title-edit-actions">
          <Tooltip content="Cancel title edit">
            <button
              type="button"
              className="list-board-task__action-button motion-interactive"
              aria-label="Cancel title edit"
              data-task-title-control="cancel"
              draggable={false}
              disabled={editor.pending}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={editor.onCancel}
            >
              <ActionIcon name="close" />
            </button>
          </Tooltip>
          <Tooltip content="Save task title">
            <button
              type="submit"
              className="list-board-task__action-button motion-interactive"
              aria-label="Save task title"
              data-task-title-control="save"
              draggable={false}
              disabled={editor.pending || editor.ready === false || editor.conflict || Boolean(editor.error)}
              onPointerDown={(event) => event.stopPropagation()}
            >
              <ActionIcon name="check" />
            </button>
          </Tooltip>
        </span>
      </span>
    </form>
    {editor.conflict || editor.error ? (
      <div className="task-notes__draft-conflict type-metadata" role="alert">
        {editor.error ?? ("Review your title draft against “" + editor.saved + "”.")}
        <button type="button" disabled={editor.pending} onClick={editor.error ? editor.onRefresh : editor.onKeep}>
          {editor.error ? "Reload draft" : "Keep draft"}
        </button>
      </div>
    ) : null}
    </>
  );
}

function MetricEditActions({ editor }: { editor: TaskCardMetricEditor }) {
  return (
    <span className="list-board-task__metric-edit-actions" data-task-metric-actions={editor.metric}>
      <Tooltip content="Cancel metric edit" boundarySelector=".list-board-task">
        <button
          type="button"
          className="list-board-task__action-button motion-interactive"
          aria-label="Cancel metric edit"
          data-task-metric-control="cancel"
          draggable={false}
          disabled={editor.pending}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={editor.onCancel}
        >
          <ActionIcon name="close" />
        </button>
      </Tooltip>
      <Tooltip content="Save metric" boundarySelector=".list-board-task">
        <button
          type="button"
          className="list-board-task__action-button motion-interactive"
          aria-label="Save metric"
          data-task-metric-control="save"
          draggable={false}
          disabled={editor.pending || editor.ready === false || editor.conflict || Boolean(editor.error)}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={editor.onSubmit}
        >
          <ActionIcon name="check" />
        </button>
      </Tooltip>
    </span>
  );
}

function MetricValue({
  metric,
  label,
  value,
  onEdit,
  editor,
  disabled = false,
}: {
  metric: TaskCardMetricKind;
  label: string;
  value: string;
  onEdit?: () => void;
  editor?: TaskCardMetricEditor;
  disabled?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const initialFocusRef = useRef(false);
  const editing = editor?.metric === metric;
  useLayoutEffect(() => {
    if (!editing) { initialFocusRef.current = false; return; }
    if (editor?.ready === false || editor?.pending || initialFocusRef.current) return;
    initialFocusRef.current = true;
    if (document.activeElement === document.body || document.activeElement === inputRef.current) inputRef.current?.focus();
  }, [editing, editor?.ready, editor?.pending]);
  if (editor?.metric === metric) {
    const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
      if (event.key === "Escape") {
        event.preventDefault();
        if (!editor.pending) editor.onCancel();
      } else if (event.key === "Enter") {
        event.preventDefault();
        if (!editor.pending && editor.ready !== false && !editor.conflict && !editor.error) editor.onSubmit();
      }
    };
    return (
      <span className="list-board-task__metric list-board-task__metric--editing" data-task-metric={metric}>
        <span>{label}:</span>
        <input
          className="list-board-task__metric-input timer-numerals"
          aria-label={`${label} duration in H:MM or H:MM:SS`}
          data-task-metric-control="input"
          data-task-metric-input={metric}
          ref={inputRef}
          value={editor.value}
          onChange={(event) => editor.onChange(event.target.value)}
          onKeyDown={handleKeyDown}
          onPointerDown={(event) => event.stopPropagation()}
          disabled={editor.pending || editor.ready === false}
          placeholder={metric === "estimate" ? "H:MM or H:MM:SS, or blank" : "H:MM or H:MM:SS"}
          autoFocus
        />
      </span>
    );
  }

  if (onEdit) {
    return (
      <button
        type="button"
        className="list-board-task__metric list-board-task__metric-button motion-interactive"
        aria-label={`Edit ${label}: ${value}`}
        data-task-metric={metric}
        data-task-metric-control="open"
        draggable={false}
        disabled={disabled}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={onEdit}
      >
        <span>{label}:</span> <strong>{value}</strong>
      </button>
    );
  }

  return (
    <span className="list-board-task__metric" data-task-metric={metric}>
      {label}: {value}
    </span>
  );
}

function InlineCreateState() {
  return (
    <div className="list-board-task__fixture-body" data-fixture-only-body="inline-create">
      <span className="list-board-task__fixture-helper type-metadata">Add a new task</span>
      <span className="list-board-task__fixture-input">Title</span>
      <span className="list-board-task__fixture-input">Est. time</span>
      <span className="list-board-task__fixture-footer type-metadata">
        <span>Cancel</span><strong>Confirm</strong>
      </span>
    </div>
  );
}

function NotesExpandedState() {
  return (
    <div className="list-board-task__fixture-body" data-fixture-only-body="notes-expanded">
      <span className="list-board-task__fixture-toolbar type-metadata" aria-hidden="true">
        <strong>B</strong><em>I</em><s>S</s><span>• List</span><span>1. List</span><span><ActionIcon name="undo" /></span><span><ActionIcon name="redo" /></span>
      </span>
      <p className="list-board-task__fixture-note">Review the launch notes and confirm the final checklist.</p>
      <span className="list-board-task__fixture-helper type-metadata">Links open only after explicit activation.</span>
    </div>
  );
}

function SubtasksExpandedState() {
  return (
    <div className="list-board-task__fixture-body" data-fixture-only-body="subtasks-expanded">
      <div className="list-board-task__subtask-summary">
        <span className="type-metadata">2/3 subtasks</span>
        <span className="list-board-task__subtask-progress" aria-label="2 of 3 subtasks complete"><span /></span>
      </div>
      <span className="list-board-task__subtask"><ActionIcon name="check" /><s>Collect references</s></span>
      <span className="list-board-task__subtask"><ActionIcon name="check" /><s>Draft outline</s></span>
      <span className="list-board-task__subtask"><ActionIcon name="circle" /><span>Review final copy</span></span>
    </div>
  );
}

function PausedEditableState({ task }: { task: ListBoardTask }) {
  return (
    <div className="list-board-task__fixture-body" data-fixture-only-body="paused-editable">
      <span className="list-board-task__paused-badge type-metadata">Paused · editable</span>
      <div className="list-board-task__editable-grid type-metadata">
        <span><small>EST</small><strong>{formatEstimate(task.estSeconds)}</strong></span>
        <span><small>Time Taken</small><strong>{formatTimeTaken(task.timeTakenSeconds, true)}</strong></span>
      </div>
      <span className="list-board-task__fixture-helper type-metadata">Authoritative timer state remains outside the renderer.</span>
    </div>
  );
}

function DestructiveConfirmState() {
  return (
    <div className="list-board-task__fixture-body list-board-task__fixture-body--destructive" data-fixture-only-body="destructive-confirm">
      <strong>Delete this task permanently?</strong>
      <span className="type-metadata">This presentation does not perform a deletion.</span>
      <span className="list-board-task__fixture-footer type-metadata"><span>Cancel</span><strong>Delete</strong></span>
    </div>
  );
}

export function TaskCard({
  onTagEditor,
  task,
  aggregateView,
  fixtureState,
  actions,
  onComplete,
  onTitleEdit,
  titleEditor,
  onEstimateEdit,
  onTimeTakenEdit,
  historyEnabled = false,
  historyTimezone,
  metricEditor,
  onScheduleEdit,
  scheduleEditorHost,
  notes,
  subtasks,
  liveState,
  hideTaskTimes = false,
  ordinal,
  deleteConfirmation,
  interactionDisabled = false,
}: TaskCardProps) {
  const state = fixtureState ?? derivedState(task);
  const titleOpenRef = useRef<HTMLButtonElement>(null);
  const titleWasEditing = useRef(false);
  const titleEditing = Boolean(titleEditor);
  useLayoutEffect(() => {
    const dismissed = titleWasEditing.current && !titleEditing;
    titleWasEditing.current = titleEditing;
    // The form's focused control may disappear after asynchronous discard or
    // save. Do not steal focus if the user moved elsewhere while it was pending.
    if (dismissed && document.activeElement === document.body) {
      titleOpenRef.current?.focus({ preventScroll: true });
    }
  }, [titleEditing]);
  const scheduled = scheduleLabel(task);
  const deadlineLabel = formatDeadline(task.deadline);
  const datesLabel = deadlineLabel
    ? [scheduled && "Do " + scheduled, "Deadline " + deadlineLabel].filter(Boolean).join(" · ")
    : scheduled;
  const repeatStatus = recurrenceLabel(task);
  const isFixtureOnly = fixtureState !== undefined;
  const showBaseContent = state !== "inline_create";
  const [tagsOpen, setTagsOpen] = useState(false);
  useLayoutEffect(() => {
    if (!tagsOpen || !onTagEditor) return;
    onTagEditor(task.id, true);
    return () => onTagEditor(task.id, false);
  }, [tagsOpen, task.id, onTagEditor]);
  const noteExpanded = Boolean(notes?.expanded);
  const subtaskExpanded = Boolean(subtasks?.model?.expanded);
  // Keep the pre-confirmation controls in place, but disable them while the
  // board reserves the destructive action. Removing callbacks changes layout.
  const cardControlsRef = useRef({ onComplete, onTitleEdit, onEstimateEdit, onTimeTakenEdit, onScheduleEdit });
  if (!interactionDisabled) cardControlsRef.current = { onComplete, onTitleEdit, onEstimateEdit, onTimeTakenEdit, onScheduleEdit };
  if (interactionDisabled) ({ onComplete, onTitleEdit, onEstimateEdit, onTimeTakenEdit, onScheduleEdit } = cardControlsRef.current);
  const menuActionsRef = useRef<TaskCardActions | undefined>(actions);
  // The board disables other edits during confirmation. Retain the same menu
  // composition while every sibling action is disabled, rather than unmounting
  // the open menu and moving destructive confirmation into the hover rail.
  if (!deleteConfirmation) menuActionsRef.current = actions;
  const effectiveActions = deleteConfirmation ? menuActionsRef.current : titleEditor || metricEditor || noteExpanded || subtaskExpanded
    ? undefined
    : actions ?? (
      isFixtureOnly && (state === "normal" || state === "action_revealed")
        ? FIXTURE_REORDER_ACTIONS
        : undefined
    );
  const hasActions = Boolean(
    deleteConfirmation
      || effectiveActions?.onSubtasks
      || effectiveActions?.onNotes
      || effectiveActions?.onMoveLaneLeft
      || effectiveActions?.onMoveLaneRight
      || effectiveActions?.onSchedule
      || effectiveActions?.onRemoveSchedule
      || effectiveActions?.onRemoveRecurring
      || effectiveActions?.onChangeList
      || effectiveActions?.onDuplicate
      || effectiveActions?.onDelete,
  );
  const liveLabel = liveStateLabel(liveState);
  const scheduleStateLabel = task.isOverdue
    ? repeatStatus ? `Overdue · ${repeatStatus}` : "Overdue"
    : !scheduled && deadlineLabel ? repeatStatus : repeatStatus ? `Scheduled · ${repeatStatus}` : "Scheduled";

  return (
    <article
      className="list-board-task"
      data-board-task="task-card"
      data-task-card-state={state}
      data-task-id={task.id}
      data-completed={task.completedAt ? "true" : "false"}
      data-task-actions-available={hasActions ? "true" : "false"}
      data-task-title-editing={titleEditor ? "true" : "false"}
      data-task-metric-editing={metricEditor?.metric ?? "none"}
      data-task-live-state={liveState ?? "none"}
      data-task-times-hidden={hideTaskTimes ? "true" : "false"}
      data-task-recurrence={recurrenceState(task)}
      data-task-notes-expanded={noteExpanded ? "true" : "false"}
      data-task-subtasks-expanded={subtaskExpanded ? "true" : "false"}
      data-task-schedule-expanded={scheduleEditorHost ? "true" : "false"}
      data-fixture-presentation={isFixtureOnly ? "true" : "false"}
      style={safeListAccent(task.listColor)}
      tabIndex={isFixtureOnly && state === "action_revealed" ? 0 : undefined}
    >
      {showBaseContent ? (
        <>
          {titleEditor ? (
            <InlineTitleEditor editor={titleEditor} done={state === "done"} />
          ) : (
            <div className="list-board-task__title-row">
              {ordinal !== undefined && state !== "done" ? (
                <span
                  className="list-board-task__completion-slot list-board-task__leading-slot"
                  data-task-leading-slot="ordinal-completion"
                >
                  <span className="list-board-task__ordinal" aria-hidden="true">{ordinal}</span>
                  {onComplete ? (
                    <button
                      type="button"
                      className="list-board-task__completion-button motion-interactive"
                      aria-label={`Complete task: ${task.title}`}
                      data-task-completion-control="complete"
                      disabled={interactionDisabled}
                      draggable={false}
                      onPointerDown={(event) => event.stopPropagation()}
                      onClick={onComplete}
                    >
                      <span className="list-board-task__completion-mark" />
                    </button>
                  ) : (
                    <span className="list-board-task__completion-preview" aria-hidden="true">
                      <span className="list-board-task__completion-mark" />
                    </span>
                  )}
                </span>
              ) : onComplete && state !== "done" ? (
                <button
                  type="button"
                  className="list-board-task__completion-slot list-board-task__completion-button motion-interactive"
                  aria-label={`Complete task: ${task.title}`}
                  data-task-completion-control="complete"
                  disabled={interactionDisabled}
                  draggable={false}
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={onComplete}
                >
                  <span className="list-board-task__completion-mark" />
                </button>
              ) : (
                <span className="list-board-task__completion-slot" aria-hidden="true">
                  <span className="list-board-task__completion-mark">{state === "done" ? <ActionIcon name="check" /> : null}</span>
                </span>
              )}
              {onTitleEdit ? (
                <button
                  type="button"
                  ref={titleOpenRef}
                  className="list-board-task__title list-board-task__title-button"
                  title={task.title}
                  aria-label={`Edit task title: ${task.title}`}
                  data-task-title-control="open"
                  disabled={interactionDisabled}
                  draggable={false}
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={onTitleEdit}
                >
                  {task.title}
                </button>
              ) : (
                <span className="list-board-task__title" title={task.title}>{task.title}</span>
              )}
              <span
                className="list-board-task__action-slot"
                data-task-action-slot="reserved"
                aria-hidden={hasActions || metricEditor ? undefined : true}
              >
                {!deleteConfirmation && metricEditor ? <MetricEditActions editor={metricEditor} /> : null}
                {effectiveActions && hasActions ? (
                  <TaskActionRail
                    actions={isFixtureOnly || !task.tags ? effectiveActions
                      : { ...effectiveActions, onTags: () => setTagsOpen(true) }}
                    scheduleActionLabel={task.recurrenceRuleId
                      ? "Update Recurring"
                      : scheduled || repeatStatus ? "Update Schedule" : "Schedule"}
                    quickRemoveScheduleLabel={effectiveActions.onRemoveSchedule ? scheduled : null}
                    confirmation={deleteConfirmation}
                  />
                ) : null}
              </span>
            </div>
          )}

          <TaskTags key={task.id} task={task} open={tagsOpen} disabled={interactionDisabled}
            expanded={Boolean(titleEditor || metricEditor || noteExpanded || subtaskExpanded || scheduleEditorHost)}
            onOpen={isFixtureOnly || !actions ? undefined : () => setTagsOpen(true)}
            onClose={() => setTagsOpen(false)} />

          {datesLabel ? (
            onScheduleEdit ? (
              <button
                type="button"
                className="list-board-task__schedule list-board-task__schedule-button type-metadata motion-interactive"
                data-overdue={task.isOverdue ? "true" : "false"}
                data-task-schedule-control="open"
                data-deadline={deadlineLabel ? "true" : undefined}
                title={deadlineLabel ? datesLabel : undefined}
                disabled={interactionDisabled}
                aria-label={`Edit task schedule: ${task.isOverdue ? "Overdue · " : ""}${datesLabel}${repeatStatus ? `, ${repeatStatus}` : ""}`}
                draggable={false}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={onScheduleEdit}
              >
                {scheduleStateLabel && <span>{scheduleStateLabel}</span>}
                <span>{datesLabel}</span>
              </button>
            ) : (
              <div className="list-board-task__schedule type-metadata" data-overdue={task.isOverdue ? "true" : "false"} data-deadline={deadlineLabel ? "true" : undefined}>
                {scheduleStateLabel && <span>{scheduleStateLabel}</span>}
                <span>{datesLabel}</span>
              </div>
            )
          ) : null}

          <div className="list-board-task__meta type-metadata">
            {aggregateView ? (
              <span className="list-board-task__list" title={[task.listTitle, liveLabel, repeatStatus].filter(Boolean).join(" · ")}>
                {task.listTitle}{liveLabel ? ` · ${liveLabel}` : ""}{repeatStatus ? ` · ${repeatStatus}` : ""}
              </span>
            ) : liveLabel ? (
              <span className="list-board-task__live-state">
                {liveLabel}{repeatStatus ? ` · ${repeatStatus}` : ""}
              </span>
            ) : onScheduleEdit && !datesLabel ? (
              <button
                type="button"
                className="list-board-task__schedule-trigger motion-interactive"
                data-task-schedule-control="open"
                disabled={interactionDisabled}
                draggable={false}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={onScheduleEdit}
              >
                {task.recurrenceRuleId
                  ? `${repeatStatus ?? "Repeats"} · Edit`
                  : repeatStatus === "Occurrence"
                    ? "Occurrence · Schedule"
                    : "Schedule / Repeat"}
              </button>
            ) : repeatStatus && !datesLabel ? (
              <span className="list-board-task__recurrence-marker">{repeatStatus}</span>
            ) : <span />}
            <span className="list-board-task__times">
              <MetricValue
                metric="estimate"
                label="Est"
                value={formatEstimate(task.estSeconds)}
                onEdit={onEstimateEdit}
                editor={metricEditor}
                disabled={interactionDisabled}
              />
              {historyEnabled && metricEditor?.metric !== "time_taken" ? (
                <TaskHistoryPopover key={task.id} taskId={task.id} surface="board" timeZone={historyTimezone}
                  value={formatTimeTaken(task.timeTakenSeconds, true)} disabled={interactionDisabled}
                  onAdjustTotal={onTimeTakenEdit} refreshToken={task.timeTakenSeconds} />
              ) : <MetricValue
                metric="time_taken"
                label="Taken"
                value={formatTimeTaken(task.timeTakenSeconds, true)}
                onEdit={onTimeTakenEdit}
                editor={metricEditor}
                disabled={interactionDisabled}
              />}
            </span>
          </div>

          {metricEditor && (metricEditor.conflict || metricEditor.error) ? (
            <div className="task-notes__draft-conflict type-metadata" role="alert">
              {metricEditor.error ?? "The saved duration or shared draft changed. Review before saving."}
              <button type="button" disabled={metricEditor.pending} onClick={metricEditor.error ? metricEditor.onRefresh : metricEditor.onKeep}>
                {metricEditor.error ? "Reload draft" : "Keep draft"}
              </button>
            </div>
          ) : null}
          {scheduleEditorHost ? <InlineTaskEditorMount host={scheduleEditorHost} /> : null}

          {notes ? (
            <TaskNotes
              taskId={task.id}
              listId={task.listId}
              taskTitle={task.title}
              expanded={notes.expanded}
              canExpand={notes.canExpand}
              readOnly={notes.readOnly}
              onToggleExpanded={notes.onToggleExpanded}
              onMutationStatus={notes.onMutationStatus}
              onRefreshBlocked={notes.onRefreshBlocked}
            />
          ) : null}

          {subtasks ? (
            <TaskSubtasks
              taskTitle={task.title}
              totalCount={task.subtaskTotalCount ?? 0}
              completedCount={task.subtaskCompletedCount ?? 0}
              model={subtasks.model}
              canExpand={subtasks.canExpand}
              onToggleExpanded={subtasks.onToggleExpanded}
              onCreateValueChange={subtasks.onCreateValueChange}
              onCreate={subtasks.onCreate}
              onStartEdit={subtasks.onStartEdit}
              onEditValueChange={subtasks.onEditValueChange}
              onSaveEdit={subtasks.onSaveEdit}
              onCancelEdit={subtasks.onCancelEdit}
              onToggleCompleted={subtasks.onToggleCompleted}
              onMove={subtasks.onMove}
              onDelete={subtasks.onDelete}
            />
          ) : null}
        </>
      ) : null}

      {state === "inline_create" ? <InlineCreateState /> : null}
      {state === "notes_expanded" ? <NotesExpandedState /> : null}
      {state === "subtasks_expanded" ? <SubtasksExpandedState /> : null}
      {state === "paused_editable" ? <PausedEditableState task={task} /> : null}
      {state === "destructive_confirm" ? <DestructiveConfirmState /> : null}
    </article>
  );
}

export type { FixturePresentationState as TaskCardFixtureState };
