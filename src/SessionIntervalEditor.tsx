import { useEffect, useMemo, useRef, useState } from "react";
import { formatInvokeError } from "./diagnosticApi";
import { historyDateTimeCandidates, historyTimestampInput, reportSessionDurationSeconds } from "./reportOverviewPresentation";
import { createManualReportSession, editReportSession, type ReportSessionMutation, type SessionHistoryRow } from "./reportsApi";
import "./sessionHistory.css";

type DateChoice = { text: string; exact: string | null };
function dateChoice(iso: string, timeZone: string): DateChoice {
  return { text: historyTimestampInput(iso, timeZone), exact: iso };
}
function candidates(text: string, timeZone: string) {
  const [date, time] = text.split("T");
  if (!date || !time) return [];
  try { return historyDateTimeCandidates(date, time, timeZone); }
  catch { return []; }
}
function resolveChoice(choice: DateChoice, choices: ReturnType<typeof candidates>) {
  if (choice.exact && choices.some(item => Math.floor(Date.parse(item.iso) / 1000) === Math.floor(Date.parse(choice.exact!) / 1000))) return choice.exact;
  return choices.length === 1 ? choices[0].iso : null;
}

function InstantField({ label, value, options, onChange, disabled }: {
  label: string; value: DateChoice; options: ReturnType<typeof candidates>;
  onChange: (choice: DateChoice) => void; disabled: boolean;
}) {
  const selected = options.find(item => value.exact && Math.floor(Date.parse(item.iso) / 1000) === Math.floor(Date.parse(value.exact) / 1000));
  return <label className="session-history-editor__field">
    <span>{label}</span>
    <input type="datetime-local" step="1" value={value.text} disabled={disabled}
      onChange={event => onChange({ text: event.target.value, exact: null })} />
    {options.length > 1 && <select aria-label={`${label} UTC offset`} value={selected?.iso ?? ""} disabled={disabled}
      onChange={event => onChange({ ...value, exact: event.target.value || null })}>
      <option value="">Choose UTC offset</option>
      {options.map(item => <option key={item.iso} value={item.iso}>{item.offset}</option>)}
    </select>}
    {value.text && options.length === 0 && <span role="alert">This local time does not exist in the selected zone.</span>}
  </label>;
}

/** Same edit form and native write route for Board, Focus and Reports.
 * The captured record/version is immutable for the life of this editor. */
export function SessionIntervalEditor({ taskId, history, timeZone, onCancel, onCommitted, onPendingChange, onBegin }: {
  taskId: string | null;
  history?: SessionHistoryRow;
  timeZone: string;
  onCancel: () => void;
  onCommitted: (saved: ReportSessionMutation) => void;
  onPendingChange?: (pending: boolean) => void;
  onBegin?: () => boolean;
}) {
  const captured = useRef(history);
  const initialEnd = useRef(new Date(Math.floor(Date.now() / 1000) * 1000).toISOString());
  const [start, setStart] = useState(() => dateChoice(history?.session.startedAt ?? new Date(Date.parse(initialEnd.current) - 300_000).toISOString(), timeZone));
  const [end, setEnd] = useState(() => dateChoice(history?.session.endedAt ?? initialEnd.current, timeZone));
  const [durationDraft, setDurationDraft] = useState("");
  const [replaceUncertain, setReplaceUncertain] = useState(false);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const [error, setError] = useState<string | null>(null);
  const startOptions = useMemo(() => candidates(start.text, timeZone), [start.text, timeZone]);
  const endOptions = useMemo(() => candidates(end.text, timeZone), [end.text, timeZone]);
  const startedAt = resolveChoice(start, startOptions);
  const endedAt = resolveChoice(end, endOptions);
  const duration = startedAt && endedAt ? reportSessionDurationSeconds(startedAt, endedAt) : null;
  const needsConfirmation = captured.current?.requiresContinuousReplacement ?? false;
  const canSave = !pending && !!startedAt && !!endedAt && duration !== null
    && (!needsConfirmation || replaceUncertain) && (!!captured.current?.session.endedAt || (!captured.current && !!taskId));
  const applyDuration = () => {
    const seconds = Number(durationDraft);
    if (!startedAt || !/^\d+$/.test(durationDraft) || !Number.isSafeInteger(seconds) || seconds <= 0 || seconds > 0xFFFF_FFFF) {
      setError("Enter a positive whole number of seconds and a valid start."); return;
    }
    try {
      setEnd(dateChoice(new Date(Date.parse(startedAt) + seconds * 1000).toISOString(), timeZone));
      setDurationDraft("");
      setError(null);
    } catch (failure) { setError(formatInvokeError(failure)); }
  };
  async function save() {
    if (!canSave || durationDraft || pendingRef.current || !startedAt || !endedAt || duration === null) return;
    if (onBegin && !onBegin()) return;
    pendingRef.current = true;
    setPending(true); onPendingChange?.(true); setError(null);
    let saved: ReportSessionMutation;
    try {
      const session = captured.current?.session;
      saved = session ? await editReportSession({
        sessionId: session.id, expectedUpdatedAt: session.updatedAt, startedAt, endedAt,
        durationSeconds: duration, replaceUncertain,
      }) : await createManualReportSession({ taskId: taskId!, startedAt, endedAt, durationSeconds: duration });
    } catch (failure) {
      if (mounted.current) setError(formatInvokeError(failure));
      return;
    } finally {
      pendingRef.current = false;
      if (mounted.current) setPending(false);
      onPendingChange?.(false);
    }
    // A projection refresh error is not a retryable session mutation.
    if (mounted.current) onCommitted(saved);
  }
  return <div className="session-history-editor" data-session-history-editor="true"
    onKeyDown={event => {
      if (event.key === "Escape" && !event.nativeEvent.isComposing) {
        event.preventDefault(); event.stopPropagation(); if (!pendingRef.current) onCancel();
      }
    }}>
    <strong>{captured.current ? "Edit session" : "Add session"}</strong>
    <span className="type-metadata">{timeZone}</span>
    <InstantField label="Start" value={start} options={startOptions} onChange={setStart} disabled={pending} />
    <InstantField label="End" value={end} options={endOptions} onChange={setEnd} disabled={pending} />
    <label className="session-history-editor__field">
      <span>Duration (seconds)</span>
      <span className="session-history-editor__duration">
        <input type="number" step="1" min="1" max="4294967295" aria-label="Duration in seconds"
          value={durationDraft || (duration?.toString() ?? "")} disabled={pending}
          onChange={event => setDurationDraft(event.target.value)} />
        <button type="button" disabled={pending || !durationDraft} onClick={applyDuration}>Set end</button>
      </span>
    </label>
    {duration === null && <span className="type-metadata" role="status">Choose an end after the start.</span>}
    {needsConfirmation && <label className="session-history-editor__confirm">
      <input type="checkbox" checked={replaceUncertain} disabled={pending} onChange={event => setReplaceUncertain(event.target.checked)} />
      Replace the existing paused or uncertain history with this one continuous interval.
    </label>}
    {error && <span className="session-history-editor__error" role="alert">{error}</span>}
    <div className="session-history-editor__actions">
      <button type="button" disabled={pending} onClick={onCancel}>Cancel</button>
      <button type="button" disabled={!canSave || Boolean(durationDraft)} onClick={() => void save()}>{pending ? "Saving…" : "Save"}</button>
    </div>
  </div>;
}
