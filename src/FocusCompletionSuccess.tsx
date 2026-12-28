import { formatExactDuration } from "./taskDuration";
import type { TimerMode } from "./timerSessionApi";
import { successTimingCopy, successTimingKind } from "./focusSuccessTiming";
import { FocusCelebrationReaction } from "./FocusCelebrationReaction";
import "./focusCompletionSuccess.css";

export type FocusCompletionSuccessState = {
  completedTaskId: string;
  completedTaskTitle: string;
  estSeconds: number | null;
  timeTakenSeconds: string | null;
  /** Persisted preference sampled at the committed completion boundary. */
  funGifEnabled?: boolean;
  compact?: boolean;
  refreshFailed?: boolean;
  nextTask: { id: string; title: string; mode: TimerMode } | null;
};

type Props = {
  state: FocusCompletionSuccessState;
  pending: boolean;
  error: string | null;
  onNextTask: () => void;
  /** Start an independent timed break without reopening the completed task. */
  onTakeBreak: () => void;
  onClose: () => void;
  inline?: boolean;
};

export function FocusCompletionSuccess({ state, pending, error, onNextTask, onTakeBreak, onClose, inline = false }: Props) {
  const timingCopy = successTimingCopy(state.estSeconds, state.timeTakenSeconds);
  return (
    <section
      className="focus-completion-success"
      role={inline ? "region" : "dialog"}
      aria-modal={inline ? undefined : "true"}
      data-focus-success-placement={inline ? "inline" : "overlay"}
      aria-label={state.compact ? "Task complete" : undefined}
      aria-labelledby={state.compact ? undefined : "focus-completion-success-title"}
      data-compact={state.compact || undefined}
      data-focus-completion-success="true"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || pending) return;
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}
    >
      <div className="focus-completion-success__card">
        {!state.compact && (
          <>
            <p className="type-metadata">Task complete</p>
            <h1 id="focus-completion-success-title">Well done!</h1>
            <p className="focus-completion-success__task">{state.completedTaskTitle}</p>
            {state.funGifEnabled === true ? (
              <FocusCelebrationReaction taskId={state.completedTaskId} />
            ) : null}
            <div className="focus-completion-success__metrics type-metadata">
              <span>EST <strong>{formatExactDuration(state.estSeconds?.toString() ?? null)}</strong></span>
              <span>Taken <strong>{formatExactDuration(state.timeTakenSeconds)}</strong></span>
            </div>
            {timingCopy ? (
              <p className="focus-completion-success__timing" data-focus-success-timing="true" data-timing-kind={successTimingKind(state.estSeconds, state.timeTakenSeconds) ?? undefined}>{timingCopy}</p>
            ) : null}
          </>
        )}
        <div className="focus-completion-success__actions">
          {state.nextTask ? <button type="button" data-focus-success-action="next-task" disabled={pending} onClick={onNextTask}
            title={state.nextTask.title} autoFocus>
            {pending ? "Starting…" : `Next · ${state.nextTask.title}`}
          </button> : null}
          <button type="button" data-focus-success-action="take-break" disabled={pending}
            title="Start a timed break, then return to the queue."
            onClick={onTakeBreak}>{state.compact ? "Break" : "Take a Break"}</button>
          <button type="button" data-focus-success-action="close" disabled={pending} onClick={onClose} autoFocus={!state.nextTask}>Close</button>
        </div>
        {state.refreshFailed && <p role="status" className="type-metadata">Task saved. Close to refresh the queue.</p>}
        {error ? <p className="focus-completion-success__error type-metadata" role="alert">{error}</p> : null}
      </div>
    </section>
  );
}
