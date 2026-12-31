import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ActionIcon } from "./ActionIcon";
import { TaskScheduleDialog, recurrenceDateLabel } from "./TaskScheduleDialog";
import { listenForBoardInvalidation } from "./boardInvalidation";
import { formatVisibleTime } from "./dateTimeFormat";
import { formatInvokeError } from "./diagnosticApi";
import { matchingRoutines, routineFrequency } from "./recurrenceSummary";
import { controlTaskRoutine, listTaskRoutines, removeTaskRecurrence, type TaskRoutine } from "./taskScheduleApi";
import "./routinesPanel.css";

type Props = {
  displayTimezone: string;
  onClose: () => void;
  renderHabits: (query: string) => ReactNode;
  fixtureRows?: TaskRoutine[];
};
type Filter = "All" | "Tasks" | "Habits";
type Action = "delete" | "skip" | "pause" | "resume";
type PendingAction = { row: TaskRoutine; action: Action };

function nextLabel({ recurrence: rule, nextLocalDate }: TaskRoutine) {
  if (!rule.isActive) return "Paused";
  if (!nextLocalDate) return "No upcoming occurrence";
  return "Next · " + recurrenceDateLabel(nextLocalDate)
    + (rule.localTime ? " · " + formatVisibleTime(rule.localTime) + " " + rule.timezone : "");
}

function confirmationText({ row, action }: PendingAction) {
  if (action === "delete") return "Delete this rule? Existing tasks will remain as independent tasks.";
  if (action === "pause") return "Pause this rule? Untouched future occurrences will be removed. Outstanding tasks stay.";
  if (action === "skip") return "Skip " + recurrenceDateLabel(row.nextLocalDate!) +
    (row.recurrence.fromCompletion ? " and postpone by one interval?" : "?");
  return "Resume this rule?";
}

export function RoutinesPanel({ displayTimezone, onClose, renderHabits, fixtureRows }: Props) {
  const [rows, setRows] = useState<TaskRoutine[] | null>(fixtureRows ?? null);
  const [filter, setFilter] = useState<Filter>("All");
  const [query, setQuery] = useState("");
  const [editId, setEditId] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<PendingAction | null>(null);
  const [saving, setSaving] = useState(false);
  const [readError, setReadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const busy = useRef(false);
  const generation = useRef(0);

  const refresh = useCallback(async () => {
    if (fixtureRows) return;
    const request = ++generation.current;
    try {
      const next = await listTaskRoutines();
      if (request !== generation.current) return;
      setRows(next);
      setReadError(null);
      setEditId(current => next.some(row => row.recurrence.id === current) ? current : null);
      setConfirmation(current => current && next.some(row =>
        row.recurrence.id === current.row.recurrence.id && row.recurrence.updatedAt === current.row.recurrence.updatedAt
        && row.nextLocalDate === current.row.nextLocalDate) ? current : null);
    } catch (failure) {
      if (request === generation.current) setReadError(formatInvokeError(failure));
    }
  }, [fixtureRows]);

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    search.current?.focus();
    if (fixtureRows) return;
    void refresh();
    window.addEventListener("focus", refresh);
    const whenVisible = () => { if (!document.hidden) void refresh(); };
    document.addEventListener("visibilitychange", whenVisible);
    const interval = window.setInterval(whenVisible, 60_000);
    void listenForBoardInvalidation(refresh).then(stop => {
      if (disposed) stop();
      else { unlisten = stop; void refresh(); }
    }).catch(() => { /* Focus and manual refresh remain available. */ });
    return () => {
      disposed = true;
      generation.current++;
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", whenVisible);
      window.removeEventListener("focus", refresh);
      unlisten?.();
    };
  }, [refresh, fixtureRows]);

  const closeRow = () => {
    setEditId(null);
    setConfirmation(null);
    const target = opener.current;
    requestAnimationFrame(() => {
      if (target?.isConnected && target.getClientRects().length) target.focus();
      else search.current?.focus();
    });
  };

  const apply = async ({ row, action }: PendingAction) => {
    if (fixtureRows || busy.current || readError) return;
    busy.current = true;
    setSaving(true);
    setError(null);
    setStatus("");
    const { id, updatedAt } = row.recurrence;
    try {
      if (action === "delete") {
        await removeTaskRecurrence({ taskId: row.taskId, listId: row.listId, expectedRuleId: id,
          expectedRuleUpdatedAt: updatedAt, deleteExistingTasks: false });
      } else {
        await controlTaskRoutine({ ruleId: id, expectedRuleUpdatedAt: updatedAt, action,
          expectedNextLocalDate: action === "skip" ? row.nextLocalDate : null });
      }
      setStatus(({ delete: "Rule deleted.", skip: "Occurrence skipped.", pause: "Rule paused.", resume: "Rule resumed." })[action]);
    } catch (failure) {
      setError(formatInvokeError(failure));
    } finally {
      // Reload even on transport errors. A failed read must never replay a write.
      await refresh();
      busy.current = false;
      setSaving(false);
      closeRow();
    }
  };

  const matches = new Set(matchingRoutines(rows ?? [], query).map(row => row.recurrence.id));
  const controlsDisabled = saving || Boolean(readError);
  return (
    <aside className="routines-panel" aria-label="Routines" onKeyDown={event => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      if (busy.current) return;
      if (confirmation || editId) closeRow();
      else onClose();
    }}>
      <header className="routines-panel__header">
        <div className="routines-panel__actions">
          <h2 className="type-section-title">Routines</h2>
          <button type="button" disabled={saving} onClick={() => void refresh()}>Refresh</button>
          <button type="button" aria-label="Close routines" disabled={saving} onClick={onClose}><ActionIcon name="close" /></button>
        </div>
        <input ref={search} type="search" aria-label="Search routines" placeholder="Search routines"
          value={query} onChange={event => { setConfirmation(null); setQuery(event.target.value); }} />
        <div role="group" aria-label="Routine type" className="routines-panel__actions routines-panel__tabs">
          {(["All", "Tasks", "Habits"] as const).map(item =>
            <button type="button" key={item} aria-pressed={filter === item}
              onClick={() => { setConfirmation(null); setFilter(item); }}>{item}</button>)}
        </div>
        {readError && <p role="alert">Could not refresh task routines. {readError}</p>}
        {error && <p role="alert">{error}</p>}
        {status && <p role="status">{status}</p>}
      </header>
      <div className="routines-panel__tasks" hidden={filter === "Habits"}>
        {rows === null && !readError && <p role="status">Loading routines…</p>}
        {rows && !matches.size && <p className="type-metadata">{query.trim() ? "No matching tasks." : "Use Repeat on a task to create a routine."}</p>}
        {rows?.map(row => {
          const rule = row.recurrence;
          const editing = editId === rule.id;
          if (!matches.has(rule.id) && !editing) return null;
          const confirming = confirmation?.row.recurrence.id === rule.id ? confirmation : null;
          const actionButton = (action: Action, label: string) =>
            <button type="button" data-destructive={action === "delete" || undefined} disabled={controlsDisabled || (!!fixtureRows && action === "resume")} onClick={event => {
              opener.current = event.currentTarget;
              setError(null);
              setStatus("");
              const intent = { row, action };
              if (action === "resume") void apply(intent);
              else setConfirmation(intent);
            }}>{label}</button>;
          return (
            <article key={rule.id} className="routines-panel__row" aria-label={row.title} data-routine-paused={!rule.isActive || undefined}>
              <strong>{row.title}</strong>
              <p className="type-metadata">{row.listTitle}</p>
              <p className="type-metadata">{routineFrequency(rule)}
                {rule.endLocalDate && " · through " + recurrenceDateLabel(rule.endLocalDate)}
                {rule.maxOccurrences != null && ` · ${rule.maxOccurrences} occurrence${rule.maxOccurrences === 1 ? "" : "s"}`}
              </p>
              <p className="type-metadata routines-panel__next">{nextLabel(row)}</p>
              <div className="routines-panel__actions">
                <button type="button" disabled={!!fixtureRows || controlsDisabled || Boolean(editId && !editing)} aria-expanded={editing} onClick={event => {
                  if (editing) { closeRow(); return; }
                  opener.current = event.currentTarget;
                  setConfirmation(null);
                  setError(null);
                  setStatus("");
                  setEditId(rule.id);
                }}>Edit</button>
                {!editId && <>
                  {rule.isActive ? actionButton("pause", "Pause") : actionButton("resume", "Resume")}
                  {rule.isActive && row.nextLocalDate && actionButton("skip", "Skip next")}
                  {actionButton("delete", "Delete")}
                </>}
              </div>
              {confirming && <div className="routines-panel__confirmation" role="group" aria-label="Confirm routine change">
                <p>{confirmationText(confirming)}</p>
                <div className="routines-panel__actions">
                  <button type="button" autoFocus disabled={saving} onClick={closeRow}>Cancel</button>
                  <button type="button" className="routines-panel__confirm" data-destructive={confirming.action === "delete" || undefined} disabled={!!fixtureRows || controlsDisabled} onClick={() => void apply(confirming)}>Confirm</button>
                </div>
              </div>}
              {editing && <TaskScheduleDialog presentation="inline" routineRuleId={rule.id}
                taskId={row.taskId} listId={row.listId} taskTitle={row.title} displayTimezone={displayTimezone}
                onClose={closeRow} onCommitted={async (_, message, warning) => {
                  setStatus(warning ? message + " " + warning : message);
                  closeRow();
                  await refresh();
                }} />}
            </article>
          );
        })}
      </div>
      <div className="routines-panel__habits" hidden={filter === "Tasks"}>{renderHabits(query.trim())}</div>
    </aside>
  );
}
