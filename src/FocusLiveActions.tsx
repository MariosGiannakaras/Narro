import { ActionIcon } from "./ActionIcon";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useRef, useState } from "react";
import { formatInvokeError } from "./diagnosticApi";
import type { FocusCompletionSuccessState } from "./FocusCompletionSuccess";
import { createFocusActionGate, type FocusMutationAction } from "./focusActionGate";
import { FocusLiveMetrics, type FocusMetricKind } from "./FocusLiveMetrics";
import { FocusLiveSubtasks } from "./FocusLiveSubtasks";
import {
  getListBoardSnapshot,
  type ListBoardRequestTarget,
  type ListBoardSnapshot,
  type ListBoardTask,
} from "./listBoardApi";
import {
  FOCUS_IN_APP_SHORTCUT_EVENT,
  hasActiveModalShortcutBoundary,
  isEditableShortcutTarget,
  isFocusActionShortcut,
  resolveInAppShortcut,
  type InAppShortcut,
} from "./inAppShortcuts";
import { Tooltip } from "./overlayPrimitives";
import { usePreferenceSettingsProjection } from "./usePreferenceSettingsProjection";
import { TaskNotes } from "./TaskNotes";
import {
  DEFAULT_SUCCESS_SOUND,
  playLocalSound,
} from "./localSoundCatalog";
import {
  completeTimerTask,
  extendTimer,
  pauseTimer,
  resumeTimer,
  skipBreakTimer,
  skipTimerTask,
  snapshotTimerSession,
  startManualBreakTimer,
  startTimerTask,
  switchTimerTask,
  type TimerMode,
  type TimerSessionPayload,
  type TimerSnapshot,
} from "./timerSessionApi";

export type FocusAutomaticAdvanceState = {
  completedTaskId: string;
  nextTaskId: string | null;
  nextTaskTitle: string | null;
  phase: "completing" | "pending" | "refresh-blocked";
};

type FocusLiveActionsProps = {
  task: ListBoardTask;
  target: ListBoardRequestTarget;
  timer: TimerSessionPayload;
  fixtureMode: boolean;
  fixtureMetricEditor?: FocusMetricKind | null;
  onTimerPayload: (payload: TimerSessionPayload) => void;
  onTaskMutationCommitted?: () => Promise<void>;
  presentation?: "panel" | "floating";
  onReturnToPanel?: () => void;
  transitionPending?: boolean;
  presentationActive?: boolean;
  onEnsureNotesVisible?: () => boolean | Promise<boolean>;
  onCompletionSuccess?: (state: FocusCompletionSuccessState, board?: ListBoardSnapshot | null) => void;
  onAutomaticAdvance?: (state: FocusAutomaticAdvanceState | null, feedback?: string, failure?: string) => void;
};

type FocusAction = FocusMutationAction;

function isEligibleQueueTask(task: ListBoardTask): boolean {
  return task.scheduledLocalTime === null || task.isOverdue;
}

function nextEligibleTask(board: ListBoardSnapshot, currentTaskId: string): ListBoardTask | null {
  return board.today.tasks.find(
    (candidate) => candidate.id !== currentTaskId && isEligibleQueueTask(candidate),
  ) ?? null;
}

export function focusModeForTask(currentMode: TimerMode | null, task: ListBoardTask): TimerMode {
  if (currentMode?.kind === "pomodoro") {
    return currentMode;
  }
  const seconds = task.estSeconds;
  if (seconds !== null && Number.isSafeInteger(seconds) && seconds > 0) {
    return { kind: "est_countdown", est_ms: seconds * 1_000 };
  }
  return { kind: "count_up" };
}

function actionState(timer: TimerSnapshot): {
  breakEnabled: boolean;
  pauseResumeEnabled: boolean;
  pauseResumeLabel: "Pause" | "Resume";
  skipEnabled: boolean;
  doneEnabled: boolean;
  extendEnabled: boolean;
} {
  const working = timer.state === "running"
    || timer.state === "paused"
    || timer.state === "overtime_running"
    || timer.state === "overtime_paused";
  const paused = timer.state === "paused" || timer.state === "overtime_paused";
  const breakState = timer.state === "break";
  return {
    breakEnabled: working,
    pauseResumeEnabled: working || breakState,
    pauseResumeLabel: paused || breakState ? "Resume" : "Pause",
    skipEnabled: working || timer.state === "time_up",
    doneEnabled: working || timer.state === "time_up",
    extendEnabled: timer.state === "time_up",
  };
}

function assertExpectedLiveTask(payload: TimerSessionPayload, expectedTaskId: string): void {
  if (payload.runtime.timer.task_id !== expectedTaskId || payload.runtime.timer.state === "idle") {
    throw new Error("The live task changed before the Focus action could run. Refresh the Focus Panel and try again.");
  }
}

type FloatingActionIconKind = "break" | "notes" | "pause" | "resume" | "skip" | "extend" | "done" | "return";

function FloatingActionIcon({ kind }: { kind: FloatingActionIconKind }) {
  const common = {
    width: 18,
    height: 18,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.8,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
  };

  switch (kind) {
    case "break":
      return <svg {...common}><path d="M7 8h10a4 4 0 0 1 3.8 2.8l1 5.1a2 2 0 0 1-3.3 1.8L16 15H8l-2.5 2.7a2 2 0 0 1-3.3-1.8l1-5.1A4 4 0 0 1 7 8Z" /><path d="M7 10v4M5 12h4" /><circle cx="16" cy="11" r=".5" /><circle cx="18" cy="13" r=".5" /></svg>;
    case "notes":
      return <svg {...common}><path d="M6 3h9l3 3v15H6Z" /><path d="M15 3v4h4M9 11h6M9 15h6" /></svg>;
    case "pause":
      return <svg {...common}><path d="M9 6v12M15 6v12" /></svg>;
    case "resume":
      return <svg {...common}><path d="m9 6 9 6-9 6Z" /></svg>;
    case "skip":
      return <svg {...common}><path d="m7 6 8 6-8 6Z" /><path d="M17 6v12" /></svg>;
    case "extend":
      return <svg {...common}><circle cx="12" cy="12" r="8" /><path d="M12 8v8M8 12h8" /></svg>;
    case "done":
      return <svg {...common}><circle cx="12" cy="12" r="8" /><path d="m8.5 12 2.2 2.2 4.8-5" /></svg>;
    case "return":
      return <ActionIcon name="timer-to-panel" size={18} />;
  }
}

type FloatingActionButtonProps = {
  action: string;
  label: string;
  pillLabel?: string;
  icon: FloatingActionIconKind;
  disabled?: boolean;
  expanded?: boolean;
  align?: "start" | "center" | "end";
  onClick: () => void;
};

function FloatingActionButton({
  action,
  label,
  pillLabel = label,
  icon,
  disabled = false,
  expanded,
  align = "center",
  onClick,
}: FloatingActionButtonProps) {
  return (
    <Tooltip content={label} placement="bottom" align={align} boundarySelector=".floating-timer-foundation">
      <button
        type="button"
        className="floating-timer-foundation__action motion-interactive"
        data-floating-action={action}
        aria-label={label}
        aria-expanded={expanded}
        disabled={disabled}
        onClick={onClick}
      >
        <FloatingActionIcon kind={icon} />
        <span className="floating-timer-foundation__action-label" aria-hidden="true">{pillLabel}</span>
      </button>
    </Tooltip>
  );
}

export function FocusLiveActions({
  task,
  target,
  timer,
  fixtureMode,
  fixtureMetricEditor = null,
  onTimerPayload,
  onTaskMutationCommitted,
  presentation = "panel",
  onReturnToPanel,
  transitionPending = false,
  presentationActive = true,
  onEnsureNotesVisible,
  onCompletionSuccess,
  onAutomaticAdvance,
}: FocusLiveActionsProps) {
  const [pendingAction, setPendingAction] = useState<FocusAction | null>(null);
  const actionGateRef = useRef<ReturnType<typeof createFocusActionGate> | null>(null);
  if (actionGateRef.current === null) actionGateRef.current = createFocusActionGate();
  const actionGate = actionGateRef.current;
  const [notesExpanded, setNotesExpanded] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const shortcutHandlerRef = useRef<(shortcut: InAppShortcut) => void>(() => {});
  const timerState = timer.runtime.timer.state;
  const previousTimerStateRef = useRef(timerState);
  const state = actionState(timer.runtime.timer);
  const busy = !presentationActive
    || pendingAction !== null
    || (presentation === "floating" && transitionPending);
  const preferences = usePreferenceSettingsProjection(fixtureMode);
  const defaultBreakMs = preferences.snapshot
    ? preferences.snapshot.focus.defaultBreakSeconds * 1_000
    : null;
  const hideTaskTimes = preferences.snapshot?.general.hideTaskTimes ?? false;
  // Do not commit Done while the saved celebration/sound policy is unknown.
  // An unavailable Preferences read still permits Done with no optional effects.
  const doneSettingsPending = !fixtureMode && !preferences.settled;
  const showSuccessScreen = preferences.snapshot?.celebration.showSuccessScreen ?? Boolean(fixtureMode);

  useEffect(() => {
    const previousTimerState = previousTimerStateRef.current;
    if ((timerState === "time_up" && previousTimerState !== "time_up")
      || (timerState === "overtime_running" && previousTimerState === "running")) {
      setStatus(null);
    }
    previousTimerStateRef.current = timerState;
  }, [timerState]);

  const applyPayload = (payload: TimerSessionPayload) => {
    onTimerPayload(payload);
    setError(null);
  };

  const fail = (failure: unknown) => {
    setStatus(null);
    setError(formatInvokeError(failure));
  };

  const beginMutation = (action: FocusAction): boolean => {
    if (fixtureMode || busy || !actionGate.tryBegin(action)) return false;
    setPendingAction(action);
    setStatus(null);
    setError(null);
    return true;
  };

  const finishMutation = (action: FocusAction): void => {
    actionGate.finish(action);
    setPendingAction(null);
  };

  const run = async (
    action: FocusAction,
    mutation: () => Promise<TimerSessionPayload>,
    success: string | ((committed: TimerSessionPayload) => string),
  ) => {
    if (!beginMutation(action)) return;
    try {
      const committed = await mutation();
      applyPayload(committed);
      setStatus(typeof success === "string" ? success : success(committed));
    } catch (failure: unknown) {
      fail(failure);
    } finally {
      finishMutation(action);
    }
  };

  const beginBreak = () => {
    if (fixtureMode || busy || actionGate.current() !== null) return;
    if (defaultBreakMs === null) {
      setStatus(null);
      setError(preferences.error
        ? `Break settings are unavailable. ${preferences.error}`
        : "Break settings are still loading.");
      return;
    }
    void run("break", () => startManualBreakTimer(defaultBreakMs), "Break started.");
  };

  const skipBreakFeedback = (committed: TimerSessionPayload): string => {
    // The native timer may have reached the automatic manual-break boundary
    // while the Skip IPC was queued; use its committed outcome, not the UI's
    // stale pre-click Break state. Pomodoro skip stays explicitly paused.
    const committedState = committed.runtime.timer.state;
    if (committedState === "paused" || committedState === "overtime_paused") {
      return "Break skipped. Work paused.";
    }
    if (committedState === "running" || committedState === "overtime_running") {
      return "Break ended. Work resumed.";
    }
    return "Break ended.";
  };

  const handlePauseResume = () => {
    const timerState = timer.runtime.timer.state;
    if (timerState === "break") {
      void run("pause_resume", skipBreakTimer, skipBreakFeedback);
      return;
    }
    if (timerState === "paused" || timerState === "overtime_paused") {
      void run("pause_resume", resumeTimer, "Task resumed.");
      return;
    }
    void run("pause_resume", pauseTimer, "Task paused.");
  };

  const handleSkip = async () => {
    if (!beginMutation("skip")) return;
    try {
      const [freshBoard, authoritative] = await Promise.all([
        getListBoardSnapshot(target),
        snapshotTimerSession(),
      ]);
      assertExpectedLiveTask(authoritative, task.id);
      if (authoritative.runtime.timer.state === "break") {
        throw new Error("Skip is unavailable during a break. Resume work first.");
      }

      const next = nextEligibleTask(freshBoard, task.id);
      const payload = next
        ? await switchTimerTask(next.id, focusModeForTask(authoritative.runtime.timer.mode, next))
        : await skipTimerTask();
      applyPayload(payload);
      setNotesExpanded(false);
      setStatus(next ? `Skipped to ${next.title}.` : "Task skipped. No other eligible task is available in this Focus view.");
    } catch (failure: unknown) {
      fail(failure);
    } finally {
      finishMutation("skip");
    }
  };

  const handleDone = async () => {
    if (doneSettingsPending || !beginMutation("done")) return;
    let ownsCompletionIntent = false;
    try {
      const [freshBoard, authoritative] = await Promise.all([
        getListBoardSnapshot(target),
        snapshotTimerSession(),
      ]);
      assertExpectedLiveTask(authoritative, task.id);
      if (authoritative.runtime.timer.state === "break") {
        throw new Error("Done is unavailable during a break. Resume work first.");
      }

      const next = nextEligibleTask(freshBoard, task.id);
      const nextMode = next ? focusModeForTask(authoritative.runtime.timer.mode, next) : null;
      // Native completion emits its committed idle event before IPC resolves.
      // Parent ownership must precede dispatch, for both Success ON and OFF.
      onAutomaticAdvance?.({
        completedTaskId: task.id,
        nextTaskId: next?.id ?? null,
        nextTaskTitle: next?.title ?? null,
        phase: "completing",
      });
      ownsCompletionIntent = Boolean(onAutomaticAdvance);
      const completed = await completeTimerTask();
      // The sound switch is independent from the success-screen presentation.
      // Never play before the authoritative completion transaction commits.
      const celebration = preferences.snapshot?.celebration;
      if (celebration?.successSoundEnabled) {
        const successSound = celebration.successSound ?? DEFAULT_SUCCESS_SOUND;
        void playLocalSound(
          successSound,
          celebration.successSoundVolumePercent,
        ).catch((soundFailure: unknown) => {
          console.warn("Success sound could not play after committed task completion.", soundFailure);
        });
      }

      if (showSuccessScreen) {
        let postCompletionBoard: ListBoardSnapshot | null = null;
        try {
          postCompletionBoard = await getListBoardSnapshot(target);
        } catch {
          // Completion is committed; keep the success gate if the secondary board read fails.
        }
        const completedTask = postCompletionBoard?.done.tasks.find((candidate) => candidate.id === task.id) ?? task;
        const nextAfterCompletion = postCompletionBoard ? nextEligibleTask(postCompletionBoard, task.id) : next;
        const nextAfterCompletionMode = nextAfterCompletion
          ? focusModeForTask(authoritative.runtime.timer.mode, nextAfterCompletion)
          : null;
        onCompletionSuccess?.({
          completedTaskId: completedTask.id,
          completedTaskTitle: completedTask.title,
          estSeconds: completedTask.estSeconds,
          timeTakenSeconds: completedTask.timeTakenSeconds,
          funGifEnabled: celebration?.funGif === true,
          nextTask: nextAfterCompletion && nextAfterCompletionMode
            ? { id: nextAfterCompletion.id, title: nextAfterCompletion.title, mode: nextAfterCompletionMode }
            : null,
        }, postCompletionBoard);
        onAutomaticAdvance?.(null);
        ownsCompletionIntent = false;
        applyPayload(completed);
        setNotesExpanded(false);
        if (onTaskMutationCommitted) {
          try {
            await onTaskMutationCommitted();
          } catch {
            // Do not turn a committed completion into a retryable failure.
          }
        }
        return;
      }

      // Completion is committed. The old live-card component can unmount as
      // soon as the idle timer payload publishes. Keep the visual handoff in
      // the parent FocusPanel until both the next timer and the refreshed
      // queue are authoritative, so it cannot flash "No live task" or re-offer
      // the completed row between two independently arriving projections.
      const advance: FocusAutomaticAdvanceState = {
        completedTaskId: task.id,
        nextTaskId: next?.id ?? null,
        nextTaskTitle: next?.title ?? null,
        phase: "pending",
      };
      onAutomaticAdvance?.(advance);
      applyPayload(completed);
      setNotesExpanded(false);

      let feedback = "Task completed. No other eligible task is available in this Focus view.";
      if (next && nextMode) {
        // Completion has already committed. Never turn this Done into a
        // retryable failure if the next start fails: reconcile the real timer
        // and report the partial result without changing the saved Done.
        try {
          const started = await startTimerTask(next.id, nextMode);
          applyPayload(started);
          feedback = `Task completed. ${next.title} is now live.`;
        } catch (nextFailure: unknown) {
          const detail = formatInvokeError(nextFailure);
          try {
            const latest = await snapshotTimerSession();
            applyPayload(latest);
          } catch {
            // Keep committed idle payload if even the recovery read fails.
          }
          feedback = `Task completed, but the next task could not start automatically. ${detail}`;
        }
      }
      if (onAutomaticAdvance) {
        try {
          // The timer and board are distinct IPC projections. Do not release
          // the parent-owned pending state before the fresh board is installed.
          if (!onTaskMutationCommitted) throw new Error("Focus board refresh is unavailable.");
          await onTaskMutationCommitted();
          onAutomaticAdvance(null, feedback);
        } catch (refreshFailure: unknown) {
          onAutomaticAdvance(
            { ...advance, phase: "refresh-blocked" },
            `${feedback} Focus could not refresh its task list. ${formatInvokeError(refreshFailure)} Reopen Focus to reconcile it.`,
          );
        }
      } else {
        setStatus(feedback);
      }
    } catch (failure: unknown) {
      if (ownsCompletionIntent) onAutomaticAdvance?.(null, undefined, formatInvokeError(failure));
      fail(failure);
    } finally {
      finishMutation("done");
    }
  };

  shortcutHandlerRef.current = (shortcut: InAppShortcut) => {
    if (!isFocusActionShortcut(shortcut)) return;
    setError(null);

    switch (shortcut) {
      case "start-break":
        if (!state.breakEnabled) {
          setStatus("Break is unavailable until an active task is running or paused.");
          return;
        }
        beginBreak();
        return;
      case "pause-resume":
        if (!state.pauseResumeEnabled) {
          setStatus("Pause or resume is unavailable without an active task or break.");
          return;
        }
        handlePauseResume();
        return;
      case "skip-task":
        if (!state.skipEnabled) {
          setStatus(
            timer.runtime.timer.state === "break"
              ? "Skip task is unavailable during a break. Resume work first."
              : "Skip task is unavailable without an active task.",
          );
          return;
        }
        void handleSkip();
        return;
      case "finish-task":
        if (!state.doneEnabled) {
          setStatus(
            timer.runtime.timer.state === "break"
              ? "Finish task is unavailable during a break. Resume work first."
              : "Finish task is unavailable without an active task.",
          );
          return;
        }
        void handleDone();
        return;
      case "notes":
        if (busy) {
          setStatus("Notes are unavailable while another Focus action is in progress.");
          return;
        }
        setStatus(null);
        if (!onEnsureNotesVisible) {
          setNotesExpanded(true);
          return;
        }
        void Promise.resolve(onEnsureNotesVisible())
          .then((accepted) => {
            if (accepted) setNotesExpanded(true);
            else setStatus("Notes could not be opened while the Floating Timer is changing size.");
          })
          .catch((failure: unknown) => fail(failure));
        return;
    }
  };

  useEffect(() => {
    if (fixtureMode || !presentationActive) return;

    let disposed = false;
    let stopListening: (() => void) | undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      const shortcut = resolveInAppShortcut(event);
      if (!shortcut || event.defaultPrevented) return;
      if (hasActiveModalShortcutBoundary()) {
        event.preventDefault();
        return;
      }
      if (!isFocusActionShortcut(shortcut) || isEditableShortcutTarget(event.target)) return;
      event.preventDefault();
      shortcutHandlerRef.current(shortcut);
    };

    window.addEventListener("keydown", onKeyDown);
    void listen<InAppShortcut>(FOCUS_IN_APP_SHORTCUT_EVENT, (event) => {
      if (!disposed && isFocusActionShortcut(event.payload) && !hasActiveModalShortcutBoundary()) {
        shortcutHandlerRef.current(event.payload);
      }
    })
      .then((unlisten) => {
        if (disposed) unlisten();
        else stopListening = unlisten;
      })
      .catch((failure: unknown) => {
        if (!disposed) setError(`Focus shortcut routing could not start. ${formatInvokeError(failure)}`);
      });

    return () => {
      disposed = true;
      window.removeEventListener("keydown", onKeyDown);
      stopListening?.();
    };
  }, [fixtureMode, presentationActive]);

  const floating = presentation === "floating";
  const notesEditor = (
    <TaskNotes
      taskId={task.id}
      listId={task.listId}
      taskTitle={task.title}
      expanded={notesExpanded}
      canExpand
      readOnly={false}
      allowTitleEdit={!fixtureMode && presentation === "panel"}
      onTitleCommitted={onTaskMutationCommitted}
      onToggleExpanded={() => setNotesExpanded((expanded) => !expanded)}
      onMutationStatus={(message, detail) => {
        setStatus(message || null);
        setError(detail);
      }}
      onRefreshBlocked={(message) => {
        setStatus(null);
        setError(message);
      }}
    />
  );

  return (
    <div
      className={floating ? "floating-timer-foundation__actions-wrap" : "focus-panel__live-actions-wrap"}
      data-focus-live-actions="true"
      data-live-actions-presentation={presentation}
    >
      {!floating ? (
        <>
          <FocusLiveMetrics
            task={task}
            target={target}
            timer={timer}
            fixtureMode={fixtureMode}
            fixtureEditor={fixtureMetricEditor}
            interactionBlocked={busy}
            hideTaskTimes={hideTaskTimes}
            onTimerPayload={applyPayload}
          />

          {/* Keep the draft with its work task while Break owns the card. */}
          <div hidden={timerState === "break"} inert={timerState === "break"}>
            <FocusLiveSubtasks
              task={task}
              target={target}
              fixtureMode={fixtureMode}
              interactionPending={timerState === "break"}
            />
          </div>

          <div className="focus-panel__live-actions" role="group" aria-label="Live task actions">
            <button
              type="button"
              data-focus-action="break"
                aria-label="Start break"
              disabled={busy || !state.breakEnabled || defaultBreakMs === null}
              onClick={beginBreak}
            >
                <FloatingActionIcon kind="break" />
                <span className="focus-panel__live-action-label" aria-hidden="true">Break</span>
              </button>
            <button
              type="button"
              data-focus-action="notes"
                aria-label="Notes"
              aria-expanded={notesExpanded}
              disabled={busy}
              onClick={() => setNotesExpanded((expanded) => !expanded)}
            >
                <FloatingActionIcon kind="notes" />
                <span className="focus-panel__live-action-label" aria-hidden="true">Notes</span>
              </button>
            {state.extendEnabled ? (
              <button
                type="button"
                data-focus-action="extend"
                aria-label="Extend timer"
                disabled={busy}
                onClick={() => void run("extend", extendTimer, "Timer extended into overtime.")}
              >
                <FloatingActionIcon kind="extend" />
                <span className="focus-panel__live-action-label" aria-hidden="true">Extend</span>
              </button>
            ) : (
              <button
                type="button"
                data-focus-action="pause-resume"
                aria-label={state.pauseResumeLabel}
                disabled={busy || !state.pauseResumeEnabled}
                onClick={handlePauseResume}
              >
                <FloatingActionIcon kind={state.pauseResumeLabel === "Resume" ? "resume" : "pause"} />
                <span className="focus-panel__live-action-label" aria-hidden="true">{state.pauseResumeLabel}</span>
              </button>
            )}
            <button
              type="button"
              data-focus-action="skip"
                aria-label="Skip task"
              disabled={busy || !state.skipEnabled}
              onClick={() => void handleSkip()}
            >
                <FloatingActionIcon kind="skip" />
                <span className="focus-panel__live-action-label" aria-hidden="true">Skip</span>
              </button>
            <button
              type="button"
              data-focus-action="done"
                aria-label="Complete task"
              disabled={busy || !state.doneEnabled || doneSettingsPending}
              onClick={() => void handleDone()}
            >
                <FloatingActionIcon kind="done" />
                <span className="focus-panel__live-action-label" aria-hidden="true">Done</span>
              </button>
          </div>
        </>
      ) : (
        <div className="floating-timer-foundation__actions" role="group" aria-label="Floating Timer actions">
          <FloatingActionButton
            action="break"
            label="Start break"
            pillLabel="Break"
            icon="break"
            align="start"
            disabled={busy || !state.breakEnabled || defaultBreakMs === null}
            onClick={beginBreak}
          />
          <FloatingActionButton
            action="notes"
            label="Notes"
            icon="notes"
            expanded={notesExpanded}
            disabled={busy}
            onClick={() => {
              if (notesExpanded) { setNotesExpanded(false); return; }
              if (!onEnsureNotesVisible) { setNotesExpanded(true); return; }
              void Promise.resolve(onEnsureNotesVisible())
                .then((accepted) => { if (accepted) setNotesExpanded(true); })
                .catch((failure: unknown) => fail(failure));
            }}
          />
          {state.extendEnabled ? (
            <FloatingActionButton
              action="extend"
              label="Extend timer"
              pillLabel="Extend"
              icon="extend"
              disabled={busy}
              onClick={() => void run("extend", extendTimer, "Timer extended into overtime.")}
            />
          ) : (
            <FloatingActionButton
              action="pause-resume"
              label={state.pauseResumeLabel}
              icon={state.pauseResumeLabel === "Resume" ? "resume" : "pause"}
              disabled={busy || !state.pauseResumeEnabled}
              onClick={handlePauseResume}
            />
          )}
          <FloatingActionButton
            action="skip"
            label="Skip task"
            pillLabel="Skip"
            icon="skip"
            disabled={busy || !state.skipEnabled}
            onClick={() => void handleSkip()}
          />
          <FloatingActionButton
            action="done"
            label="Complete task"
            pillLabel="Done"
            icon="done"
            disabled={busy || !state.doneEnabled || doneSettingsPending}
            onClick={() => void handleDone()}
          />
          <FloatingActionButton
            action="return-to-panel"
            label="Return to Focus Panel"
            pillLabel="Focus"
            icon="return"
            align="end"
            disabled={transitionPending || !onReturnToPanel}
            onClick={() => onReturnToPanel?.()}
          />
        </div>
      )}

      {floating ? (
        <div className="floating-timer-foundation__notes" hidden={!notesExpanded}>{notesEditor}</div>
      ) : (
        <div className="focus-panel__notes" hidden={!notesExpanded}>{notesEditor}</div>
      )}

      {status ? (
        <div className={floating ? "floating-timer-foundation__action-status type-metadata" : "focus-panel__action-status type-metadata"} role="status">
          {status}
        </div>
      ) : null}
      {error || preferences.error ? (
        <div className={floating ? "floating-timer-foundation__action-error type-metadata" : "focus-panel__action-error type-metadata"} role="alert">
          {error ?? preferences.error}
        </div>
      ) : null}
    </div>
  );
}
