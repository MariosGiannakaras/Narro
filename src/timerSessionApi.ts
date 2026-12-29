import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { emitBoardInvalidated } from "./boardInvalidation";
import type { ListBoardSnapshot, ListBoardTask } from "./listBoardApi";

export const TIMER_SESSION_EVENT_NAME = "timer-session-changed";
const LIVE_TIMER_SAMPLE_INTERVAL_MS = 1_000;

export type TimerStateKind =
  | "idle"
  | "running"
  | "paused"
  | "break"
  | "time_up"
  | "overtime_running"
  | "overtime_paused";

export type BreakKind = "manual" | "pomodoro" | "post_completion";

export type TimerMode =
  | { kind: "count_up" }
  | { kind: "est_countdown"; est_ms: number }
  | { kind: "pomodoro"; work_ms: number; break_ms: number };

export type TimerSnapshot = {
  state: TimerStateKind;
  task_id: string | null;
  mode: TimerMode | null;
  work_elapsed_ms: number;
  total_break_ms: number;
  countdown_remaining_ms: number | null;
  overtime_ms: number;
  break_kind: BreakKind | null;
  break_remaining_ms: number | null;
  break_planned_ms: number | null;
};

export type TimerRuntimeSnapshot = {
  timer: TimerSnapshot;
  open_session_id: string | null;
};

export type TimerSessionChange =
  | { type: "post_completion_break_started"; break_session_id: string }
  | { type: "post_completion_break_ended"; closed_break_session_id: string; skipped: boolean }
  | { type: "started"; task_id: string; session_id: string }
  | { type: "paused" }
  | { type: "resumed" }
  | { type: "extended" }
  | {
      type: "manual_break_started";
      closed_work_session_id: string;
      break_session_id: string;
    }
  | {
      type: "break_finished";
      closed_break_session_id: string;
      work_session_id: string;
    }
  | {
      type: "break_skipped";
      closed_break_session_id: string;
      work_session_id: string;
    }
  | { type: "task_completed"; task_id: string; closed_session_id: string }
  | { type: "task_skipped"; task_id: string; closed_session_id: string }
  | {
      type: "task_switched";
      previous_task_id: string;
      current_task_id: string;
      previous_session_id: string;
      current_session_id: string;
    }
  | { type: "estimate_rebased"; task_id: string; est_seconds: number | null }
  | { type: "time_taken_rebased"; task_id: string; total_seconds: number }
  | {
      type: "automatic_boundary";
      previous_state: TimerStateKind;
      current_state: TimerStateKind;
      closed_session_id: string | null;
      opened_session_id: string | null;
    };

export type TimerSessionPayload = {
  revision: number;
  runtime: TimerRuntimeSnapshot;
  awaitingResume: boolean;
  change: TimerSessionChange | null;
  /** Native display projection; persisted board value remains the edit CAS basis. */
  liveTimeTaken?: { taskId: string; historyRevision?: string; seconds: string | null; error: string | null };
};

export type SetPausedTimerEstimateRequest = {
  draftRevision?: string | null;
  taskId: string;
  sessionId: string;
  listId: string;
  expectedEstSeconds: number | null;
  estSeconds: number | null;
};

export type SetPausedTimerTimeTakenRequest = {
  draftRevision?: string | null;
  taskId: string;
  sessionId: string;
  expectedTotalSeconds: string;
  totalSeconds: number;
};

export function applyTimerSessionProjection(
  current: TimerSessionPayload | null,
  incoming: TimerSessionPayload,
): TimerSessionPayload {
  if (current === null || incoming.revision > current.revision) {
    return incoming;
  }
  if (incoming.revision === current.revision) {
    const previous = current.liveTimeTaken;
    const next = incoming.liveTimeTaken;
    if (previous?.taskId === current.runtime.timer.task_id
      && next?.taskId === incoming.runtime.timer.task_id
      && previous?.taskId === next?.taskId
      && previous?.historyRevision !== undefined && /^\d+$/.test(previous.historyRevision)
      && next?.historyRevision !== undefined && /^\d+$/.test(next.historyRevision)) {
      const oldHistory = BigInt(previous.historyRevision);
      const newHistory = BigInt(next.historyRevision);
      if (newHistory < oldHistory) return current;
      // An in-flight memory snapshot can observe invalidation before the native
      // basis refresh. It must not overwrite an already refreshed equal-history
      // event when asynchronous replies arrive out of order.
      if (newHistory === oldHistory && next.error === "LIVE_TIME_TAKEN_PENDING"
        && previous.error !== "LIVE_TIME_TAKEN_PENDING") return current;
    }
    return incoming;
  }
  return current;
}

function timerStateNeedsLiveSampling(state: TimerStateKind): boolean {
  return state === "running" || state === "break" || state === "overtime_running";
}

export function snapshotTimerSession(): Promise<TimerSessionPayload> {
  return invoke<TimerSessionPayload>("timer_session_snapshot");
}

export async function connectTimerSessionProjection(
  onPayload: (payload: TimerSessionPayload) => void,
): Promise<() => void> {
  const unlisten = await listen<TimerSessionPayload>(TIMER_SESSION_EVENT_NAME, (event) => {
    onPayload(event.payload);
  });

  try {
    const snapshot = await snapshotTimerSession();
    onPayload(snapshot);
    return unlisten;
  } catch (error: unknown) {
    unlisten();
    throw error;
  }
}

export async function connectLiveTimerSessionProjection(
  onPayload: (payload: TimerSessionPayload) => void,
  onSampleError?: (error: unknown) => void,
): Promise<() => void> {
  let disposed = false;
  let latest: TimerSessionPayload | null = null;
  let sampleTimeout: number | null = null;

  function clearSample(): void {
    if (sampleTimeout !== null) {
      window.clearTimeout(sampleTimeout);
      sampleTimeout = null;
    }
  }

  function scheduleSample(): void {
    clearSample();
    if (disposed || latest === null || !timerStateNeedsLiveSampling(latest.runtime.timer.state)) {
      return;
    }

    sampleTimeout = window.setTimeout(() => {
      sampleTimeout = null;
      void snapshotTimerSession()
        .then((snapshot) => {
          if (disposed) return;
          accept(snapshot);
        })
        .catch((error: unknown) => {
          if (disposed) return;
          onSampleError?.(error);
          scheduleSample();
        });
    }, LIVE_TIMER_SAMPLE_INTERVAL_MS);
  }

  function accept(incoming: TimerSessionPayload): void {
    latest = applyTimerSessionProjection(latest, incoming);
    onPayload(incoming);
    scheduleSample();
  }

  const unlisten = await listen<TimerSessionPayload>(TIMER_SESSION_EVENT_NAME, (event) => {
    if (!disposed) accept(event.payload);
  });

  try {
    accept(await snapshotTimerSession());
  } catch (error: unknown) {
    disposed = true;
    clearSample();
    unlisten();
    throw error;
  }

  return () => {
    disposed = true;
    clearSample();
    unlisten();
  };
}


async function committedTimerMutation(
  command: string,
  args?: Record<string, unknown>,
): Promise<TimerSessionPayload> {
  const result = await invoke<TimerSessionPayload>(command, args);
  await emitBoardInvalidated();
  return result;
}

async function committedOptionalTimerMutation(
  command: string,
  args?: Record<string, unknown>,
): Promise<TimerSessionPayload | null> {
  const result = await invoke<TimerSessionPayload | null>(command, args);
  if (result !== null) await emitBoardInvalidated();
  return result;
}

export type FocusQueueAdmission = {
  scopeListId: string | null;
  displayTimezone: string;
  expectedListId: string;
  expectedUpdatedAt: string;
  firstInQueue: boolean;
  calendarStart?: boolean;
};

export function focusQueueAdmission(board: ListBoardSnapshot, task: ListBoardTask, firstInQueue: boolean): FocusQueueAdmission {
  if (!task.updatedAt || (board.target.kind === "list" && board.target.id !== task.listId)) {
    throw new Error("The Focus task changed. Refresh the queue before starting.");
  }
  return {
    scopeListId: board.target.kind === "list" ? board.target.id : null,
    displayTimezone: board.displayTimezone,
    expectedListId: task.listId, expectedUpdatedAt: task.updatedAt, firstInQueue,
  };
}

export function startTimerTask(taskId: string, mode: TimerMode, queueAdmission?: FocusQueueAdmission): Promise<TimerSessionPayload> {
  return committedTimerMutation("timer_start_task", { taskId, mode, ...(queueAdmission ? { queueAdmission } : {}) });
}

export async function pauseTimer(source: TimerSessionPayload | null): Promise<TimerSessionPayload> {
  return committedTimerMutation("timer_pause", { expected: expectedWork(source?.runtime.timer.task_id, source) });
}

export function pauseTimerForFocusHome(): Promise<TimerSessionPayload | null> {
  return committedOptionalTimerMutation("timer_pause_for_focus_home");
}

export function resumeTimerFromFocusHome(resumeNonce?: string): Promise<TimerSessionPayload | null> {
  return committedOptionalTimerMutation(
    "timer_resume_focus_home_pause",
    resumeNonce === undefined ? undefined : { resumeNonce },
  );
}

export async function resumeTimer(source: TimerSessionPayload | null): Promise<TimerSessionPayload> {
  return committedTimerMutation("timer_resume", { expected: expectedWork(source?.runtime.timer.task_id, source) });
}

export async function extendTimer(source: TimerSessionPayload | null): Promise<TimerSessionPayload> {
  return committedTimerMutation("timer_extend", { expected: expectedWork(source?.runtime.timer.task_id, source) });
}

export function startPostCompletionBreak(taskId: string): Promise<TimerSessionPayload> {
  return committedTimerMutation("timer_start_post_completion_break", { taskId });
}

export async function startManualBreakTimer(durationMs: number, source: TimerSessionPayload): Promise<TimerSessionPayload> {
  if (!Number.isSafeInteger(durationMs) || durationMs <= 0) {
    return Promise.reject(new Error("Manual break duration must be a positive safe integer."));
  }
  return committedTimerMutation("timer_start_manual_break", {
    durationMs, expected: expectedWork(source.runtime.timer.task_id, source),
  });
}

export function skipPostCompletionBreak(sessionId: string): Promise<TimerSessionPayload> {
  return committedTimerMutation("timer_skip_post_completion_break", { sessionId });
}

export async function skipBreakTimer(source: TimerSessionPayload): Promise<TimerSessionPayload> {
  const { open_session_id: sessionId, timer } = source.runtime;
  if (!sessionId || timer.state !== "break" || (timer.break_kind !== "manual" && timer.break_kind !== "pomodoro")) {
    throw new Error("The break changed. Check the current timer before trying again.");
  }
  return committedTimerMutation("timer_skip_break", { sessionId });
}

// Use the identity captured with the user's action. A newer snapshot can
// refer to another run of the same task and must not retarget the command.
function expectedWork(taskId: string | null | undefined, source: TimerSessionPayload | null) {
  const sessionId = source?.runtime.open_session_id;
  if (!source || !taskId || !sessionId || source.runtime.timer.task_id !== taskId
    || source.runtime.timer.state === "idle" || source.runtime.timer.state === "break") {
    throw new Error("The active session changed. Check the current task before trying again.");
  }
  return { taskId, sessionId };
}

export async function completeTimerTask(taskId: string, source: TimerSessionPayload | null): Promise<TimerSessionPayload> {
  return committedTimerMutation("timer_complete_task", { expected: expectedWork(taskId, source) });
}

export async function skipTimerTask(taskId: string, source: TimerSessionPayload): Promise<TimerSessionPayload> {
  return committedTimerMutation("timer_skip_task", { expected: expectedWork(taskId, source) });
}

export async function switchTimerTask(
  taskId: string,
  mode: TimerMode,
  source: TimerSessionPayload | null,
  sourceTaskId = source?.runtime.timer.task_id,
  queueAdmission?: FocusQueueAdmission,
): Promise<TimerSessionPayload> {
  return committedTimerMutation("timer_switch_task", {
    taskId, mode, expected: expectedWork(sourceTaskId, source), ...(queueAdmission ? { queueAdmission } : {}),
  });
}

export function setPausedTimerEstimate(
  request: SetPausedTimerEstimateRequest,
): Promise<TimerSessionPayload> {
  return committedTimerMutation("timer_set_estimate", request);
}

export function setPausedTimerTimeTaken(
  request: SetPausedTimerTimeTakenRequest,
): Promise<TimerSessionPayload> {
  return committedTimerMutation("timer_set_time_taken", request);
}
