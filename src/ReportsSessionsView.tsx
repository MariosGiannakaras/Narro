import { ActionIcon } from "./ActionIcon";
import { SessionIntervalEditor } from "./SessionIntervalEditor";
import { HistoryUndoControl } from "./HistoryUndoControl";
import { getSessionHistory, type SessionHistoryRow, type ReportSessionMutation } from "./reportsApi";
import { formatInvokeError } from "./diagnosticApi";
import { type KeyboardEvent as ReactKeyboardEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ReportListBadges } from "./ReportListBadges";
import { Menu, MenuItem } from "./overlayPrimitives";
import type { ReportsCalendarMonth } from "./ReportsOverviewView";
import type { ReportDatePreset } from "./reportOverviewPresentation";
import type { SearchPaletteTaskResult } from "./searchPaletteApi";
import { orderRecentSessionTasks } from "./recentSessionTaskChoices";
import { positionReportAddSession } from "./reportAddSessionPlacement";
import { listIconContrast } from "./listSpectrumColor";
import type { ReportPeriodCredit } from "./reportsApi";
import { ReportPeriodBreakdown } from "./ReportPeriodBreakdown";
import { ClassificationControls, type ClassificationControlsProps } from "./ReportClassificationControls";
import "./reportsOverview.css";
import "./reportsSessions.css";

const HEX_COLOR = /^#[0-9a-f]{6}$/i;

export type ReportsSessionViewRow = {
  id: string;
  taskId: string | null;
  taskTitle: string;
  listTitle: string | null;
  listColor?: string | null;
  kind: "work" | "break";
  ordinalLabel: string | null;
  dateKey: string;
  dateLabel: string;
  startLabel: string;
  endLabel: string;
  endTimeValue: string;
  durationLabel: string;
  durationDetail?: string;
  unallocatedDetail?: string;
  updatedAt: string;
  initiallyEditing?: boolean;
  /** Native rows use the full, shared history editor; frozen fixtures retain the original layout. */
  historyTimeZone?: string;
};

export type ReportsSessionGroup = {
  dateKey: string;
  label: string;
  rows: ReportsSessionViewRow[];
};

export type ReportsSessionsListOption = {
  id: string | null;
  title: string;
  color?: string | null;
};

export type ReportsSessionsSummaryView = {
  totalTime: string;
  totalTasks: string;
  totalSessions: string;
};

export type ReportsTaskDetailView = {
  taskId: string;
  taskTitle: string;
  listTitle: string;
  listColor?: string | null;
  totalTime: string;
  totalSessions: string;
  rows: ReportsSessionViewRow[];
};

export type ReportsAddSessionDraft = {
  taskId: string;
  dateKey: string;
  startTime: string;
  endTime: string;
  durationLabel: string;
};

type DateRangePickerProps = {
  months: ReportsCalendarMonth[];
  onSelectPreset: (preset: ReportDatePreset) => void;
  onSelectDay: (dateKey: string) => void;
  onPreviousMonth: () => void;
  onNextMonth: () => void;
  onPreviousYear: () => void;
  onNextYear: () => void;
  onCancel: () => void;
  onApply: () => void;
};

function DateRangePicker({
  months,
  onSelectPreset,
  onSelectDay,
  onPreviousMonth,
  onNextMonth,
  onPreviousYear,
  onNextYear,
  onCancel,
  onApply,
}: DateRangePickerProps) {
  return (
    <div
      className="reports-overview__date-popover"
      role="dialog"
      aria-label="Choose report date range"
      data-report-date-picker="true"
    >
      <div className="reports-overview__date-presets">
        {(["Today", "Yesterday", "This week", "Last 30 days", "Last 60 days", "Last 90 days"] as const).map((preset) => (
          <button type="button" key={preset} onClick={() => onSelectPreset(preset)}>{preset}</button>
        ))}
      </div>
      <div className="reports-overview__calendars">
        {months.map((month, monthIndex) => (
          <section className="reports-overview__calendar" key={month.label}>
            <header>
              <button
                type="button"
                aria-label="Previous year"
                onClick={onPreviousYear}
                disabled={monthIndex !== 0}
              ><ActionIcon name="chevrons-left" /></button>
              <button
                type="button"
                aria-label="Previous month"
                onClick={onPreviousMonth}
                disabled={monthIndex !== 0}
              ><ActionIcon name="chevron-left" /></button>
              <strong>{month.label}</strong>
              <button
                type="button"
                aria-label="Next month"
                onClick={onNextMonth}
                disabled={monthIndex !== months.length - 1}
              ><ActionIcon name="chevron-right" /></button>
              <button
                type="button"
                aria-label="Next year"
                onClick={onNextYear}
                disabled={monthIndex !== months.length - 1}
              ><ActionIcon name="chevrons-right" /></button>
            </header>
            <div className="reports-overview__weekdays" aria-hidden="true">
              {["S", "M", "T", "W", "T", "F", "S"].map((label, index) => (
                <span key={index}>{label}</span>
              ))}
            </div>
            <div className="reports-overview__calendar-days">
              {month.weeks.flat().map((day) => (
                <button
                  type="button"
                  key={day.key}
                  className={[
                    day.muted ? "is-muted" : "",
                    day.selected ? "is-selected" : "",
                    day.edge === "start" ? "is-start" : "",
                    day.edge === "end" ? "is-end" : "",
                  ].filter(Boolean).join(" ")}
                  onClick={() => day.dateKey && onSelectDay(day.dateKey)}
                  disabled={!day.dateKey}
                >
                  {day.label}
                </button>
              ))}
            </div>
          </section>
        ))}
      </div>
      <div className="reports-overview__date-actions">
        <button type="button" onClick={onCancel}>Cancel</button>
        <button type="button" className="reports-overview__date-apply" onClick={onApply}>Apply</button>
      </div>
    </div>
  );
}

function SessionRow({
  row,
  pending,
  onCommitEndTime,
  onHistoryBegin, onHistoryPending, onHistoryCommitted,
  onOpenDetail,
  onDelete,
  showDetailAction = true,
}: {
  row: ReportsSessionViewRow;
  pending: boolean;
  onCommitEndTime: (row: ReportsSessionViewRow, endTime: string) => Promise<boolean>;
  onHistoryBegin?: (id: string) => boolean;
  onHistoryPending?: (id: string, pending: boolean) => void;
  onHistoryCommitted?: (saved: ReportSessionMutation) => void;
  onOpenDetail: (taskId: string, opener: HTMLButtonElement) => void;
  onDelete: (row: ReportsSessionViewRow) => void;
  showDetailAction?: boolean;
}) {
  const actionTriggerRef = useRef<HTMLButtonElement>(null);
  const [editing, setEditing] = useState(Boolean(row.initiallyEditing));
  const [endTime, setEndTime] = useState(row.endTimeValue);
  const [fullEdit, setFullEdit] = useState<{ id: string; version: string } | null>(null);
  const [fullHistory, setFullHistory] = useState<SessionHistoryRow | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyPending, setHistoryPending] = useState(false);
  const historyOpener = useRef<HTMLButtonElement>(null);
  const closeFullHistory = () => {
    setFullEdit(null); setFullHistory(null); setHistoryError(null);
    historyOpener.current?.focus({ preventScroll: true });
  };
  useEffect(() => {
    if (!fullEdit) return;
    let disposed = false;
    setFullHistory(null); setHistoryError(null);
    void getSessionHistory(fullEdit.id).then(history => {
      if (disposed) return;
      if (history.session.id !== fullEdit.id || history.session.updatedAt !== fullEdit.version || !history.session.endedAt) {
        setHistoryError("This session changed. Close the editor and reopen it."); return;
      }
      setFullHistory(history);
    }).catch(failure => { if (!disposed) setHistoryError(formatInvokeError(failure)); });
    return () => { disposed = true; };
  }, [fullEdit]);

  const commit = async () => {
    if (endTime === row.endTimeValue) {
      setEditing(false);
      return;
    }
    const ok = await onCommitEndTime(row, endTime);
    if (ok) setEditing(false);
  };

  return (
    <article
      className="reports-sessions__row"
      data-report-session-row={row.id}
      data-session-kind={row.kind}
    >
      <div className="reports-sessions__identity">
        <strong>{row.taskTitle}</strong>
        <span className="reports-sessions__list-chip">
          <i style={{ backgroundColor: row.listColor ?? "var(--color-accent-solid)" }} aria-hidden="true" />
          {row.listTitle ?? (row.kind === "break" ? "Break" : "Unknown list")}
        </span>
      </div>
      <span className="reports-sessions__ordinal">
        {row.ordinalLabel ?? (row.kind === "break" ? "Break" : "—")}
      </span>
      <span className="reports-sessions__date">{row.dateLabel}</span>
      <span className="reports-sessions__time">{row.startLabel}</span>
      <span className="reports-sessions__arrow"><ActionIcon name="arrow-right" /></span>
      <span className="reports-sessions__time reports-sessions__time--end">
        {editing ? (
          <span className="reports-sessions__inline-editor">
            <input
              type="time"
              aria-label={`End time for ${row.taskTitle}`}
              value={endTime}
              disabled={pending}
              onChange={(event) => setEndTime(event.target.value)}
            />
            <button
              type="button"
              className="reports-sessions__inline-confirm"
              aria-label="Save session end time"
              disabled={pending}
              onClick={() => void commit()}
            ><ActionIcon name="check" /></button>
          </span>
        ) : (
          <button
            type="button"
            className="reports-sessions__editable-time"
            ref={historyOpener}
            aria-expanded={row.historyTimeZone ? fullEdit !== null : undefined}
            onClick={() => {
              if (row.historyTimeZone) {
                if (fullEdit) closeFullHistory();
                else setFullEdit({ id: row.id, version: row.updatedAt });
              } else {
                setEndTime(row.endTimeValue);
                setEditing(true);
              }
            }}
            disabled={pending || historyPending}
          >
            {row.endLabel}
          </button>
        )}
      </span>
      <strong className="reports-sessions__duration" title={[row.durationDetail, row.unallocatedDetail].filter(Boolean).join("; ") || undefined}
        tabIndex={row.durationDetail || row.unallocatedDetail ? 0 : undefined}
        aria-label={[row.durationLabel, row.durationDetail, row.unallocatedDetail].filter(Boolean).join("; ")}>
        {row.durationLabel}{row.durationDetail || row.unallocatedDetail ? <span className="reports-period__row-note" aria-hidden="true"> *</span> : null}
        {row.durationDetail || row.unallocatedDetail ? <span className="reports-period__row-detail" aria-hidden="true">{[row.durationDetail, row.unallocatedDetail].filter(Boolean).join("; ")}</span> : null}
      </strong>
      <Menu
        triggerButtonRef={actionTriggerRef}
        triggerLabel={`Session actions for ${row.taskTitle}`}
        align="end"
        trigger={<ActionIcon name="more" />}
      >
        {showDetailAction ? (
          <MenuItem
            disabled={pending || row.taskId === null}
            onSelect={() => {
              // The focused menu item disappears when the menu closes. Retain the
              // persistent row trigger, not whichever element currently has focus.
              if (row.taskId && actionTriggerRef.current) onOpenDetail(row.taskId, actionTriggerRef.current);
            }}
          >
            Edit
          </MenuItem>
        ) : null}
        <MenuItem destructive disabled={pending || historyPending || fullEdit !== null} onSelect={() => onDelete(row)}>
          Delete
        </MenuItem>
      </Menu>
      {fullEdit && row.historyTimeZone && (fullHistory ? (
        <SessionIntervalEditor key={fullEdit.id + fullEdit.version} taskId={row.taskId} history={fullHistory}
          timeZone={row.historyTimeZone} onBegin={onHistoryBegin ? () => onHistoryBegin(row.id) : undefined}
           onPendingChange={value => { setHistoryPending(value); onHistoryPending?.(row.id, value); }}
          onCancel={closeFullHistory} onCommitted={saved => { closeFullHistory(); onHistoryCommitted?.(saved); }} />
      ) : <div className="session-history-editor-load">
        <span role={historyError ? "alert" : "status"}>{historyError ?? "Loading session history…"}</span>
        <button type="button" onClick={closeFullHistory}>Cancel</button>
      </div>)}
    </article>
  );
}

export function ReportTaskSessionsDialog({
  detail,
  pendingSessionId,
  covered = false,
  returnFocusTarget,
  onClose,
  onAddSession,
  onCommitEndTime,
  onHistoryBegin, onHistoryPending, onHistoryCommitted, onHistoryUndoCommitted, historyUndoRevision,
  onDelete,
}: {
  detail: ReportsTaskDetailView;
  pendingSessionId: string | null;
  covered?: boolean;
  returnFocusTarget?: HTMLElement | null;
  onClose: () => void;
  onAddSession: (taskId: string, opener?: HTMLElement) => void;
  onCommitEndTime: (row: ReportsSessionViewRow, endTime: string) => Promise<boolean>;
  onHistoryBegin?: (id: string) => boolean;
  onHistoryPending?: (id: string, pending: boolean) => void;
  onHistoryCommitted?: (saved: ReportSessionMutation) => void;
  onHistoryUndoCommitted?: (taskId: string | null) => void | Promise<void>;
  historyUndoRevision?: number;
  onDelete: (row: ReportsSessionViewRow) => void;
}) {
  const dialogRef = useRef<HTMLElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const addButtonRef = useRef<HTMLButtonElement>(null);
  const nestedReturnPendingRef = useRef(false);
  const openerRef = useRef<HTMLElement | null>(null);
  const pending = pendingSessionId !== null;

  useEffect(() => {
    const current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    // Nested Add keeps this owner mounted, preserving its actual button opener.
    openerRef.current = returnFocusTarget?.isConnected ? returnFocusTarget : current;
    closeButtonRef.current?.focus();
    return () => {
      if (openerRef.current?.isConnected) openerRef.current.focus();
    };
  }, []);

  useEffect(() => {
    if (pending && !covered) dialogRef.current?.focus();
  }, [pending, covered]);

  useEffect(() => {
    if (covered) nestedReturnPendingRef.current = true;
    if (nestedReturnPendingRef.current && !covered && !pending) {
      nestedReturnPendingRef.current = false;
      addButtonRef.current?.focus();
    }
  }, [covered, pending]);

  function handleDetailKeyDown(event: ReactKeyboardEvent<HTMLElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (!pending) onClose();
      return;
    }
    if (event.key !== "Tab" || !dialogRef.current) return;
    const focusable = focusableDialogElements(dialogRef.current);
    if (focusable.length === 0) {
      event.preventDefault();
      dialogRef.current.focus();
      return;
    }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement;
    if (!dialogRef.current.contains(active) || active === dialogRef.current) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    } else if (event.shiftKey && active === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  }

  return (
    <div className="reports-sessions__backdrop" role="presentation" data-report-session-detail="true"
      hidden={covered} inert={covered} aria-hidden={covered ? true : undefined}>
      <section ref={dialogRef} className="reports-sessions__detail" role="dialog"
        aria-modal={covered ? undefined : true} aria-labelledby="report-task-sessions-title" tabIndex={-1}
        onKeyDown={handleDetailKeyDown} data-report-session-detail-dialog="true">
        <header className="reports-sessions__detail-header">
          <div>
            <h2 id="report-task-sessions-title">{detail.taskTitle}</h2>
            <span className="reports-sessions__list-chip">
              <i style={{ backgroundColor: detail.listColor ?? "var(--color-accent-solid)" }} aria-hidden="true" />
              {detail.listTitle}
            </span>
          </div>
          <div className="reports-sessions__detail-summary">
            <strong>{detail.totalSessions} Sessions</strong>
            <span>{detail.totalTime}</span>
          </div>
          <button ref={closeButtonRef} type="button" aria-label="Close task session detail"
            disabled={pending} onClick={() => { if (!pending) onClose(); }}><ActionIcon name="close" /></button>
        </header>
        <div className="reports-sessions__detail-actions">
          <button type="button" className="reports-sessions__primary" disabled={pending}
            ref={addButtonRef}
            onClick={(event) => { if (!pending) onAddSession(detail.taskId, event.currentTarget); }}>
            + Add Session
          </button>
          {onHistoryBegin && !covered && <HistoryUndoControl taskId={detail.taskId} disabled={pending} refreshKey={historyUndoRevision}
            onBegin={() => onHistoryBegin("undo")} onPendingChange={value => onHistoryPending?.("undo", value)}
            onCommitted={onHistoryUndoCommitted} />}
        </div>
        <div className="reports-sessions__detail-list">
          {detail.rows.map((row) => (
            <SessionRow
              key={row.id}
              row={row}
              pending={pendingSessionId === row.id}
              onCommitEndTime={onCommitEndTime}
               onHistoryBegin={onHistoryBegin} onHistoryPending={onHistoryPending} onHistoryCommitted={onHistoryCommitted}
              onOpenDetail={() => undefined}
              onDelete={onDelete}
              showDetailAction={false}
            />
          ))}
        </div>
      </section>
    </div>
  );
}

export function focusableDialogElements(container: HTMLElement): HTMLElement[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ),
  ).filter((element) => {
    // A CSS-hidden or inert menu trigger can match the selector but cannot
    // receive keyboard focus. Do not use such nodes as Tab wrap endpoints.
    if (element.tabIndex < 0 || element.closest("[hidden], [inert]")) return false;
    if (element.getClientRects().length === 0) return false;
    const style = getComputedStyle(element);
    return style.visibility !== "hidden" && style.visibility !== "collapse";
  });
}

export function ReportAddSessionDialog({
  returnFocusTarget,
  tasks,
  draft,
  pending,
  error,
  onDraftChange,
  onClose,
  onCommit,
  sharedTimeZone, onHistoryBegin, onHistoryPending, onHistoryCommitted,
}: {
  sharedTimeZone?: string;
  onHistoryBegin?: (id: string) => boolean;
  onHistoryPending?: (id: string, pending: boolean) => void;
  onHistoryCommitted?: (saved: ReportSessionMutation) => void;
  returnFocusTarget?: HTMLElement | null;
  tasks: SearchPaletteTaskResult[];
  draft: ReportsAddSessionDraft;
  pending: boolean;
  error: string | null;
  onDraftChange: (next: ReportsAddSessionDraft) => void;
  onClose: () => void;
  onCommit: () => void;
}) {
  const [query, setQuery] = useState("");
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerPlacement, setPickerPlacement] = useState({ above: false, maxHeight: 280 });
  const [anchorPosition, setAnchorPosition] = useState<{ left: number; top: number } | null>(null);
  const orderedTasks = useMemo(() => orderRecentSessionTasks(tasks), [tasks]);
  const filtered = orderedTasks.filter((task) => task.title.toLowerCase().includes(query.trim().toLowerCase()));
  const selected = tasks.find((task) => task.id === draft.taskId) ?? null;

  const dialogRef = useRef<HTMLElement>(null);
  const pickerAnchorRef = useRef<HTMLDivElement>(null);
  const pickerTriggerRef = useRef<HTMLButtonElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const pickerRef = useRef<HTMLDivElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    // Pointer activation may leave Back focused. The opening event owns identity.
    openerRef.current = returnFocusTarget?.isConnected ? returnFocusTarget : current;
    pickerTriggerRef.current?.focus();
    return () => { if (openerRef.current?.isConnected) openerRef.current.focus(); };
  }, [returnFocusTarget]);

  useEffect(() => {
    if (pending) {
      setPickerOpen(false);
      dialogRef.current?.focus();
    }
  }, [pending]);

  // The original SS-H17 Add Session is anchored beneath the actual invoking
  // control, not centered. Measure only during a real open/resize/selection;
  // retain a centered modal fallback if the opener has since been detached.
  useLayoutEffect(() => {
    const position = () => {
      const rect = returnFocusTarget?.getBoundingClientRect();
      const panel = dialogRef.current;
      // In the nested Task Sessions → Add flow the parent detail dialog is
      // intentionally hidden/inert, yet its opener remains isConnected. A
      // detached OR visually suppressed opener has no meaningful anchor.
      // Falling back to the centered accessible modal protects this path.
      if (!rect || !returnFocusTarget?.isConnected || !panel
        || returnFocusTarget.closest("[hidden], [inert]")
        || returnFocusTarget.getClientRects().length === 0
        || rect.width <= 0 || rect.height <= 0) {
        setAnchorPosition(null);
        return;
      }
      const next = positionReportAddSession(rect, {
        width: panel.offsetWidth,
        height: panel.offsetHeight,
      }, { width: window.innerWidth, height: window.innerHeight });
      setAnchorPosition((current) =>
        current?.left === next.left && current.top === next.top ? current : next);
    };
    position();
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);
    return () => {
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position, true);
    };
  }, [returnFocusTarget, draft.taskId, pickerOpen, pending, error]);

  useEffect(() => {
    if (!pickerOpen || pending) return;
    searchInputRef.current?.focus();
    const onOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !pickerAnchorRef.current?.contains(event.target)) {
        setPickerOpen(false);
      }
    };
    document.addEventListener("pointerdown", onOutside);
    return () => document.removeEventListener("pointerdown", onOutside);
  }, [pickerOpen, pending]);

  useLayoutEffect(() => {
    if (!pickerOpen || pending) return;
    const place = () => {
      const anchor = pickerAnchorRef.current?.getBoundingClientRect();
      if (!anchor) return;
      const below = Math.max(0, window.innerHeight - anchor.bottom - 8);
      const above = Math.max(0, anchor.top - 8);
      const useAbove = below < 160 && above > below;
      setPickerPlacement({ above: useAbove, maxHeight: Math.min(280, useAbove ? above : below) });
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [pickerOpen, pending]);

  function handlePickerKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (pending) return;
    const options = Array.from(pickerRef.current?.querySelectorAll<HTMLButtonElement>('[role="option"]:not([disabled])') ?? []);
    if (!options.length || !["ArrowDown", "ArrowUp", "Home", "End", "Enter"].includes(event.key)) return;
    const index = options.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === "Enter") {
      // Enter from the search box selects the first visible match; Enter
      // on an option preserves its explicit selection. No result => no action.
      event.preventDefault();
      (index >= 0 ? options[index] : options[0]).click();
      return;
    }
    event.preventDefault();
    const next = event.key === "Home" ? 0 : event.key === "End" ? options.length - 1
      : event.key === "ArrowDown" ? (index + 1) % options.length
      : index <= 0 ? options.length - 1 : index - 1;
    options[next].focus({ preventScroll: true });
    options[next].scrollIntoView({ block: "nearest" });
  }

  function closePicker() {
    setPickerOpen(false);
    pickerTriggerRef.current?.focus();
  }

  function chooseTask(taskId: string) {
    if (pending) return;
    onDraftChange({ ...draft, taskId });
    setQuery("");
    closePicker();
  }

  function requestClose() {
    if (!pending) onClose();
  }

  function handleAddSessionKeyDown(event: ReactKeyboardEvent<HTMLElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      if (pickerOpen && !pending) closePicker();
      else requestClose();
      return;
    }
    if (event.key !== "Tab" || !dialogRef.current) return;

    const focusable = focusableDialogElements(dialogRef.current);
    if (focusable.length === 0) {
      event.preventDefault();
      dialogRef.current.focus();
      return;
    }

    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement;
    if (!dialogRef.current.contains(active) || active === dialogRef.current) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    } else if (event.shiftKey && active === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  }

  return (
    <div className="reports-sessions__backdrop" role="presentation" data-report-add-session="true">
      <section
        ref={dialogRef}
        className="reports-sessions__add-dialog"
        data-report-add-anchored={anchorPosition ? "true" : "false"}
        style={anchorPosition ? { left: anchorPosition.left, top: anchorPosition.top } : undefined}
        role="dialog"
        aria-modal="true"
        aria-labelledby="report-add-session-title"
        tabIndex={-1}
        onKeyDown={handleAddSessionKeyDown}
      >
        <header>
          <h2 id="report-add-session-title">Add Session</h2>
          <button type="button" aria-label="Close Add Session" disabled={pending} onClick={requestClose}><ActionIcon name="close" /></button>
        </header>

        <div className="reports-sessions__field reports-sessions__task-selector" ref={pickerAnchorRef}>
          <span>Task</span>
          <button
            ref={pickerTriggerRef}
            type="button"
            className="reports-sessions__task-selector-trigger motion-interactive"
            data-report-task-selector-trigger="true"
            aria-label="Select task for session"
            aria-haspopup="listbox"
            aria-expanded={pickerOpen}
            disabled={pending}
            onClick={() => setPickerOpen((current) => !current)}
          >
            <span>{selected?.title ?? "Select tasks..."}</span>
            <ActionIcon name={pickerOpen ? "chevron-up" : "chevron-down"} />
          </button>
          {pickerOpen && !pending ? (
            <div ref={pickerRef} className="reports-sessions__task-selector-popover" data-report-task-picker-open="true"
              data-picker-above={pickerPlacement.above ? "true" : "false"}
              style={{ maxHeight: pickerPlacement.maxHeight }} onKeyDown={handlePickerKeyDown}>
              <input
                ref={searchInputRef}
                type="search"
                placeholder="Select tasks..."
                aria-label="Search recent tasks"
                value={query}
                disabled={pending}
                onChange={(event) => setQuery(event.target.value)}
              />
              <div className="reports-sessions__task-picker" role="listbox" aria-label="Recent Tasks">
                <strong>Recent Tasks</strong>
                {filtered.length === 0 ? (
                  <p className="reports-sessions__task-picker-empty" role="status">No matching tasks</p>
                ) : null}
                {filtered.slice(0, 12).map((task) => (
                  <button
                    type="button"
                    role="option"
                    aria-selected={draft.taskId === task.id}
                    key={task.id}
                    disabled={pending}
                    onClick={() => chooseTask(task.id)}
                  >
                    <span>{task.title}</span>
                    <small className="reports-sessions__task-picker-list"
                      data-session-task-list-badge="true" title={task.listTitle}>
                      <i aria-hidden="true" style={{
                        backgroundColor: task.listColor && HEX_COLOR.test(task.listColor) ? task.listColor : "var(--color-accent-solid)",
                        color: task.listColor && HEX_COLOR.test(task.listColor) ? listIconContrast(task.listColor) : "var(--color-text-primary)",
                      }}>{task.listTitle.trim().charAt(0).toUpperCase() || "L"}</i>
                      <span className="reports-sessions__task-picker-list-label">{task.listTitle}</span>
                    </small>
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </div>

        {selected ? (
          <div className="reports-sessions__add-fields">
            <p className="reports-sessions__selected-task">
              <strong title={selected.title}>{selected.title}</strong>
              <span title={selected.listTitle}>{selected.listTitle}</span>
            </p>
            {sharedTimeZone ? <SessionIntervalEditor key={draft.taskId} taskId={draft.taskId} timeZone={sharedTimeZone}
              onBegin={onHistoryBegin ? () => onHistoryBegin("add") : undefined}
              onPendingChange={value => onHistoryPending?.("add", value)}
              onCancel={requestClose} onCommitted={saved => onHistoryCommitted?.(saved)} /> : <>
            <label className="reports-sessions__field">
              <span>Date</span>
              <input
                type="date"
                value={draft.dateKey}
                disabled={pending}
                onChange={(event) => onDraftChange({ ...draft, dateKey: event.target.value })}
              />
            </label>
            <label className="reports-sessions__field">
              <span>Start</span>
              <input
                type="time"
                value={draft.startTime}
                disabled={pending}
                onChange={(event) => onDraftChange({ ...draft, startTime: event.target.value })}
              />
            </label>
            <label className="reports-sessions__field">
              <span>End</span>
              <input
                type="time"
                value={draft.endTime}
                disabled={pending}
                onChange={(event) => onDraftChange({ ...draft, endTime: event.target.value })}
              />
            </label>
            <p className="reports-sessions__computed-duration">Duration <strong>{draft.durationLabel}</strong></p>
            </>}
          </div>
        ) : null}

        {error ? <p className="reports-sessions__error" role="alert">{error}</p> : null}
        {!sharedTimeZone || !selected ? <footer>
          <button type="button" disabled={pending} onClick={requestClose}>Cancel</button>
          <button
            type="button"
            className="reports-sessions__primary"
            disabled={pending || !draft.taskId}
            onClick={onCommit}
          >
            {pending ? "Adding…" : "Add Session"}
          </button>
        </footer> : null}
      </section>
    </div>
  );
}

export type ReportsSessionsViewProps = {
  classification?: ClassificationControlsProps;
  periodCredit?: ReportPeriodCredit;
  adjustments?: { id: string; date: string; delta: string }[];
  summary: ReportsSessionsSummaryView;
  groups: ReportsSessionGroup[];
  listLabel: string;
  selectedListIds: string[];
  listOptions: ReportsSessionsListOption[];
  rangeLabel: string;
  calendarMonths: ReportsCalendarMonth[];
  showBreakSessions: boolean;
  listFilterOpen: boolean;
  datePickerOpen: boolean;
  pendingSessionId: string | null;
  exportPending?: boolean;
  onBack?: () => void;
  onOpenOverview: () => void;
  onOpenAddSession: (opener: HTMLElement) => void;
  onExport?: () => void;
  onToggleBreakSessions: () => void;
  onToggleListFilter: () => void;
  onToggleListSelection: (listId: string | null) => void;
  onToggleDatePicker: () => void;
  onSelectDatePreset: (preset: ReportDatePreset) => void;
  onSelectCalendarDay: (dateKey: string) => void;
  onPreviousCalendarMonth: () => void;
  onNextCalendarMonth: () => void;
  onPreviousCalendarYear: () => void;
  onNextCalendarYear: () => void;
  onCancelDateRange: () => void;
  onApplyDateRange: () => void;
  onCommitEndTime: (row: ReportsSessionViewRow, endTime: string) => Promise<boolean>;
  onHistoryBegin?: (id: string) => boolean;
  onHistoryPending?: (id: string, pending: boolean) => void;
  onHistoryCommitted?: (saved: ReportSessionMutation) => void;
  onHistoryUndoCommitted?: (taskId: string | null) => void | Promise<void>;
  historyUndoRevision?: number;
  onOpenDetail: (taskId: string, opener: HTMLButtonElement) => void;
  onDelete: (row: ReportsSessionViewRow) => void;
};

export function ReportsSessionsView({
  classification,
  periodCredit,
  adjustments,
  summary,
  groups,
  listLabel,
  selectedListIds,
  listOptions,
  rangeLabel,
  calendarMonths,
  showBreakSessions,
  listFilterOpen,
  datePickerOpen,
  pendingSessionId,
  exportPending = false,
  onBack,
  onOpenOverview,
  onOpenAddSession,
  onExport,
  onToggleBreakSessions,
  onToggleListFilter,
  onToggleListSelection,
  onToggleDatePicker,
  onSelectDatePreset,
  onSelectCalendarDay,
  onPreviousCalendarMonth,
  onNextCalendarMonth,
  onPreviousCalendarYear,
  onNextCalendarYear,
  onCancelDateRange,
  onApplyDateRange,
  onCommitEndTime,
  onHistoryBegin, onHistoryPending, onHistoryCommitted, onHistoryUndoCommitted, historyUndoRevision,
  onOpenDetail,
  onDelete,
}: ReportsSessionsViewProps) {
  const listTrigger = useRef<HTMLButtonElement>(null);
  const rangeTrigger = useRef<HTMLButtonElement>(null);
  const filters = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const selector = datePickerOpen
      ? ".reports-overview__date-presets button"
      : listFilterOpen ? '[role="option"]' : null;
    if (selector) filters.current?.querySelector<HTMLButtonElement>(selector)?.focus({ preventScroll: true });
  }, [datePickerOpen, listFilterOpen]);

  function finishRange(commit: () => void) {
    commit();
    rangeTrigger.current?.focus({ preventScroll: true });
  }

  function handleFilterKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key !== "Escape" || (!listFilterOpen && !datePickerOpen)) return;
    event.preventDefault();
    event.stopPropagation();
    if (datePickerOpen) {
      finishRange(onCancelDateRange);
    } else {
      onToggleListFilter();
      listTrigger.current?.focus({ preventScroll: true });
    }
  }

  return (
    <section className="reports-overview reports-sessions" data-reports-sessions="true">
      <header className="reports-overview__header">
        <div className="reports-overview__title-row">
          <button type="button" className="reports-overview__back" onClick={onBack}><ActionIcon name="arrow-left" /> Back</button>
          <h1>Reports</h1>
        </div>
        <div className="reports-sessions__top-actions">
          {onHistoryBegin && <HistoryUndoControl disabled={pendingSessionId !== null} refreshKey={historyUndoRevision}
            onBegin={() => onHistoryBegin("undo")} onPendingChange={value => onHistoryPending?.("undo", value)}
            onCommitted={onHistoryUndoCommitted} />}
          <button type="button" className="reports-sessions__primary" onClick={(event) => onOpenAddSession(event.currentTarget)}>+ Add Session</button>
          <button
            type="button"
            className="reports-overview__export"
            onClick={onExport}
            disabled={exportPending || !onExport}
            aria-busy={exportPending}
          >
            Export .csv
          </button>
        </div>
      </header>

      <div className="reports-overview__tabs" role="tablist" aria-label="Reports">
        <button type="button" role="tab" aria-selected="false" onClick={onOpenOverview}>Overview</button>
        <button type="button" role="tab" aria-selected="true">Sessions <span>Beta</span></button>
      </div>

      <div className="reports-sessions__filters" ref={filters} onKeyDown={handleFilterKeyDown}>
        <div className="reports-overview__filter-anchor">
          <button
            type="button"
            className="reports-overview__filter-button"
            aria-haspopup="listbox"
            ref={listTrigger}
            aria-expanded={listFilterOpen}
            onClick={onToggleListFilter}
            data-report-session-list-filter="true"
          >
            <ReportListBadges options={listOptions} selectedListIds={selectedListIds} />
            {listLabel}
            <ActionIcon name={listFilterOpen ? "chevron-up" : "chevron-down"} />
          </button>
          {listFilterOpen ? (
            <div
              className="reports-overview__list-menu"
              role="listbox"
              aria-multiselectable="true"
              aria-label="Filter Sessions by list"
            >
              {listOptions.map((option) => {
                const selected = option.id === null
                  ? selectedListIds.length === 0
                  : selectedListIds.includes(option.id);
                return (
                  <button
                    type="button"
                    role="option"
                    aria-selected={selected}
                    key={option.id ?? "all"}
                    onClick={() => onToggleListSelection(option.id)}
                  >
                    <span className="reports-overview__list-check">{selected ? <ActionIcon name="check" /> : null}</span>
                    <ReportListBadges options={option.id === null ? listOptions : [option]} selectedListIds={[]} />
                    {option.title}
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>

        <button
          type="button"
          className="reports-sessions__break-filter"
          aria-pressed={showBreakSessions}
          data-report-show-breaks="true"
          onClick={onToggleBreakSessions}
        >
          <svg aria-hidden="true" className="reports-sessions__break-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
            <path d="M6.3 9h11.4c2.1 0 3.6 1.7 4 3.7l.8 4.4c.3 1.8-1.4 3.1-3 2.2L16.3 17H7.7l-3.2 2.3c-1.6.9-3.3-.4-3-2.2l.8-4.4C2.7 10.7 4.2 9 6.3 9Z"/>
            <path d="M7.5 12.3v3.6m-1.8-1.8h3.6m6.3-1h.01m2.3 2h.01"/>
          </svg>
          Show Break sessions
        </button>

        <div className="reports-overview__date-anchor">
          <button
            type="button"
            className="reports-overview__range-button"
            aria-haspopup="dialog"
            ref={rangeTrigger}
            aria-expanded={datePickerOpen}
            onClick={onToggleDatePicker}
            data-report-session-date-range="true"
          >
            <ActionIcon name="calendar" />
            {rangeLabel}
          </button>
          {datePickerOpen ? (
            <DateRangePicker
              months={calendarMonths}
              onSelectPreset={onSelectDatePreset}
              onSelectDay={onSelectCalendarDay}
              onPreviousMonth={onPreviousCalendarMonth}
              onNextMonth={onNextCalendarMonth}
              onPreviousYear={onPreviousCalendarYear}
              onNextYear={onNextCalendarYear}
              onCancel={() => finishRange(onCancelDateRange)}
              onApply={() => finishRange(onApplyDateRange)}
            />
          ) : null}
        </div>
      </div>

      {classification ? <ClassificationControls {...classification} /> : null}
      <div className="reports-sessions__summary" data-report-sessions-summary="true">
        {[
          ["Total Time", summary.totalTime],
          ["Total Tasks", summary.totalTasks],
          ["Total Sessions", summary.totalSessions],
        ].map(([label, value]) => (
          <article key={label}>
            <span>{label}</span>
            <strong>{value}</strong>
          </article>
        ))}
      </div>

      {periodCredit ? <ReportPeriodBreakdown credit={periodCredit} adjustments={adjustments} showBreaks={showBreakSessions} /> : null}

      <div className="reports-sessions__groups" data-report-session-groups="true">
        {groups.map((group) => (
          <section className="reports-sessions__group" key={group.dateKey}>
            <header><strong>{group.label}</strong><span>{group.rows.length} {group.rows.length === 1 ? "session" : "sessions"}</span></header>
            {group.rows.map((row) => (
              <SessionRow
                key={row.id}
                row={row}
                pending={pendingSessionId === row.id}
                onCommitEndTime={onCommitEndTime}
               onHistoryBegin={onHistoryBegin} onHistoryPending={onHistoryPending} onHistoryCommitted={onHistoryCommitted}
                onOpenDetail={onOpenDetail}
                onDelete={onDelete}
              />
            ))}
          </section>
        ))}
      </div>
    </section>
  );
}
