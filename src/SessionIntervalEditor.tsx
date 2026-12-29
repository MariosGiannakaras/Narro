import { useEffect, useMemo, useRef, useState } from "react";
import { formatInvokeError } from "./diagnosticApi";
import { historyDateTimeCandidates, historyTimestampInput, reportSessionDurationSeconds } from "./reportOverviewPresentation";
import { createManualReportSession, editReportSession, splitReportSession, moveReportSession, getHistoryMoveTargets, previewReportSessionMove, type HistoryMoveTarget, type HistoryMovePreview, type ReportSessionMutation, type SessionHistoryRow } from "./reportsApi";
import { formatExactDuration } from "./taskDuration";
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
  const original = captured.current?.session;
  const [mode, setMode] = useState<"edit" | "split" | "move">("edit");
  const [split, setSplit] = useState<DateChoice>(() => {
    if (!original?.endedAt) return { text: "", exact: null };
    const middle = Math.floor((Date.parse(original.startedAt) + Date.parse(original.endedAt)) / 2000) * 1000;
    return dateChoice(new Date(middle).toISOString(), timeZone);
  });
  const splitOptions = useMemo(() => candidates(split.text, timeZone), [split.text, timeZone]);
  const splitAt = resolveChoice(split, splitOptions);
  const knownSplit = !!original?.endedAt && captured.current?.unallocatedSeconds === "0"
    && !!captured.current.intervals.length && captured.current.intervals.every(span => span.observed);
  const canSplit = knownSplit && !!splitAt && Date.parse(splitAt) > Date.parse(original!.startedAt)
    && Date.parse(splitAt) < Date.parse(original!.endedAt!);
  const canMove = !!original?.endedAt && original.kind === "work" && !!original.taskId;
  const [targets, setTargets] = useState<HistoryMoveTarget[] | null>(null);
  const [targetError, setTargetError] = useState<string | null>(null);
  const [destination, setDestination] = useState("");
  const [targetSearch, setTargetSearch] = useState("");
  const [preview, setPreview] = useState<HistoryMovePreview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewAttempt, setPreviewAttempt] = useState(0);
  const [confirmFloor, setConfirmFloor] = useState(false);
  useEffect(() => {
    if (mode !== "move") return;
    let disposed = false;
    setTargets(null); setTargetError(null);
    void getHistoryMoveTargets().then(rows => { if (!disposed) setTargets(rows.filter(row => row.taskId !== original?.taskId)); })
      .catch(error => { if (!disposed) setTargetError(formatInvokeError(error)); });
    return () => { disposed = true; };
  }, [mode, original]);
  useEffect(() => {
    setPreview(null); setPreviewError(null); setConfirmFloor(false);
    if (mode !== "move" || !destination || !original) return;
    let disposed = false;
    void previewReportSessionMove({ sessionId: original.id, expectedUpdatedAt: original.updatedAt, destinationTaskId: destination })
      .then(result => { if (!disposed) setPreview(result); })
      .catch(error => { if (!disposed) setPreviewError(formatInvokeError(error)); });
    return () => { disposed = true; };
  }, [mode, destination, original, previewAttempt]);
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
  async function commitSpecial() {
    if (!original || pendingRef.current || pending) return;
    const capturedPreview = preview;
    if (mode === "split" && (!canSplit || !splitAt)) return;
    if (mode === "move" && (!capturedPreview || capturedPreview.destinationTaskId !== destination
      || (capturedPreview.floorDeltaSeconds !== "0" && !confirmFloor))) return;
    if (mode === "edit" || (onBegin && !onBegin())) return;
    pendingRef.current = true; setPending(true); onPendingChange?.(true); setError(null);
    let saved: ReportSessionMutation;
    try {
      const request = { sessionId: original.id, expectedUpdatedAt: original.updatedAt };
      saved = mode === "split" ? await splitReportSession({ ...request, splitAt: splitAt! })
        : await moveReportSession({ ...request, destinationTaskId: destination, preview: capturedPreview!, confirmFloor });
    } catch (failure) {
      if (mounted.current) {
        setError(formatInvokeError(failure));
        if (mode === "move") setPreview(null);
      }
      return;
    } finally {
      pendingRef.current = false;
      if (mounted.current) setPending(false);
      onPendingChange?.(false);
    }
    if (mounted.current) onCommitted(saved);
  }
  const exact = (seconds: string) => formatExactDuration(seconds);
  return <div className="session-history-editor" data-session-history-editor="true"
    onKeyDown={event => {
      if (event.key === "Escape" && !event.nativeEvent.isComposing) {
        event.preventDefault(); event.stopPropagation(); if (!pendingRef.current) onCancel();
      }
    }}>
    <strong>{mode === "split" ? "Split session" : mode === "move" ? "Move session" : captured.current ? "Edit session" : "Add session"}</strong>
    <span className="type-metadata">{timeZone}</span>
    {original?.endedAt ? <div className="session-history-editor__modes" role="group" aria-label="Session operation">
      <button type="button" aria-pressed={mode === "edit"} disabled={pending} onClick={() => {setMode("edit");setError(null);}}>Edit</button>
      <button type="button" aria-pressed={mode === "split"} disabled={pending || !knownSplit} title={!knownSplit ? "Resolve unknown placement before splitting" : undefined} onClick={() => {setMode("split");setError(null);}}>Split</button>
      {canMove ? <button type="button" aria-pressed={mode === "move"} disabled={pending} onClick={() => {setMode("move");setError(null);}}>Move</button> : null}
    </div> : null}
    {mode === "edit" ? <>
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
    </> : mode === "split" ? <>
      <p className="type-metadata">Both parts retain recorded credit and original provenance. Known pauses remain empty; each part must have positive credited seconds.</p>
      <InstantField label="Split at" value={split} options={splitOptions} onChange={setSplit} disabled={pending} />
      {!canSplit ? <p role="status">Choose an instant strictly within the session.</p> : null}
    </> : <>
      <label className="session-history-editor__field">Find destination
        <input value={targetSearch} disabled={pending} onChange={e => setTargetSearch(e.target.value)} />
      </label>
      <label className="session-history-editor__field">Destination task
        <select aria-label="Destination task" value={destination} disabled={pending || !targets} onChange={event => {
          setDestination(event.target.value); setPreview(null);setConfirmFloor(false);setError(null);
        }}>
          <option value="">Select a task</option>
          {targets?.filter(t => t.taskId === destination || (t.title+" "+t.listTitle).toLowerCase().includes(targetSearch.toLowerCase()))
            .map(t => <option value={t.taskId} key={t.taskId}>{t.listTitle} · {t.title}</option>)}
        </select>
      </label>
      {targetError ? <p role="alert">{targetError}</p> : !targets ? <p role="status">Loading tasks…</p> : null}
      {destination && !preview && !previewError && !error ? <p role="status">Preparing move preview…</p> : null}
      {previewError ? <p role="alert">{previewError}</p> : null}
      {destination && !preview && (previewError || error) ? <button type="button" disabled={pending} onClick={() => {setError(null);setPreviewAttempt(n=>n+1);}}>Refresh preview</button> : null}
      {preview && preview.destinationTaskId === destination ? <div className="session-history-editor__preview" data-history-move-preview="true">
        <p>Source Time Taken: {exact(preview.sourceBeforeSeconds)} → {exact(preview.sourceAfterSeconds)}</p>
        <p>Destination Time Taken: {exact(preview.destinationBeforeSeconds)} → {exact(preview.destinationAfterSeconds)}</p>
        <p>The original session time, identity and provenance are preserved.</p>
        {preview.floorDeltaSeconds !== "0" ? <label className="session-history-editor__confirm">
          <input type="checkbox" checked={confirmFloor} disabled={pending} onChange={event=>setConfirmFloor(event.target.checked)} />
          Confirm source correction increase of {preview.floorDeltaSeconds} s to prevent a negative total. Undo restores the previous correction.
        </label> : null}
      </div> : null}
    </>}
    {error && <span className="session-history-editor__error" role="alert">{error}</span>}
    <div className="session-history-editor__actions">
      <button type="button" disabled={pending} onClick={onCancel}>Cancel</button>
      {mode === "edit" ? <button type="button" disabled={!canSave || Boolean(durationDraft)} onClick={() => void save()}>{pending ? "Saving…" : "Save"}</button>
        : <button type="button" disabled={pending || (mode === "split" ? !canSplit : !preview || preview.destinationTaskId !== destination || (preview.floorDeltaSeconds !== "0" && !confirmFloor))}
          onClick={() => void commitSpecial()}>{pending ? "Saving…" : mode === "split" ? "Split session" : "Move session"}</button>}
    </div>
  </div>;
}
