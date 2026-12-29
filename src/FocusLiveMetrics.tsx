import { formatExactDuration } from "./taskDuration";
import { ActionIcon } from "./ActionIcon";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { formatInvokeError } from "./diagnosticApi";
import { parseMetricDuration, metricBaseSeconds } from "./metricDurationInput";
import { useSharedTitleDraft } from "./useSharedTitleDraft";
import {
  getFocusBoardSnapshot,
  type ListBoardRequestTarget,
  type ListBoardTask,
} from "./listBoardApi";
import { Tooltip } from "./overlayPrimitives";
import { TaskHistoryPopover } from "./TaskHistoryPopover";
import {
  setPausedTimerEstimate,
  setPausedTimerTimeTaken,
  type TimerSessionPayload,
  type TimerSnapshot,
} from "./timerSessionApi";
import "./focusLiveMetrics.css";

export type FocusMetricKind = "estimate" | "time_taken";

type FocusMetricEditor = {
  metric: FocusMetricKind;
  sessionId: string | null;
  value: string;
  expectedEstSeconds: number | null;
  expectedTimeTakenSeconds: string;
};

type FocusLiveMetricsProps = {
  task: ListBoardTask;
  target: ListBoardRequestTarget;
  timer: TimerSessionPayload;
  fixtureMode: boolean;
  fixtureEditor?: FocusMetricKind | null;
  interactionBlocked?: boolean;
  hideTaskTimes?: boolean;
  onTimerPayload: (payload: TimerSessionPayload) => void;
};

const WHOLE_SECONDS = /^\d+$/;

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

function timerAllowsMetricEditing(timer: TimerSnapshot, taskId: string): boolean {
  return timer.task_id === taskId
    && (timer.state === "paused" || timer.state === "overtime_paused");
}

function editorFor(metric: FocusMetricKind, task: ListBoardTask, sessionId: string | null): FocusMetricEditor {
  return {
    metric,
    sessionId,
    value: metric === "estimate" ? estimateDraft(task.estSeconds) : timeTakenDraft(task.timeTakenSeconds),
    expectedEstSeconds: task.estSeconds,
    expectedTimeTakenSeconds: task.timeTakenSeconds,
  };
}

function fixtureEditorFor(
  fixtureMode: boolean,
  fixtureEditor: FocusMetricKind | null,
  timer: TimerSessionPayload,
  task: ListBoardTask,
): FocusMetricEditor | null {
  if (!fixtureMode) return null;
  const metric = fixtureEditor
    ?? (timerAllowsMetricEditing(timer.runtime.timer, task.id) ? "estimate" : null);
  return metric ? editorFor(metric, task, timer.runtime.open_session_id) : null;
}

function displayValue(metric: FocusMetricKind, task: ListBoardTask, timer: TimerSessionPayload): string {
  const live = timer.liveTimeTaken;
  if (metric === "time_taken" && live?.taskId === task.id && timer.runtime.timer.task_id === task.id) {
    return live.error === null && live.seconds !== null && WHOLE_SECONDS.test(live.seconds)
      ? formatExactDuration(live.seconds) : "—";
  }
  return metric === "estimate"
    ? formatExactDuration(task.estSeconds?.toString() ?? null)
    : formatExactDuration(task.timeTakenSeconds);
}

function metricLabel(metric: FocusMetricKind): string {
  return metric === "estimate" ? "EST" : "Time Taken";
}

export function FocusLiveMetrics({
  task,
  target,
  timer,
  fixtureMode,
  fixtureEditor = null,
  interactionBlocked = false,
  hideTaskTimes = false,
  onTimerPayload,
}: FocusLiveMetricsProps) {
  const [projection, setProjection] = useState(task);
  const [editor, setEditor] = useState<FocusMetricEditor | null>(() =>
    fixtureEditorFor(fixtureMode, fixtureEditor, timer, task),
  );
  const [pending, setPending] = useState(false);
  // A saved paused metric is authoritative before its fallible board refetch;
  // prevent a second submit until both phases complete even before rerender.
  const metricMutationInFlightRef = useRef(false);
  const [refreshBlocked, setRefreshBlocked] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const sessionId = timer.runtime.open_session_id;
  const pausedEditable = timerAllowsMetricEditing(timer.runtime.timer, task.id) && (fixtureMode || sessionId !== null);
  const editorMatchesSession = editor !== null && editor.sessionId === sessionId;
  const sharedMetric = useSharedTitleDraft(!fixtureMode && pausedEditable && editorMatchesSession && editor ? {
    taskId: task.id, listId: task.listId, metric: editor.metric,
    saved: editor.metric === "estimate" ? estimateDraft(task.estSeconds) : timeTakenDraft(task.timeTakenSeconds),
  } : null);
  const ownerKey = JSON.stringify([task.id, task.listId, sessionId]);
  const ownerRef = useRef(ownerKey);
  useLayoutEffect(() => { ownerRef.current = ownerKey; }, [ownerKey]);
  const mountedRef = useRef(false);
  useEffect(() => { mountedRef.current = true; return () => { mountedRef.current = false; }; }, []);
  const canEdit = pausedEditable && !pending && !metricMutationInFlightRef.current && !refreshBlocked && !interactionBlocked;
  const metricInputRef = useRef<HTMLInputElement>(null);
  const focusedMetricRef = useRef<FocusMetricKind | null>(null);
  useLayoutEffect(() => {
    if (!editor) { focusedMetricRef.current = null; return; }
    if (fixtureMode || !sharedMetric.ready || pending || focusedMetricRef.current === editor.metric) return;
    focusedMetricRef.current = editor.metric;
    if (document.activeElement === document.body || document.activeElement === metricInputRef.current) metricInputRef.current?.focus();
  }, [editor?.metric, fixtureMode, sharedMetric.ready, pending]);

  useEffect(() => {
    setProjection(task);
    setEditor(fixtureEditorFor(fixtureMode, fixtureEditor, timer, task));
    setPending(false);
    setRefreshBlocked(false);
    setStatus(null);
    setError(null);
  }, [task.id, task.listId, sessionId, fixtureEditor, fixtureMode]);

  useEffect(() => {
    if (!editor && !pending && !refreshBlocked) setProjection(task);
  }, [editor, pending, refreshBlocked, task.estSeconds, task.timeTakenSeconds]);

  useEffect(() => {
    if ((!pausedEditable || !editorMatchesSession) && editor) setEditor(null);
  }, [editor, pausedEditable, editorMatchesSession]);

  const values = {
    estimate: displayValue("estimate", projection, timer),
    time_taken: displayValue("time_taken", projection, timer),
  };
  const timeTakenUnavailable = timer.liveTimeTaken?.taskId === task.id
    && timer.runtime.timer.task_id === task.id && values.time_taken === "—";

  const startEdit = (metric: FocusMetricKind) => {
    if (!canEdit) return;
    setEditor(editorFor(metric, projection, sessionId));
    setStatus(null);
    setError(null);
  };

  const refreshAfterCommittedMutation = async (
    metric: FocusMetricKind,
    savedSeconds: number | null,
  ) => {
    const board = await getFocusBoardSnapshot(target);
    if (!mountedRef.current || ownerRef.current !== ownerKey) return;
    const refreshed = board.today.tasks.find((candidate) => candidate.id === task.id);
    if (!refreshed || refreshed.listId !== task.listId) {
      throw new Error("The live task was missing from the authoritative Focus board refresh.");
    }
    if (metric === "estimate" && refreshed.estSeconds !== savedSeconds) {
      throw new Error("Authoritative Focus EST did not reconcile after the saved change.");
    }
    if (metric === "time_taken" && refreshed.timeTakenSeconds !== String(savedSeconds ?? 0)) {
      throw new Error("Authoritative Focus Time Taken did not reconcile after the saved change.");
    }
    setProjection(refreshed);
  };

  const cancelEdit = () => {
    if (pending || metricMutationInFlightRef.current) return;
    if (fixtureMode) { setEditor(null); return; }
    void sharedMetric.discard().then(discarded => {
      if (discarded && mountedRef.current && ownerRef.current === ownerKey) setEditor(null);
    });
  };

  const save = async () => {
    if (fixtureMode || !editor || pending || metricMutationInFlightRef.current
      || refreshBlocked || interactionBlocked || !pausedEditable || !editorMatchesSession || !editor.sessionId
      || !sharedMetric.ready || sharedMetric.conflict || sharedMetric.error) return;
    const parsed = parseMetricDuration(sharedMetric.text, editor.metric);
    if (!parsed.ok) {
      setStatus(null);
      setError(parsed.message);
      return;
    }
    if (editor.metric === "time_taken" && parsed.seconds === null) {
      setStatus(null);
      setError("Time Taken must use H:MM or H:MM:SS.");
      return;
    }

    const metric = editor.metric;
    const expectedSessionId = editor.sessionId;
    metricMutationInFlightRef.current = true;
    setPending(true);
    setStatus(null);
    setError(null);
    try {
      const staged = await sharedMetric.prepareSave();
      if (!staged || !mountedRef.current || ownerRef.current !== ownerKey) return;
      const base = metricBaseSeconds(staged.request.expectedTitle);
      const payload = metric === "estimate"
        ? await setPausedTimerEstimate({
            taskId: task.id,
            sessionId: expectedSessionId,
            listId: task.listId,
            expectedEstSeconds: base === null ? null : Number(base),
            estSeconds: parsed.seconds,
            draftRevision: staged.request.draftRevision,
          })
        : await setPausedTimerTimeTaken({
            taskId: task.id,
            sessionId: expectedSessionId,
            expectedTotalSeconds: base?.toString() ?? "",
            totalSeconds: parsed.seconds ?? 0,
            draftRevision: staged.request.draftRevision,
          });

      // The timer/session mutation has committed. Publish its monotonic authoritative payload
      // before attempting the secondary board refresh so countdown/runtime rebases are immediate.
      staged.committed();
      onTimerPayload(payload);
      if (!mountedRef.current || ownerRef.current !== ownerKey) return;
      setEditor(null);

      try {
        await refreshAfterCommittedMutation(metric, parsed.seconds);
        if (mountedRef.current && ownerRef.current === ownerKey) setStatus(`${metricLabel(metric)} saved.`);
      } catch (refreshFailure: unknown) {
        if (!mountedRef.current || ownerRef.current !== ownerKey) return;
        setRefreshBlocked(true);
        setStatus(`${metricLabel(metric)} was saved, but Focus could not refresh the task details.`);
        setError(
          `Metric change was saved, but authoritative Focus details could not refresh. ${formatInvokeError(refreshFailure)} Reopen Focus before editing EST or Time Taken again.`,
        );
      }
    } catch (failure: unknown) {
      if (mountedRef.current && ownerRef.current === ownerKey) {
        setStatus(null);
        setError(formatInvokeError(failure));
        sharedMetric.refresh();
      }
    } finally {
      metricMutationInFlightRef.current = false;
      if (mountedRef.current) setPending(false);
    }
  };

  return (
    <section
      className="focus-panel__live-metrics"
      data-focus-live-metrics="true"
      data-focus-metrics-editable={pausedEditable ? "true" : "false"}
      data-focus-metrics-refresh-blocked={refreshBlocked ? "true" : "false"}
      data-focus-times-hidden={hideTaskTimes ? "true" : "false"}
      aria-label="Live task time details"
    >
      {(["estimate", "time_taken"] as FocusMetricKind[]).map((metric) => {
        const editing = editorMatchesSession && editor?.metric === metric;
        return (
          <div className="focus-panel__metric-row" data-focus-metric={metric} key={metric}>
            <span className="focus-panel__metric-label type-metadata">{metricLabel(metric)}</span>
            {editing && editor ? (
              <>
                <input
                  className="focus-panel__metric-input timer-numerals"
                  data-focus-metric-control="input"
                  ref={metricInputRef}
                  aria-label={`${metricLabel(metric)} duration in H:MM or H:MM:SS`}
                  value={fixtureMode ? editor.value : sharedMetric.text}
                  disabled={pending || interactionBlocked || (!fixtureMode && (!sharedMetric.ready || sharedMetric.busy))}
                  autoFocus={!fixtureMode}
                  placeholder={metric === "estimate" ? "H:MM or H:MM:SS, or blank" : "H:MM or H:MM:SS"}
                  onChange={(event) => fixtureMode
                    ? setEditor(current => current ? { ...current, value: event.target.value } : current)
                    : sharedMetric.change(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      event.preventDefault();
                      cancelEdit();
                    } else if (event.key === "Enter") {
                      event.preventDefault();
                      if (!pending) void save();
                    }
                  }}
                />
                <span className="focus-panel__metric-actions">
                  <Tooltip content={`Cancel ${metricLabel(metric)} edit`}>
                    <button
                      type="button"
                      data-focus-metric-control="cancel"
                      aria-label={`Cancel ${metricLabel(metric)} edit`}
                      disabled={pending || interactionBlocked}
                      onClick={cancelEdit}
                    ><ActionIcon name="close" /></button>
                  </Tooltip>
                  <Tooltip content={`Save ${metricLabel(metric)}`}>
                    <button
                      type="button"
                      data-focus-metric-control="save"
                      aria-label={`Save ${metricLabel(metric)}`}
                      disabled={pending || interactionBlocked || (!fixtureMode && (!sharedMetric.ready || sharedMetric.conflict || Boolean(sharedMetric.error)))}
                      onClick={() => void save()}
                    ><ActionIcon name="check" /></button>
                  </Tooltip>
                </span>
              </>
            ) : metric === "time_taken" && !fixtureMode ? (
              <TaskHistoryPopover key={task.id} taskId={task.id} surface="focus" value={values[metric]} unavailable={timeTakenUnavailable}
                disabled={interactionBlocked || pending} onAdjustTotal={canEdit ? () => startEdit(metric) : undefined}
                refreshToken={sessionId} />
            ) : canEdit ? (
              <button
                type="button"
                className="focus-panel__metric-value timer-numerals motion-interactive"
                data-focus-metric-control="open"
                aria-label={`Edit ${metricLabel(metric)}: ${values[metric]}`}
                title={metric === "time_taken" && timeTakenUnavailable ? "Live Time Taken is temporarily unavailable." : undefined}
                onClick={() => startEdit(metric)}
              >
                {values[metric]}
              </button>
            ) : (
              <span
                className="focus-panel__metric-value focus-panel__metric-value--readonly timer-numerals"
                data-focus-metric-control="display"
                title={metric === "time_taken" && timeTakenUnavailable ? "Live Time Taken is temporarily unavailable." : undefined}
              >
                {values[metric]}
              </span>
            )}
          </div>
        );
      })}

      {editor && !fixtureMode && (sharedMetric.error || sharedMetric.conflict) ? (
        <div className="focus-panel__metric-draft-notice type-metadata" role="alert">
          {sharedMetric.error ?? "The saved duration or shared draft changed. Review before saving."}
          <button type="button" disabled={pending || sharedMetric.busy} onClick={sharedMetric.error ? sharedMetric.refresh : sharedMetric.keep}>
            {sharedMetric.error ? "Reload draft" : "Keep draft"}
          </button>
        </div>
      ) : null}
      {status ? <span className="focus-panel__metric-status type-metadata" role="status">{status}</span> : null}
      {error ? <span className="focus-panel__metric-error type-metadata" role="alert">{error}</span> : null}
    </section>
  );
}
