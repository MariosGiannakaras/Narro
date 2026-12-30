import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { formatInvokeError } from "./diagnosticApi";
import { restoreAvailableFocus } from "./focusReturn";
import { listenForBoardInvalidation } from "./boardInvalidation";
import { getTaskTimeHistory, deleteReportSession, type TaskTimeHistory, type SessionHistoryRow } from "./reportsApi";
import { formatExactDuration } from "./taskDuration";
import { SessionIntervalEditor } from "./SessionIntervalEditor";
import { HistoryUndoControl } from "./HistoryUndoControl";
import { openTaskHistoryInReports } from "./taskHistoryNavigation";
import "./sessionHistory.css";

type Props = {
  taskId: string; value: string; unavailable?: boolean; timeZone?: string; surface: "board" | "focus" | "done";
  disabled?: boolean; onAdjustTotal?: () => void; refreshToken?: string | number | null;
};
type Edit = { kind: "add" } | { kind: "edit" | "delete"; row: SessionHistoryRow };
const signedDuration = (value: string) => {
  if (!/^-?\d+$/.test(value)) return "—";
  const n = BigInt(value);
  return (n < 0n ? "−" : "+") + formatExactDuration((n < 0n ? -n : n).toString());
};
export function TaskHistoryPopover({ taskId, value, unavailable = false, timeZone, surface, disabled = false, onAdjustTotal, refreshToken }: Props) {
  const zone = timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const editOpener = useRef<HTMLButtonElement | null>(null);
  const previousEdit = useRef<Edit | null>(null);
  const alive = useRef(false);
  const revision = useRef(0);
  const busy = useRef(false);
  const [open, setOpen] = useState(false);
  const [history, setHistory] = useState<TaskTimeHistory | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState("");
  const [edit, setEdit] = useState<Edit | null>(null);
  const [pending, setPending] = useState(false);
  const [readAttempt, setReadAttempt] = useState(0);
  const [undoReadVersion, setUndoReadVersion] = useState(0);
  const [position, setPosition] = useState({ left: 8, top: 8, width: 320, maxHeight: 360 });
  useLayoutEffect(() => { alive.current = true; return () => { alive.current = false; ++revision.current; }; }, []);
  const close = (restore = true) => {
    if (busy.current) return;
    ++revision.current;
    setOpen(false); setEdit(null); setHistory(null); setError(null); setFeedback("");
    editOpener.current = null;
    if (restore) restoreAvailableFocus(trigger.current);
  };
  const setBusy = (v: boolean) => { busy.current = v; setPending(v); };
  const beginEdit = (next: Edit, opener: HTMLButtonElement) => {
    if (busy.current) return;
    editOpener.current = opener;
    setEdit(next);
  };
  useLayoutEffect(() => {
    const previous = previousEdit.current;
    previousEdit.current = edit;
    const root = panel.current;
    if (!open || !root || (!edit && !previous)) return;
    if (document.activeElement !== document.body && !root.contains(document.activeElement)) {
      if (!edit) editOpener.current = null;
      return;
    }
    if (edit) {
      const first = root.querySelector<HTMLElement>(
        edit.kind === "delete" ? '[aria-label="Confirm session deletion"] button:not(:disabled)'
          : '[data-session-history-editor] input:not(:disabled)',
      );
      restoreAvailableFocus(first, root);
    } else {
      restoreAvailableFocus(editOpener.current, root);
      editOpener.current = null;
    }
  }, [open, edit]);
  useEffect(() => {
    if (!open) return;
    let disposed = false;
    let stop: (() => void) | undefined;
    const refresh = () => {
      if (!disposed) setReadAttempt(n => n + 1);
    };
    void listenForBoardInvalidation(refresh)
      .then(fn => {
        if (disposed) fn();
        else { stop = fn; refresh(); }
      }).catch(() => { /* Focus and visibility recovery remain available. */ });
    const resume = () => { if (!document.hidden) refresh(); };
    window.addEventListener("focus", resume);
    document.addEventListener("visibilitychange", resume);
    return () => {
      disposed = true; stop?.();
      window.removeEventListener("focus", resume);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const generation = ++revision.current;
    setError(null);
    void getTaskTimeHistory(taskId).then(result => {
      if (alive.current && revision.current === generation && result.taskId === taskId) setHistory(result);
    }).catch(failure => {
      if (alive.current && revision.current === generation) setError(formatInvokeError(failure));
    });
    return () => { ++revision.current; };
  }, [open, taskId, readAttempt, refreshToken]);
  useLayoutEffect(() => {
    if (!open) return;
    const locate = () => {
      const anchor = trigger.current?.getBoundingClientRect();
      if (!anchor) return;
      const shell = trigger.current?.closest<HTMLElement>("[data-focus-surface-coordinator]");
      const visible = shell ? Number.parseFloat(getComputedStyle(shell).getPropertyValue("--focus-visible-height")) : NaN;
      const bounds = shell?.getBoundingClientRect();
      const bottom = Math.min(window.innerHeight, bounds && Number.isFinite(visible) ? bounds.top + visible : window.innerHeight);
      const width = Math.min(344, Math.max(100, window.innerWidth - 16));
      const maxHeight = Math.max(80, Math.min(440, bottom - 16));
      const height = Math.min(panel.current?.offsetHeight || maxHeight, maxHeight);
      const top = anchor.bottom + height + 12 <= bottom ? anchor.bottom + 4 : Math.max(8, Math.min(anchor.top - height - 4, bottom - height - 8));
      setPosition(p => {
        const next = { left: Math.max(8, Math.min(anchor.right - width, window.innerWidth - width - 8)), top, width, maxHeight };
        return JSON.stringify(p) === JSON.stringify(next) ? p : next;
      });
    };
    locate();
    const observer = new ResizeObserver(locate);
    if (panel.current) observer.observe(panel.current);
    window.addEventListener("resize", locate);
    window.addEventListener("scroll", locate, true);
    return () => { observer.disconnect(); window.removeEventListener("resize", locate); window.removeEventListener("scroll", locate, true); };
  }, [open, edit, history]);
  useEffect(() => {
    if (!open) return;
    panel.current?.focus();
    const outside = (e: PointerEvent) => {
      if (e.target instanceof Node && !panel.current?.contains(e.target) && !trigger.current?.contains(e.target)) close(false);
    };
    document.addEventListener("pointerdown", outside, true);
    return () => document.removeEventListener("pointerdown", outside, true);
  }, [open]);
  const committed = () => { if (alive.current) { setEdit(null); setFeedback("History saved."); setReadAttempt(n => n + 1); setUndoReadVersion(n => n + 1); } };
  const remove = async (row: SessionHistoryRow) => {
    if (busy.current) return;
    setBusy(true); setError(null);
    try { await deleteReportSession({ sessionId: row.session.id, expectedUpdatedAt: row.session.updatedAt }); committed(); }
    catch (failure) { if (alive.current) setError(formatInvokeError(failure)); }
    finally { if (alive.current) setBusy(false); }
  };
  const navigate = async () => {
    if (busy.current) return;
    setBusy(true); setError(null);
    try { await openTaskHistoryInReports(taskId); busy.current = false; if (alive.current) { setPending(false); close(false); } }
    catch (failure) { if (alive.current) { setBusy(false); setError(formatInvokeError(failure)); } }
  };
  const date = (iso: string) => new Intl.DateTimeFormat(undefined, { timeZone: zone, dateStyle: "medium" }).format(new Date(iso));
  const clock = (iso: string) => new Intl.DateTimeFormat(undefined, { timeZone: zone, hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(new Date(iso));
  const sessions = [...(history?.sessions ?? [])];
  const editedRow = edit && edit.kind !== "add" ? edit.row : null;
  const missingEditedRow = editedRow && history
    && !sessions.some(row => row.session.id === editedRow.session.id) ? editedRow : null;
  if (missingEditedRow) sessions.push(missingEditedRow);
  sessions.sort((a,b) => Date.parse(b.session.startedAt) - Date.parse(a.session.startedAt));
  const board = surface === "board";
  return <>
    <button ref={trigger} type="button" disabled={disabled} draggable={false}
      className={board ? "list-board-task__metric list-board-task__metric-button motion-interactive" : surface === "done" ? "focus-panel__done-time type-metadata session-history-trigger" : "focus-panel__metric-value timer-numerals motion-interactive"}
      data-task-metric={board ? "time_taken" : undefined} data-task-metric-control={board ? "open" : undefined}
      data-focus-metric-control={!board ? "open" : undefined}
      title={unavailable ? "Live Time Taken is temporarily unavailable." : undefined}
      aria-label={unavailable ? "Time Taken history: Live Time Taken is temporarily unavailable." : `Time Taken history: ${value}`} aria-expanded={open} aria-haspopup="dialog" aria-controls={open ? id : undefined}
      onPointerDown={e => e.stopPropagation()} onClick={e => { e.stopPropagation(); if (open) close(); else setOpen(true); }}>
      {board ? <><span>Taken:</span> <strong>{value}</strong></> : value}
    </button>
    {open && createPortal(<div ref={panel} id={id} role="dialog" aria-label="Task time history" tabIndex={-1}
      className="task-history-popover" style={position} onPointerDown={e => e.stopPropagation()} onClick={e => e.stopPropagation()}
      onKeyDown={e => { e.stopPropagation(); if (e.key === "Escape" && !e.defaultPrevented && !e.nativeEvent.isComposing && !busy.current) { e.preventDefault(); if (edit) setEdit(null); else close(); } }}>
      <header><strong>Time Taken · {history ? formatExactDuration(history.timeTakenSeconds) : value}</strong><button type="button" aria-label="Close history" disabled={pending} onClick={() => close()}>×</button></header>
      <div className="task-history-popover__actions">
        <button type="button" disabled={pending || !!edit || !history} onClick={event => beginEdit({kind:"add"}, event.currentTarget)}>Add session</button>
        {onAdjustTotal && <button type="button" disabled={pending || !!edit} onClick={() => { close(); onAdjustTotal(); }}>Adjust total</button>}
        <button type="button" disabled={pending || !!edit} onClick={() => void navigate()}>View in Reports</button>
      </div>
      <HistoryUndoControl taskId={taskId} disabled={pending || !!edit} refreshKey={undoReadVersion}
        onBegin={() => { if (busy.current) return false; setBusy(true); return true; }}
        onPendingChange={value => { if (alive.current) setBusy(value); else busy.current = value; }}
        onCommitted={() => { if (alive.current) { setFeedback("History restored."); setReadAttempt(n => n + 1); } }} />
      {error && <div role="alert">{error} <button type="button" disabled={pending} onClick={() => setReadAttempt(n => n+1)}>Refresh</button></div>}
      {feedback && <span role="status">{feedback}</span>}
      {missingEditedRow && <p role="alert">This session changed or was removed elsewhere. Your editor remains open; cancel to refresh the selection.</p>}
      {!history && !error && <p role="status">Loading history…</p>}
      {edit?.kind === "add" && <SessionIntervalEditor key="add" taskId={taskId} timeZone={zone} onCancel={() => setEdit(null)} onCommitted={committed} onPendingChange={setBusy} />}
      {sessions.map((row,i) => <div key={row.session.id} className="task-history-popover__row">
        {(i===0 || date(sessions[i-1].session.startedAt)!==date(row.session.startedAt)) && <h4>{date(row.session.startedAt)}</h4>}
        <div><strong>{clock(row.session.startedAt)} – {row.session.endedAt ? clock(row.session.endedAt) : "Active"}</strong><span className="timer-numerals">{formatExactDuration(row.session.durationSeconds)}</span></div>
        <small>{row.originalSource === "focus" ? "Timer" : row.originalSource === "manual" ? "Manual" : "Unknown origin"}{row.session.source === "edit" ? " · Edited" : ""}{row.requiresContinuousReplacement ? " · Non-contiguous or uncertain" : ""}{row.unallocatedSeconds !== "0" ? ` · Unallocated ${formatExactDuration(row.unallocatedSeconds)}` : ""}</small>
        {row.session.endedAt && <div className="task-history-popover__actions"><button type="button" disabled={pending || !!edit} onClick={event => beginEdit({kind:"edit",row}, event.currentTarget)}>Edit</button><button type="button" disabled={pending || !!edit} onClick={event => beginEdit({kind:"delete",row}, event.currentTarget)}>Delete</button></div>}
        {edit?.kind === "edit" && edit.row.session.id === row.session.id && <SessionIntervalEditor key={edit.row.session.updatedAt} taskId={taskId} history={edit.row} timeZone={zone} onCancel={() => setEdit(null)} onCommitted={committed} onPendingChange={setBusy} />}
        {edit?.kind === "delete" && edit.row.session.id === row.session.id && <div role="group" aria-label="Confirm session deletion"><p>Delete this session?</p><button disabled={pending} onClick={() => setEdit(null)}>Cancel</button> <button disabled={pending} onClick={() => void remove(edit.row)}>Delete session</button></div>}
      </div>)}
      {history && !sessions.length && <p>No recorded sessions.</p>}
      {!!history?.adjustments.length && <section><h4>Manual adjustments</h4>{history.adjustments.map(item => <div key={item.id} className="task-history-popover__adjustment"><span>{item.occurredAt ? date(item.occurredAt) : "Legacy / undated"}</span><strong>{signedDuration(item.deltaSeconds)}</strong><small>{item.provenance}</small></div>)}</section>}
    </div>, document.body)}
  </>;
}
