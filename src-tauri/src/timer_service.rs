use crate::domain::ids::{ListId, SessionId, TaskId};
use crate::domain::preferences::SleepAccountingPolicy;
use crate::domain::tasks::SetTaskTimeTakenInput;
use crate::domain::timed_alert_events::{TimedAlertEffectPayload, TIMED_ALERT_EFFECT_EVENT_NAME};
use crate::domain::timer_events::{
    TimerSessionChange, TimerSessionPayload, TIMER_SESSION_EVENT_NAME,
};
use crate::error::{CommandError, CommandResult};
use crate::focus_entry::{FocusEntryError, FocusQueueAdmission};
use crate::notifications;
use crate::persistence::pomodoro_effects::{
    awaiting_resume_for_current_open_work_session, awaiting_resume_for_open_work_session,
    claim_pending_notifications, ensure_boundary_decision, PomodoroBoundaryEffect,
    PomodoroBoundaryEffectError, PomodoroBoundaryEffectKind,
};
use crate::persistence::preferences::get_preferences;
use crate::persistence::sleep_accounting::session_sleep_accounting_policy;
use crate::persistence::timed_alert_effects::{
    claim_pending_timed_alerts, observe_timed_alert_run,
    reconcile_timed_alert_cursor_after_authoritative_rebase, retire_timed_alert_run,
    TimedAlertEffect, TimedAlertObservation,
};
use crate::persistence::timer_controller::{TimerController, TimerControllerError};
use crate::persistence::timer_runtime::TimerRuntimeStoreError;
use crate::persistence::{configure_connection, PersistenceError};
use crate::timer::runtime::TimerRuntimeError;
use crate::timer::{BreakKind, TimerMode, TimerSnapshot, TimerStateKind};
use chrono::{DateTime, Duration as ChronoDuration, SecondsFormat, Utc};
use rusqlite::Connection;
use std::fmt::{Display, Formatter};
use std::sync::atomic::{AtomicU64, Ordering as AtomicOrdering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{Emitter, Manager, State};

#[path = "timer/sleep_clock.rs"]
mod sleep_clock;
use sleep_clock::{TimerLogicalClock, TimerLogicalClockError};

const BACKGROUND_ADVANCE_INTERVAL: Duration = Duration::from_millis(250);

#[derive(Debug)]
pub enum TimerServiceRecoverError {
    Controller(TimerControllerError),
    DatabasePathUnavailable,
    EffectsConnection(rusqlite::Error),
    EffectsConfiguration(PersistenceError),
    EffectsRecovery(PomodoroBoundaryEffectError),
}

impl Display for TimerServiceRecoverError {
    fn fmt(&self, formatter: &mut Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Controller(error) => Display::fmt(error, formatter),
            Self::DatabasePathUnavailable => formatter.write_str(
                "authoritative timer database path is unavailable for Pomodoro effect persistence",
            ),
            Self::EffectsConnection(error) => {
                write!(
                    formatter,
                    "failed to open Pomodoro effect database connection: {error}"
                )
            }
            Self::EffectsConfiguration(error) => Display::fmt(error, formatter),
            Self::EffectsRecovery(error) => Display::fmt(error, formatter),
        }
    }
}

impl std::error::Error for TimerServiceRecoverError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Controller(error) => Some(error),
            Self::EffectsConnection(error) => Some(error),
            Self::EffectsConfiguration(error) => Some(error),
            Self::EffectsRecovery(error) => Some(error),
            Self::DatabasePathUnavailable => None,
        }
    }
}

impl From<TimerControllerError> for TimerServiceRecoverError {
    fn from(value: TimerControllerError) -> Self {
        Self::Controller(value)
    }
}

struct TimerServiceState {
    controller: TimerController,
    effects_connection: Connection,
    clock: TimerLogicalClock,
    observed_ms: u64,
    recovered_awaiting_resume: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct FocusHomePauseLease {
    nonce: u64,
    revision: u64,
    task_id: TaskId,
    session_id: SessionId,
}

// A task can be stopped and restarted before a delayed WebView action arrives.
// Timer revisions can advance normally, so bind the action to the work session.
#[derive(Clone, Copy, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExpectedWorkSession {
    task_id: TaskId,
    session_id: SessionId,
}

impl ExpectedWorkSession {
    fn matches(self, payload: &TimerSessionPayload) -> bool {
        payload.runtime.timer.task_id == Some(self.task_id)
            && payload.runtime.open_session_id == Some(self.session_id)
            && !matches!(
                payload.runtime.timer.state,
                TimerStateKind::Idle | TimerStateKind::Break
            )
    }
}

pub struct TimerService {
    time_taken_invalidation: crate::persistence::live_time_taken_projection::TimeTakenInvalidation,
    state: Mutex<TimerServiceState>,
    focus_home_pause_lease: Mutex<Option<FocusHomePauseLease>>,
    focus_home_pause_gate: Mutex<()>,
    focus_home_pause_nonce: AtomicU64,
    monotonic_origin: Instant,
}

// Persist Timer transitions under the authoritative mutex, but defer consumer
// callbacks until the mutex guard has gone out of scope. Even an error after a
// committed boundary must publish the committed revision exactly once.
struct DeferredTimerReports<F: FnMut(&TimerSessionPayload)> {
    emit: F,
    pending: Vec<TimerSessionPayload>,
}

impl<F: FnMut(&TimerSessionPayload)> DeferredTimerReports<F> {
    fn new(emit: F) -> Self {
        Self {
            emit,
            pending: Vec::new(),
        }
    }

    fn record(&mut self, payload: &TimerSessionPayload) {
        self.pending.push(payload.clone());
    }

    fn publish(&mut self) {
        for payload in self.pending.drain(..) {
            (self.emit)(&payload);
        }
    }
}

impl<F: FnMut(&TimerSessionPayload)> Drop for DeferredTimerReports<F> {
    fn drop(&mut self) {
        self.publish();
    }
}

impl TimerService {
    pub fn recover(connection: Connection) -> Result<Self, TimerServiceRecoverError> {
        let wall_time = current_wall_time();
        Self::recover_at(connection, &wall_time)
    }

    fn recover_at(
        connection: Connection,
        wall_time: &str,
    ) -> Result<Self, TimerServiceRecoverError> {
        let trace = crate::timer_diagnostics::Scope::enter("recover_at");
        trace.stage("effects-open");
        let database_path = connection
            .path()
            .filter(|path| !path.is_empty())
            .map(str::to_owned)
            .ok_or(TimerServiceRecoverError::DatabasePathUnavailable)?;
        let mut effects_connection =
            Connection::open(database_path).map_err(TimerServiceRecoverError::EffectsConnection)?;
        configure_connection(&effects_connection)
            .map_err(TimerServiceRecoverError::EffectsConfiguration)?;
        trace.stage("effects-recovery");
        let recovered_awaiting_resume =
            awaiting_resume_for_current_open_work_session(&effects_connection)
                .map_err(TimerServiceRecoverError::EffectsRecovery)?;

        let monotonic_origin = Instant::now();
        trace.stage("controller-recovery");
        let controller = TimerController::recover(connection, 0, wall_time)?;
        // The durable alert cursor may have observed more elapsed work than the
        // last timer checkpoint before a crash/restart. Reconcile its observation
        // *only for the same persisted session*; keep its next boundary and any
        // claimed effects so the older alert cannot fire twice.
        let recovered_timer = controller.snapshot().runtime;
        if let (Some(task_id), Some(session_id)) = (
            recovered_timer.timer.task_id,
            recovered_timer.open_session_id,
        ) {
            match reconcile_timed_alert_cursor_after_authoritative_rebase(
                &mut effects_connection,
                task_id,
                session_id,
                work_elapsed_seconds(&controller.snapshot()),
                wall_time,
            ) {
                Ok(true) => eprintln!(
                    "Timed-alert cursor reconciled with recovered timer checkpoint; prior notification boundary preserved"
                ),
                Ok(false) => {}
                Err(error) => eprintln!(
                    "Timed-alert recovery reconciliation failed; original cursor retained: {error}"
                ),
            }
        }
        trace.stage("construct-locks");
        let time_taken_invalidation = controller.time_taken_invalidator();
        crate::timer_diagnostics::milestone(
            "timer-recovery-completed",
            "recover_at",
            "construct-locks",
        );
        Ok(Self {
            time_taken_invalidation,
            state: Mutex::new(TimerServiceState {
                controller,
                effects_connection,
                clock: TimerLogicalClock::new(0),
                observed_ms: 0,
                recovered_awaiting_resume,
            }),
            focus_home_pause_lease: Mutex::new(None),
            focus_home_pause_gate: Mutex::new(()),
            focus_home_pause_nonce: AtomicU64::new(0),
            monotonic_origin,
        })
    }

    pub fn snapshot(&self) -> CommandResult<TimerSessionPayload> {
        let trace = crate::timer_diagnostics::Scope::enter("snapshot");
        trace.stage("lock-state");
        let state = self
            .state
            .lock()
            .map_err(|_| crate::timer_diagnostics::poisoned("state", "snapshot"))?;
        trace.stage("decorate-snapshot");
        decorate_timer_payload(
            &state.effects_connection,
            state.controller.snapshot(),
            state.recovered_awaiting_resume,
        )
    }

    fn short_session_notices(
        &self,
    ) -> CommandResult<Vec<crate::persistence::short_session_undo::ShortSessionNotice>> {
        let mut state = self
            .state
            .lock()
            .map_err(|_| crate::timer_diagnostics::poisoned("state", "short_session_notices"))?;
        Ok(state.controller.short_session_notices())
    }

    fn undo_short_session(&self, app: &tauri::AppHandle, id: SessionId) -> CommandResult<()> {
        let (mut state, _, wall_time) = self.lock_and_sample("undo_short_session")?;
        state
            .controller
            .undo_short_session(id, &wall_time)
            .map_err(|error| {
                use crate::persistence::short_session_undo::ShortUndoError;
                let code = match &error {
                    ShortUndoError::Expired => "SHORT_SESSION_UNDO_EXPIRED",
                    ShortUndoError::Changed => "SHORT_SESSION_UNDO_CHANGED",
                    ShortUndoError::Store(_) => "SHORT_SESSION_UNDO_FAILED",
                };
                CommandError::new(code, error.to_string())
            })?;
        drop(state);
        // Both notifications are best-effort projections of committed history.
        for event in ["board-data-invalidated", "short-session-undo-changed"] {
            if let Err(error) = app.emit(event, ()) {
                eprintln!("Short-session Undo committed, but {event} broadcast failed: {error}");
            }
        }
        Ok(())
    }

    pub(crate) fn time_taken_invalidator(
        &self,
    ) -> crate::persistence::live_time_taken_projection::TimeTakenInvalidation {
        self.time_taken_invalidation.clone()
    }

    /// A periodic checkpoint is crash recovery, not the final normal-Quit boundary.
    /// Capture time after acquiring the same gate as commands/background advancement.
    pub fn checkpoint_before_normal_exit(
        &self,
        app_handle: &tauri::AppHandle,
    ) -> CommandResult<TimerSessionPayload> {
        let trace = crate::timer_diagnostics::Scope::enter("checkpoint_before_normal_exit");
        // Declare before the mutex guard to ensure safe error-path drop order.
        let mut reports =
            DeferredTimerReports::new(|payload| report_timer_change(app_handle, payload));
        trace.stage("lock-state");
        let (mut state, raw_ms, wall_time) =
            self.lock_and_sample("checkpoint_before_normal_exit")?;
        let now_ms = state.clock.now(raw_ms).map_err(clock_error)?;
        let TimerServiceState {
            controller,
            effects_connection,
            observed_ms,
            ..
        } = &mut *state;
        trace.stage("persist-final-checkpoint");
        checkpoint_runtime_before_exit(
            controller,
            effects_connection,
            observed_ms,
            now_ms,
            &wall_time,
            |payload| reports.record(payload),
        )?;
        Ok(controller.snapshot())
    }

    pub fn advance_and_report(&self, app_handle: &tauri::AppHandle) -> CommandResult<()> {
        let trace = crate::timer_diagnostics::Scope::enter("advance_and_report");
        // Declare before the mutex guard to ensure safe error-path drop order.
        let mut reports =
            DeferredTimerReports::new(|payload| report_timer_change(app_handle, payload));
        trace.stage("lock-state");
        let (mut state, raw_ms, wall_time) = self.lock_and_sample("advance_and_report")?;
        let now_ms = state.clock.now(raw_ms).map_err(clock_error)?;
        let TimerServiceState {
            controller,
            effects_connection,
            observed_ms,
            recovered_awaiting_resume,
            ..
        } = &mut *state;

        trace.stage("advance-and-persist-boundary");
        advance_controller_to(
            controller,
            effects_connection,
            observed_ms,
            now_ms,
            &wall_time,
            |payload| reports.record(payload),
        )?;
        record_time_taken_history_projection(
            controller,
            effects_connection,
            *recovered_awaiting_resume,
            |payload| reports.record(payload),
        )?;
        trace.stage("claim-effects");
        let projection = controller.snapshot();
        observe_timed_alerts_best_effort(effects_connection, &projection, false, &wall_time);
        let timed_alerts = claim_timed_alerts_best_effort(effects_connection, &wall_time);
        let pending = claim_notifications_best_effort(effects_connection, &wall_time);
        trace.stage("release-lock");
        drop(state);
        reports.publish();
        submit_claimed_timed_alerts(app_handle, timed_alerts);
        submit_claimed_notifications(app_handle, pending);
        Ok(())
    }

    pub fn handle_power_suspend(
        &self,
        app_handle: &tauri::AppHandle,
        power_tick_ms: impl FnOnce() -> u64,
    ) -> CommandResult<()> {
        let trace = crate::timer_diagnostics::Scope::enter("handle_power_suspend");
        // Declare before the mutex guard to ensure safe error-path drop order.
        let mut reports =
            DeferredTimerReports::new(|payload| report_timer_change(app_handle, payload));
        trace.stage("lock-state");
        let (mut state, raw_ms, wall_time) = self.lock_and_sample("handle_power_suspend")?;
        let power_tick_ms = power_tick_ms();
        if state.clock.is_suspended() {
            return Ok(());
        }

        let now_ms = state
            .clock
            .begin_suspend(raw_ms, power_tick_ms)
            .map_err(clock_error)?;
        let TimerServiceState {
            controller,
            effects_connection,
            observed_ms,
            ..
        } = &mut *state;
        trace.stage("advance-before-suspend");
        advance_controller_to(
            controller,
            effects_connection,
            observed_ms,
            now_ms,
            &wall_time,
            |payload| reports.record(payload),
        )?;
        trace.stage("persist-suspend-checkpoint");
        controller
            .checkpoint(now_ms, &wall_time)
            .map_err(CommandError::timer_operation)?;
        *observed_ms = now_ms;
        let projection = controller.snapshot();
        observe_timed_alerts_best_effort(effects_connection, &projection, false, &wall_time);
        let timed_alerts = claim_timed_alerts_best_effort(effects_connection, &wall_time);
        let pending = claim_notifications_best_effort(effects_connection, &wall_time);
        drop(state);
        reports.publish();
        submit_claimed_timed_alerts(app_handle, timed_alerts);
        submit_claimed_notifications(app_handle, pending);
        Ok(())
    }

    pub fn handle_power_resume(
        &self,
        app_handle: &tauri::AppHandle,
        power_tick_ms: impl FnOnce() -> u64,
    ) -> CommandResult<()> {
        let trace = crate::timer_diagnostics::Scope::enter("handle_power_resume");
        // Declare before the mutex guard to ensure safe error-path drop order.
        let mut reports =
            DeferredTimerReports::new(|payload| report_timer_change(app_handle, payload));
        trace.stage("lock-state");
        let (mut state, raw_ms, wall_time) = self.lock_and_sample("handle_power_resume")?;
        let power_tick_ms = power_tick_ms();
        if !state.clock.is_suspended() {
            return Ok(());
        }

        trace.stage("read-sleep-policy");
        let policy = active_sleep_policy(&state.controller, &state.effects_connection)?;
        let now_ms = state
            .clock
            .resume(raw_ms, power_tick_ms, policy)
            .map_err(clock_error)?;
        let TimerServiceState {
            controller,
            effects_connection,
            observed_ms,
            recovered_awaiting_resume,
            ..
        } = &mut *state;
        trace.stage("advance-after-resume");
        advance_controller_to(
            controller,
            effects_connection,
            observed_ms,
            now_ms,
            &wall_time,
            |payload| reports.record(payload),
        )?;
        trace.stage("persist-resume-checkpoint");
        controller
            .checkpoint(now_ms, &wall_time)
            .map_err(CommandError::timer_operation)?;
        *observed_ms = now_ms;
        let projection = controller.snapshot();
        *recovered_awaiting_resume &= is_paused_pomodoro_projection(&projection);
        observe_timed_alerts_best_effort(effects_connection, &projection, false, &wall_time);
        let timed_alerts = claim_timed_alerts_best_effort(effects_connection, &wall_time);
        let pending = claim_notifications_best_effort(effects_connection, &wall_time);
        drop(state);
        reports.publish();
        submit_claimed_timed_alerts(app_handle, timed_alerts);
        submit_claimed_notifications(app_handle, pending);
        Ok(())
    }

    pub fn start_task(
        &self,
        app_handle: &tauri::AppHandle,
        task_id: TaskId,
        mode: TimerMode,
    ) -> CommandResult<TimerSessionPayload> {
        self.start_task_with_admission(app_handle, task_id, mode, None)
    }

    pub(crate) fn start_task_with_admission(
        &self,
        app_handle: &tauri::AppHandle,
        task_id: TaskId,
        mode: TimerMode,
        admission: Option<&FocusQueueAdmission>,
    ) -> CommandResult<TimerSessionPayload> {
        self.transition(app_handle, |controller, now_ms, wall_time| {
            controller.start_task_with_admission(task_id, mode, now_ms, wall_time, admission)
        })
    }

    fn next_focus_home_pause_nonce(&self) -> CommandResult<u64> {
        self.focus_home_pause_nonce
            .try_update(
                AtomicOrdering::Relaxed,
                AtomicOrdering::Relaxed,
                |current| current.checked_add(1),
            )
            .map(|previous| previous + 1)
            .map_err(|_| {
                CommandError::new(
                    "FOCUS_HOME_PAUSE_NONCE_OVERFLOW",
                    "Focus Home pause provenance counter overflowed",
                )
            })
    }

    pub fn focus_home_pause_nonce(&self) -> CommandResult<Option<u64>> {
        let lease = self.focus_home_pause_lease.lock().map_err(|_| {
            crate::timer_diagnostics::poisoned("focus_home_pause_lease", "focus_home_pause_nonce")
        })?;
        Ok(lease.as_ref().map(|current| current.nonce))
    }

    pub fn pause_for_focus_home(
        &self,
        app_handle: &tauri::AppHandle,
    ) -> CommandResult<Option<TimerSessionPayload>> {
        let trace = crate::timer_diagnostics::Scope::enter("pause_for_focus_home");
        trace.stage("lock-home-gate");
        // Serialize only Home-pause provenance operations. Do not hold the lease
        // mutex across SQLite, event publication or native notification work.
        let _home_pause_gate = self.focus_home_pause_gate.lock().map_err(|_| {
            crate::timer_diagnostics::poisoned("focus_home_pause_gate", "pause_for_focus_home")
        })?;
        let nonce = self.next_focus_home_pause_nonce()?;
        let existing_lease = {
            let lease = self.focus_home_pause_lease.lock().map_err(|_| {
                crate::timer_diagnostics::poisoned("focus_home_pause_lease", "pause_for_focus_home")
            })?;
            *lease
        };

        trace.stage("pause-transaction");
        let payload = self.transition_if(
            app_handle,
            |before| {
                matches!(
                    before.runtime.timer.state,
                    TimerStateKind::Running | TimerStateKind::OvertimeRunning
                ) && before.runtime.timer.task_id.is_some()
                    && before.runtime.open_session_id.is_some()
            },
            TimerController::pause,
        )?;

        let next_lease = if let Some(payload) = payload.as_ref() {
            let task_id = payload.runtime.timer.task_id.ok_or_else(|| {
                CommandError::new(
                    "FOCUS_HOME_PAUSE_BINDING_MISSING",
                    "Home-induced pause has no authoritative task binding",
                )
            })?;
            let session_id = payload.runtime.open_session_id.ok_or_else(|| {
                CommandError::new(
                    "FOCUS_HOME_PAUSE_BINDING_MISSING",
                    "Home-induced pause has no authoritative session binding",
                )
            })?;
            Some(FocusHomePauseLease {
                nonce,
                revision: payload.revision,
                task_id,
                session_id,
            })
        } else {
            let current = self.snapshot()?;
            renew_focus_home_pause_lease(existing_lease, &current, nonce)
        };

        trace.stage("persist-pause-provenance");
        let mut lease = self.focus_home_pause_lease.lock().map_err(|_| {
            crate::timer_diagnostics::poisoned("focus_home_pause_lease", "pause_for_focus_home")
        })?;
        *lease = next_lease;
        Ok(payload)
    }

    pub fn resume_focus_home_pause(
        &self,
        app_handle: &tauri::AppHandle,
        expected_nonce: Option<u64>,
    ) -> CommandResult<Option<TimerSessionPayload>> {
        let trace = crate::timer_diagnostics::Scope::enter("resume_focus_home_pause");
        trace.stage("lock-home-gate");
        let _home_pause_gate = self.focus_home_pause_gate.lock().map_err(|_| {
            crate::timer_diagnostics::poisoned("focus_home_pause_gate", "resume_focus_home_pause")
        })?;
        trace.stage("consume-pause-provenance");
        let lease = {
            let mut lease = self.focus_home_pause_lease.lock().map_err(|_| {
                crate::timer_diagnostics::poisoned(
                    "focus_home_pause_lease",
                    "resume_focus_home_pause",
                )
            })?;
            if let (Some(expected), Some(current)) = (expected_nonce, lease.as_ref()) {
                if current.nonce != expected {
                    return Ok(None);
                }
            }
            lease.take()
        };
        let Some(lease) = lease else {
            return Ok(None);
        };

        trace.stage("resume-transaction");
        self.transition_if(
            app_handle,
            move |before| focus_home_pause_lease_matches(lease, before),
            TimerController::resume,
        )
    }

    pub fn start_post_completion_break(
        &self,
        app_handle: &tauri::AppHandle,
        task_id: TaskId,
    ) -> CommandResult<TimerSessionPayload> {
        self.transition(app_handle, |controller, now_ms, wall_time| {
            controller.start_post_completion_break(task_id, now_ms, wall_time)
        })
    }

    fn transition_work<F>(
        &self,
        app_handle: &tauri::AppHandle,
        expected: ExpectedWorkSession,
        transition: F,
    ) -> CommandResult<TimerSessionPayload>
    where
        F: FnOnce(
            &mut TimerController,
            u64,
            &str,
        ) -> Result<TimerSessionPayload, TimerControllerError>,
    {
        // transition_if advances due boundaries and checks identity while
        // holding the same mutex used to commit the controller mutation.
        self.transition_if(app_handle, |payload| expected.matches(payload), transition)?
            .ok_or_else(|| {
                CommandError::new(
                    "STALE_WORK_SESSION",
                    "The active session changed. Check the current task before trying again.",
                )
            })
    }

    pub fn set_estimate_while_paused(
        &self,
        app_handle: &tauri::AppHandle,
        expected: ExpectedWorkSession,
        expected_list_id: ListId,
        expected_est_seconds: Option<u32>,
        est_seconds: Option<u32>,
    ) -> CommandResult<TimerSessionPayload> {
        // The editor's captured ID is checked under the same controller gate
        // as the runtime write; that write rechecks the SQLite open binding.
        self.transition_work(app_handle, expected, |controller, now_ms, wall_time| {
            controller.set_estimate_while_paused(
                expected.task_id,
                expected_list_id,
                expected_est_seconds,
                est_seconds,
                now_ms,
                wall_time,
            )
        })
    }

    pub fn set_time_taken_while_paused(
        &self,
        app_handle: &tauri::AppHandle,
        expected: ExpectedWorkSession,
        expected_total_seconds: u64,
        total_seconds: u32,
    ) -> CommandResult<TimerSessionPayload> {
        crate::report_commands::with_adjustment_undo(app_handle, || {
            let mut receipt = None;
            let payload =
                self.transition_work(app_handle, expected, |controller, now_ms, wall_time| {
                    let (payload, committed) = controller.set_time_taken_while_paused_with_undo(
                        expected.task_id,
                        expected_total_seconds,
                        SetTaskTimeTakenInput { total_seconds },
                        now_ms,
                        wall_time,
                    )?;
                    receipt = committed;
                    Ok(payload)
                })?;
            Ok((payload, receipt))
        })
    }

    fn transition<F>(
        &self,
        app_handle: &tauri::AppHandle,
        transition: F,
    ) -> CommandResult<TimerSessionPayload>
    where
        F: FnOnce(
            &mut TimerController,
            u64,
            &str,
        ) -> Result<TimerSessionPayload, TimerControllerError>,
    {
        self.transition_if(app_handle, |_| true, transition)?
            .ok_or_else(|| {
                CommandError::new(
                    "TIMER_OPERATION_FAILED",
                    "unconditional timer transition was unexpectedly skipped",
                )
            })
    }

    fn transition_if<F, P>(
        &self,
        app_handle: &tauri::AppHandle,
        predicate: P,
        transition: F,
    ) -> CommandResult<Option<TimerSessionPayload>>
    where
        F: FnOnce(
            &mut TimerController,
            u64,
            &str,
        ) -> Result<TimerSessionPayload, TimerControllerError>,
        P: FnOnce(&TimerSessionPayload) -> bool,
    {
        self.transition_with_delivery(
            predicate,
            transition,
            |payload| report_timer_change(app_handle, payload),
            |alerts, pending| {
                submit_claimed_timed_alerts(app_handle, alerts);
                submit_claimed_notifications(app_handle, pending);
            },
        )
    }

    fn transition_with_delivery<F, P>(
        &self,
        predicate: P,
        transition: F,
        report: impl Fn(&TimerSessionPayload),
        deliver: impl FnOnce(Vec<TimedAlertEffect>, Vec<PomodoroBoundaryEffect>),
    ) -> CommandResult<Option<TimerSessionPayload>>
    where
        F: FnOnce(
            &mut TimerController,
            u64,
            &str,
        ) -> Result<TimerSessionPayload, TimerControllerError>,
        P: FnOnce(&TimerSessionPayload) -> bool,
    {
        let trace = crate::timer_diagnostics::Scope::enter("transition_if");
        // Declare before the mutex guard to ensure safe error-path drop order.
        let mut reports = DeferredTimerReports::new(&report);
        trace.stage("lock-state");
        let (mut state, raw_ms, wall_time) = self.lock_and_sample("transition_if")?;
        let now_ms = state.clock.now(raw_ms).map_err(clock_error)?;
        let TimerServiceState {
            controller,
            effects_connection,
            observed_ms,
            recovered_awaiting_resume,
            ..
        } = &mut *state;

        // Catch up every automatic boundary first. Decisions are persisted before each due boundary,
        // while events are reported only after the timer/session transition commits.
        trace.stage("advance-and-persist-boundary");
        advance_controller_to(
            controller,
            effects_connection,
            observed_ms,
            now_ms,
            &wall_time,
            |payload| reports.record(payload),
        )?;

        trace.stage("claim-prior-effects");
        let before_transition = controller.snapshot();
        observe_timed_alerts_best_effort(effects_connection, &before_transition, false, &wall_time);
        let mut timed_alerts = claim_timed_alerts_best_effort(effects_connection, &wall_time);

        // A claim is durable. Rejection, a stale action and success must all
        // drain prior deliveries once, after releasing the controller lock.
        let result = if predicate(&before_transition) {
            trace.stage("apply-authoritative-transition");
            transition(controller, now_ms, &wall_time)
                .map_err(|error| {
                    if matches!(
                        &error,
                        TimerControllerError::Runtime(TimerRuntimeError::Store(
                            TimerRuntimeStoreError::QueueAdmission(FocusEntryError::QueueChanged)
                        ))
                    ) {
                        CommandError::new(
                            "FOCUS_QUEUE_CHANGED",
                            "The Focus queue changed. Confirm an eligible task again.",
                        )
                    } else {
                        CommandError::timer_operation(error)
                    }
                })
                .map(|payload| {
                    trace.stage("reconcile-after-commit");
                    *observed_ms = now_ms;
                    *recovered_awaiting_resume &= is_paused_pomodoro_projection(&payload);
                    reconcile_timed_alert_transition_best_effort(
                        effects_connection,
                        &payload,
                        &wall_time,
                    );
                    timed_alerts.extend(claim_timed_alerts_best_effort(
                        effects_connection,
                        &wall_time,
                    ));
                    trace.stage("decorate-after-commit");
                    Some(committed_projection(
                        effects_connection,
                        payload,
                        *recovered_awaiting_resume,
                    ))
                })
        } else {
            Ok(None)
        };
        let pending = claim_notifications_best_effort(effects_connection, &wall_time);
        trace.stage("publish-after-lock-release");
        drop(state);
        reports.publish();
        crate::timer_diagnostics::milestone(
            "timer-transition-return",
            "transition_if",
            "after-lock-release",
        );

        if let Ok(Some(payload)) = &result {
            if payload.change.is_some() {
                report(payload);
            }
        }
        deliver(timed_alerts, pending);
        result
    }

    // A worker can be preempted before taking the mutex. Sampling first would
    // let it present an older timestamp after a newer transition committed.
    fn lock_and_sample(
        &self,
        operation: &'static str,
    ) -> CommandResult<(std::sync::MutexGuard<'_, TimerServiceState>, u64, String)> {
        let state = self
            .state
            .lock()
            .map_err(|_| crate::timer_diagnostics::poisoned("state", operation))?;
        let raw_ms = u64::try_from(self.monotonic_origin.elapsed().as_millis())
            .map_err(|_| CommandError::timer_clock_overflow())?;
        Ok((state, raw_ms, current_wall_time()))
    }
}

fn current_wall_time() -> String {
    Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true)
}

fn clock_error(error: TimerLogicalClockError) -> CommandError {
    match error {
        TimerLogicalClockError::Overflow => CommandError::timer_clock_overflow(),
        TimerLogicalClockError::RawClockMovedBackwards {
            previous_ms,
            now_ms,
        } => CommandError::new(
            "TIMER_CLOCK_MOVED_BACKWARDS",
            format!(
                "authoritative raw timer clock moved backwards: previous={previous_ms}ms now={now_ms}ms"
            ),
        ),
        TimerLogicalClockError::PowerTickMovedBackwards {
            suspend_ms,
            resume_ms,
        } => CommandError::new(
            "WINDOWS_POWER_TICK_MOVED_BACKWARDS",
            format!(
                "Windows sleep clock moved backwards: suspend={suspend_ms}ms resume={resume_ms}ms"
            ),
        ),
    }
}

fn sleep_policy_error(error: impl Display) -> CommandError {
    CommandError::new(
        "SLEEP_ACCOUNTING_FAILED",
        format!("authoritative sleep accounting policy failed: {error}"),
    )
}

fn active_sleep_policy(
    controller: &TimerController,
    effects_connection: &Connection,
) -> CommandResult<SleepAccountingPolicy> {
    let Some(session_id) = controller.snapshot().runtime.open_session_id else {
        return Ok(SleepAccountingPolicy::Exclude);
    };
    session_sleep_accounting_policy(effects_connection, session_id).map_err(sleep_policy_error)
}

fn effect_error(error: impl Display) -> CommandError {
    CommandError::new(
        "POMODORO_EFFECT_FAILED",
        format!("authoritative Pomodoro boundary effect failed: {error}"),
    )
}

fn automatic_boundary_ms(snapshot: &TimerSnapshot, observed_ms: u64) -> CommandResult<Option<u64>> {
    let remaining_ms = match snapshot.state {
        // EST continues in the same session. Advance directly to the sample
        // so the single boundary event and checkpoint include any excess.
        TimerStateKind::Running
            if matches!(snapshot.mode, Some(TimerMode::EstCountdown { .. })) =>
        {
            None
        }
        TimerStateKind::Running => snapshot.countdown_remaining_ms,
        TimerStateKind::Break => snapshot.break_remaining_ms,
        TimerStateKind::Idle
        | TimerStateKind::Paused
        | TimerStateKind::TimeUp
        | TimerStateKind::OvertimeRunning
        | TimerStateKind::OvertimePaused => None,
    };

    remaining_ms
        .map(|remaining| {
            observed_ms
                .checked_add(remaining)
                .ok_or_else(CommandError::timer_clock_overflow)
        })
        .transpose()
}

fn automatic_pomodoro_effect(snapshot: &TimerSnapshot) -> Option<PomodoroBoundaryEffectKind> {
    match snapshot.state {
        TimerStateKind::Running if matches!(snapshot.mode, Some(TimerMode::Pomodoro { .. })) => {
            Some(PomodoroBoundaryEffectKind::BreakStarted)
        }
        TimerStateKind::Break if snapshot.break_kind == Some(BreakKind::Pomodoro) => {
            Some(PomodoroBoundaryEffectKind::BreakFinished)
        }
        _ => None,
    }
}

fn wall_time_at_monotonic(
    observed_wall_time: &str,
    observed_now_ms: u64,
    target_ms: u64,
) -> CommandResult<String> {
    let delta_ms = observed_now_ms
        .checked_sub(target_ms)
        .ok_or_else(CommandError::timer_clock_overflow)?;
    let delta_ms = i64::try_from(delta_ms).map_err(|_| CommandError::timer_clock_overflow())?;
    let observed = DateTime::parse_from_rfc3339(observed_wall_time).map_err(|error| {
        CommandError::new(
            "TIMER_WALL_TIME_INVALID",
            format!("authoritative wall clock is not RFC 3339: {error}"),
        )
    })?;
    let boundary = observed
        .checked_sub_signed(ChronoDuration::milliseconds(delta_ms))
        .ok_or_else(CommandError::timer_clock_overflow)?;
    Ok(boundary
        .with_timezone(&Utc)
        .to_rfc3339_opts(SecondsFormat::Millis, true))
}

fn is_paused_pomodoro_projection(payload: &TimerSessionPayload) -> bool {
    payload.runtime.timer.state == TimerStateKind::Paused
        && matches!(payload.runtime.timer.mode, Some(TimerMode::Pomodoro { .. }))
}

fn renew_focus_home_pause_lease(
    existing: Option<FocusHomePauseLease>,
    payload: &TimerSessionPayload,
    nonce: u64,
) -> Option<FocusHomePauseLease> {
    existing
        .filter(|lease| focus_home_pause_lease_matches(*lease, payload))
        .map(|lease| FocusHomePauseLease { nonce, ..lease })
}

fn focus_home_pause_lease_matches(
    lease: FocusHomePauseLease,
    payload: &TimerSessionPayload,
) -> bool {
    payload.revision == lease.revision
        && payload.runtime.timer.task_id == Some(lease.task_id)
        && payload.runtime.open_session_id == Some(lease.session_id)
        && matches!(
            payload.runtime.timer.state,
            TimerStateKind::Paused | TimerStateKind::OvertimePaused
        )
}

fn record_time_taken_history_projection(
    controller: &mut TimerController,
    effects_connection: &Connection,
    recovered_awaiting_resume: bool,
    mut report: impl FnMut(&TimerSessionPayload),
) -> CommandResult<()> {
    if let Some(payload) = controller.pending_time_taken_history_projection() {
        let payload =
            decorate_timer_payload(effects_connection, payload, recovered_awaiting_resume)?;
        report(&payload);
        controller.acknowledge_time_taken_history_projection();
    }
    Ok(())
}

fn resume_hint(
    effects_connection: &Connection,
    payload: &TimerSessionPayload,
    recovered_awaiting_resume: bool,
) -> CommandResult<bool> {
    if !is_paused_pomodoro_projection(payload) {
        return Ok(false);
    }
    if recovered_awaiting_resume {
        return Ok(true);
    }
    match payload.runtime.open_session_id {
        Some(id) => {
            awaiting_resume_for_open_work_session(effects_connection, id).map_err(effect_error)
        }
        None => Ok(false),
    }
}

fn decorate_timer_payload(
    effects_connection: &Connection,
    mut payload: TimerSessionPayload,
    recovered_awaiting_resume: bool,
) -> CommandResult<TimerSessionPayload> {
    payload.awaiting_resume = resume_hint(effects_connection, &payload, recovered_awaiting_resume)?;
    Ok(payload)
}

// An optional hint read must not turn a committed timer transition into
// a retryable command error. Explicit snapshots still report read failures.
fn committed_projection(
    effects_connection: &Connection,
    mut payload: TimerSessionPayload,
    recovered_awaiting_resume: bool,
) -> TimerSessionPayload {
    payload.awaiting_resume = resume_hint(effects_connection, &payload, recovered_awaiting_resume)
        .unwrap_or_else(|error| {
            eprintln!(
                "Timer revision {} committed. Resume hint unavailable ({})",
                payload.revision, error.code
            );
            matches!(
                &payload.change,
                Some(TimerSessionChange::AutomaticBoundary {
                    previous_state: TimerStateKind::Break,
                    current_state: TimerStateKind::Paused,
                    ..
                })
            )
        });
    payload
}

fn checkpoint_runtime_before_exit<F>(
    controller: &mut TimerController,
    effects_connection: &mut Connection,
    observed_ms: &mut u64,
    now_ms: u64,
    wall_time: &str,
    report_change: F,
) -> CommandResult<()>
where
    F: FnMut(&TimerSessionPayload),
{
    advance_controller_to(
        controller,
        effects_connection,
        observed_ms,
        now_ms,
        wall_time,
        report_change,
    )?;
    controller
        .checkpoint(now_ms, wall_time)
        .map_err(CommandError::timer_operation)?;
    *observed_ms = now_ms;
    Ok(())
}

fn advance_controller_to<F>(
    controller: &mut TimerController,
    effects_connection: &mut Connection,
    observed_ms: &mut u64,
    now_ms: u64,
    wall_time: &str,
    mut report: F,
) -> CommandResult<()>
where
    F: FnMut(&TimerSessionPayload),
{
    if now_ms < *observed_ms {
        return Err(CommandError::new(
            "TIMER_CLOCK_MOVED_BACKWARDS",
            format!(
                "authoritative timer clock moved backwards: previous={}ms now={}ms",
                *observed_ms, now_ms
            ),
        ));
    }

    loop {
        let projection = controller.snapshot();
        let Some(boundary_ms) = automatic_boundary_ms(&projection.runtime.timer, *observed_ms)?
        else {
            break;
        };
        if boundary_ms > now_ms {
            break;
        }

        let boundary_wall_time = wall_time_at_monotonic(wall_time, now_ms, boundary_ms)?;
        if let Some(kind) = automatic_pomodoro_effect(&projection.runtime.timer) {
            let session_id = projection.runtime.open_session_id.ok_or_else(|| {
                CommandError::new(
                    "POMODORO_EFFECT_BINDING_MISSING",
                    "automatic Pomodoro boundary has no persisted source session",
                )
            })?;
            ensure_boundary_decision(effects_connection, session_id, kind, &boundary_wall_time)
                .map_err(effect_error)?;
        }

        let changed = controller
            .advance(boundary_ms, &boundary_wall_time)
            .map_err(CommandError::timer_operation)?;
        *observed_ms = boundary_ms;
        if let Some(payload) = changed {
            let payload = committed_projection(effects_connection, payload, false);
            report(&payload);
        }
    }

    if *observed_ms < now_ms {
        if let Some(payload) = controller
            .advance(now_ms, wall_time)
            .map_err(CommandError::timer_operation)?
        {
            let payload = committed_projection(effects_connection, payload, false);
            report(&payload);
        }
        *observed_ms = now_ms;
    }

    Ok(())
}

fn work_elapsed_seconds(payload: &TimerSessionPayload) -> u64 {
    payload.runtime.timer.work_elapsed_ms / 1_000
}

fn observe_timed_alerts_best_effort(
    effects_connection: &mut Connection,
    payload: &TimerSessionPayload,
    reset_run: bool,
    wall_time: &str,
) {
    let Some(task_id) = payload.runtime.timer.task_id else {
        return;
    };
    let Some(seed_run_id) = payload.runtime.open_session_id else {
        return;
    };

    let preferences = match get_preferences(effects_connection) {
        Ok(Some(record)) => record.payload,
        Ok(None) => Default::default(),
        Err(error) => {
            eprintln!("Timed-alert Preferences read failed; no effect was recorded: {error}");
            return;
        }
    };
    if let Err(error) = observe_timed_alert_run(
        effects_connection,
        TimedAlertObservation {
            task_id,
            seed_run_id,
            work_elapsed_seconds: work_elapsed_seconds(payload),
            enabled: preferences.alerts.timed_alerts_enabled,
            interval_seconds: u64::from(preferences.alerts.task_alert_interval_seconds),
            reset_run,
        },
        wall_time,
    ) {
        eprintln!("Timed-alert observation failed; no undurable effect was emitted: {error}");
    }
}

fn reconcile_timed_alert_transition_best_effort(
    effects_connection: &mut Connection,
    payload: &TimerSessionPayload,
    wall_time: &str,
) {
    match payload.change.as_ref() {
        Some(TimerSessionChange::Started { .. }) => {
            observe_timed_alerts_best_effort(effects_connection, payload, true, wall_time);
        }
        Some(TimerSessionChange::TaskSwitched {
            previous_task_id, ..
        }) => {
            if let Err(error) = retire_timed_alert_run(effects_connection, *previous_task_id) {
                eprintln!("Timed-alert previous-run retirement failed: {error}");
            }
            observe_timed_alerts_best_effort(effects_connection, payload, true, wall_time);
        }
        Some(TimerSessionChange::TaskCompleted { task_id, .. })
        | Some(TimerSessionChange::TaskSkipped { task_id, .. }) => {
            if let Err(error) = retire_timed_alert_run(effects_connection, *task_id) {
                eprintln!("Timed-alert completed-run retirement failed: {error}");
            }
        }
        _ => observe_timed_alerts_best_effort(effects_connection, payload, false, wall_time),
    }
}

fn claim_timed_alerts_best_effort(
    effects_connection: &mut Connection,
    wall_time: &str,
) -> Vec<TimedAlertEffect> {
    match claim_pending_timed_alerts(effects_connection, wall_time) {
        Ok(pending) => pending,
        Err(error) => {
            eprintln!(
                "Timed-alert claim failed; effects remain pending for a later observation: {error}"
            );
            Vec::new()
        }
    }
}

fn submit_claimed_timed_alerts(app_handle: &tauri::AppHandle, effects: Vec<TimedAlertEffect>) {
    for effect in effects {
        let payload = TimedAlertEffectPayload {
            run_id: effect.run_id,
            task_id: effect.task_id,
            boundary_seconds: effect.boundary_seconds,
            decided_at: effect.decided_at,
        };
        if let Err(error) = app_handle.emit(TIMED_ALERT_EFFECT_EVENT_NAME, payload) {
            eprintln!(
                "Timed-alert boundary {}s for task {} was durably claimed but broadcast failed: {error}",
                effect.boundary_seconds, effect.task_id
            );
        }
    }
}

fn claim_notifications_best_effort(
    effects_connection: &mut Connection,
    wall_time: &str,
) -> Vec<PomodoroBoundaryEffect> {
    let notifications_enabled = match get_preferences(effects_connection) {
        Ok(Some(record)) => record.payload.alerts.notification_alerts_enabled,
        Ok(None) => false,
        Err(error) => {
            eprintln!(
                "Pomodoro notification Preferences read failed; effects remain pending for a later observation: {error}"
            );
            return Vec::new();
        }
    };

    match claim_pending_notifications(effects_connection, wall_time) {
        Ok(pending) if notifications_enabled => pending,
        Ok(_suppressed) => Vec::new(),
        Err(error) => {
            eprintln!("Pomodoro notification claim failed; will retry: {error}");
            Vec::new()
        }
    }
}

fn submit_claimed_notifications(
    app_handle: &tauri::AppHandle,
    effects: Vec<PomodoroBoundaryEffect>,
) {
    for effect in effects {
        let result = match effect.kind {
            PomodoroBoundaryEffectKind::BreakStarted => {
                notifications::send_pomodoro_break_started(app_handle)
            }
            PomodoroBoundaryEffectKind::BreakFinished => {
                notifications::send_pomodoro_break_finished(app_handle)
            }
        };
        if let Err(error) = result {
            eprintln!(
                "Pomodoro {:?} decision for session {} was claimed, but Windows notification submission failed: {error}",
                effect.kind, effect.session_id
            );
        }
    }
}

fn parse_task_id(value: &str) -> CommandResult<TaskId> {
    TaskId::parse_str(value).map_err(|error| CommandError::invalid_argument("taskId", error))
}

fn parse_list_id(value: &str) -> CommandResult<ListId> {
    ListId::parse_str(value).map_err(|error| CommandError::invalid_argument("listId", error))
}

fn parse_expected_total_seconds(value: &str) -> CommandResult<u64> {
    value.parse::<u64>().map_err(|_| {
        CommandError::invalid_argument(
            "expectedTotalSeconds",
            "must be a non-negative whole-second decimal string",
        )
    })
}

fn report_timer_change(app_handle: &tauri::AppHandle, payload: &TimerSessionPayload) {
    #[cfg(feature = "physical-observability")]
    crate::physical_trace::state_changed("timer-state-published", payload);
    if let Err(error) = app_handle.emit(TIMER_SESSION_EVENT_NAME, payload.clone()) {
        eprintln!(
            "Warning: timer/session revision {} committed, but broadcast failed: {error}",
            payload.revision
        );
    }
}

#[tauri::command(rename_all = "camelCase")]
pub fn timer_session_snapshot(
    timer_service: State<'_, TimerService>,
) -> CommandResult<TimerSessionPayload> {
    timer_service.snapshot()
}

#[tauri::command]
pub fn get_short_session_notices(
    timer_service: State<'_, TimerService>,
) -> CommandResult<Vec<crate::persistence::short_session_undo::ShortSessionNotice>> {
    timer_service.short_session_notices()
}

#[tauri::command(rename_all = "camelCase")]
pub async fn undo_short_session(
    app_handle: tauri::AppHandle,
    session_id: String,
) -> CommandResult<()> {
    let id = SessionId::parse_str(&session_id)
        .map_err(|_| CommandError::invalid_argument("sessionId", "must be a session UUID"))?;
    // SQLite writer acquisition must not block the UI command thread.
    tauri::async_runtime::spawn_blocking(move || {
        app_handle
            .state::<TimerService>()
            .undo_short_session(&app_handle, id)
    })
    .await
    .map_err(|error| CommandError::new("SHORT_SESSION_UNDO_FAILED", error.to_string()))?
}

#[tauri::command(rename_all = "camelCase")]
pub fn timer_start_task(
    timer_service: State<'_, TimerService>,
    app_handle: tauri::AppHandle,
    task_id: String,
    mode: TimerMode,
    queue_admission: Option<FocusQueueAdmission>,
) -> CommandResult<TimerSessionPayload> {
    let task_id = parse_task_id(&task_id)?;
    timer_service.start_task_with_admission(&app_handle, task_id, mode, queue_admission.as_ref())
}

#[tauri::command(rename_all = "camelCase")]
pub fn timer_pause(
    expected: ExpectedWorkSession,
    timer_service: State<'_, TimerService>,
    app_handle: tauri::AppHandle,
) -> CommandResult<TimerSessionPayload> {
    timer_service.transition_work(&app_handle, expected, TimerController::pause)
}

#[tauri::command(rename_all = "camelCase")]
pub fn timer_pause_for_focus_home(
    timer_service: State<'_, TimerService>,
    app_handle: tauri::AppHandle,
) -> CommandResult<Option<TimerSessionPayload>> {
    timer_service.pause_for_focus_home(&app_handle)
}

#[tauri::command(rename_all = "camelCase")]
pub fn timer_resume_focus_home_pause(
    timer_service: State<'_, TimerService>,
    app_handle: tauri::AppHandle,
    resume_nonce: Option<String>,
) -> CommandResult<Option<TimerSessionPayload>> {
    let resume_nonce = resume_nonce
        .map(|value| {
            value.parse::<u64>().map_err(|_| {
                CommandError::invalid_argument("resumeNonce", "must be an unsigned integer")
            })
        })
        .transpose()?;
    timer_service.resume_focus_home_pause(&app_handle, resume_nonce)
}

#[tauri::command(rename_all = "camelCase")]
pub fn timer_resume(
    expected: ExpectedWorkSession,
    timer_service: State<'_, TimerService>,
    app_handle: tauri::AppHandle,
) -> CommandResult<TimerSessionPayload> {
    timer_service.transition_work(&app_handle, expected, TimerController::resume)
}

#[tauri::command(rename_all = "camelCase")]
pub fn timer_extend(
    expected: ExpectedWorkSession,
    timer_service: State<'_, TimerService>,
    app_handle: tauri::AppHandle,
) -> CommandResult<TimerSessionPayload> {
    timer_service.transition_work(&app_handle, expected, TimerController::extend)
}

#[tauri::command(rename_all = "camelCase")]
pub fn timer_start_post_completion_break(
    timer_service: State<'_, TimerService>,
    app_handle: tauri::AppHandle,
    task_id: String,
) -> CommandResult<TimerSessionPayload> {
    timer_service.start_post_completion_break(&app_handle, parse_task_id(&task_id)?)
}

#[tauri::command(rename_all = "camelCase")]
pub fn timer_start_manual_break(
    expected: ExpectedWorkSession,
    timer_service: State<'_, TimerService>,
    app_handle: tauri::AppHandle,
    duration_ms: u64,
) -> CommandResult<TimerSessionPayload> {
    timer_service.transition_work(&app_handle, expected, |controller, now_ms, wall_time| {
        controller.start_manual_break(duration_ms, now_ms, wall_time)
    })
}

fn matches_task_break(payload: &TimerSessionPayload, session_id: SessionId) -> bool {
    payload.runtime.open_session_id == Some(session_id)
        && payload.runtime.timer.state == TimerStateKind::Break
        && matches!(
            payload.runtime.timer.break_kind,
            Some(BreakKind::Manual | BreakKind::Pomodoro)
        )
}

// A natural boundary may have already restored Work. Preserve its actual
// outcome without skipping a second break that started while IPC was queued.
fn current_after_break(service: &TimerService) -> CommandResult<TimerSessionPayload> {
    let current = service.snapshot()?;
    if current.runtime.timer.state == TimerStateKind::Break {
        return Err(CommandError::new(
            "STALE_BREAK_SESSION",
            "A different break is active. Check the timer before trying again.",
        ));
    }
    Ok(current)
}

#[tauri::command(rename_all = "camelCase")]
pub fn timer_finish_break(
    session_id: SessionId,
    timer_service: State<'_, TimerService>,
    app_handle: tauri::AppHandle,
) -> CommandResult<TimerSessionPayload> {
    match timer_service.transition_if(
        &app_handle,
        |payload| matches_task_break(payload, session_id),
        TimerController::finish_break,
    )? {
        Some(ended) => Ok(ended),
        None => current_after_break(&timer_service),
    }
}

#[tauri::command(rename_all = "camelCase")]
pub fn timer_skip_post_completion_break(
    timer_service: State<'_, TimerService>,
    app_handle: tauri::AppHandle,
    session_id: String,
) -> CommandResult<TimerSessionPayload> {
    let expected = SessionId::parse_str(&session_id)
        .map_err(|_| CommandError::new("INVALID_SESSION_ID", "Invalid break session"))?;
    match timer_service.transition_if(
        &app_handle,
        |payload| {
            payload.runtime.open_session_id == Some(expected)
                && payload.runtime.timer.break_kind == Some(BreakKind::PostCompletion)
        },
        TimerController::skip_break,
    )? {
        Some(ended) => Ok(ended),
        None => timer_service.snapshot(),
    }
}

#[tauri::command(rename_all = "camelCase")]
pub fn timer_skip_break(
    session_id: SessionId,
    timer_service: State<'_, TimerService>,
    app_handle: tauri::AppHandle,
) -> CommandResult<TimerSessionPayload> {
    match timer_service.transition_if(
        &app_handle,
        |payload| matches_task_break(payload, session_id),
        TimerController::skip_break,
    )? {
        Some(ended) => Ok(ended),
        None => current_after_break(&timer_service),
    }
}

#[tauri::command(rename_all = "camelCase")]
pub fn timer_complete_task(
    expected: ExpectedWorkSession,
    timer_service: State<'_, TimerService>,
    app_handle: tauri::AppHandle,
) -> CommandResult<TimerSessionPayload> {
    timer_service.transition_work(&app_handle, expected, TimerController::complete_task)
}

#[tauri::command(rename_all = "camelCase")]
pub fn timer_skip_task(
    expected: ExpectedWorkSession,
    timer_service: State<'_, TimerService>,
    app_handle: tauri::AppHandle,
) -> CommandResult<TimerSessionPayload> {
    timer_service.transition_work(&app_handle, expected, TimerController::skip_task)
}

#[tauri::command(rename_all = "camelCase")]
pub fn timer_switch_task(
    expected: ExpectedWorkSession,
    timer_service: State<'_, TimerService>,
    app_handle: tauri::AppHandle,
    task_id: String,
    mode: TimerMode,
    queue_admission: Option<FocusQueueAdmission>,
) -> CommandResult<TimerSessionPayload> {
    let task_id = parse_task_id(&task_id)?;
    timer_service.transition_work(&app_handle, expected, |controller, now_ms, wall_time| {
        controller.switch_task_with_admission(
            task_id,
            mode,
            now_ms,
            wall_time,
            queue_admission.as_ref(),
        )
    })
}

// Tauri IPC preserves exact task, session, list, expected estimate and draft revision.
#[allow(clippy::too_many_arguments)]
#[tauri::command(rename_all = "camelCase")]
pub fn timer_set_estimate(
    timer_service: State<'_, TimerService>,
    drafts: State<'_, crate::title_draft_registry::MetricDraftRegistry>,
    app_handle: tauri::AppHandle,
    task_id: String,
    session_id: String,
    list_id: String,
    expected_est_seconds: Option<u32>,
    est_seconds: Option<u32>,
    draft_revision: Option<String>,
) -> CommandResult<TimerSessionPayload> {
    let task_id = parse_task_id(&task_id)?;
    let session_id = SessionId::parse_str(&session_id)
        .map_err(|_| CommandError::invalid_argument("sessionId", "must be a session UUID"))?;
    let expected = ExpectedWorkSession {
        task_id,
        session_id,
    };
    let list_id = parse_list_id(&list_id)?;
    if est_seconds == Some(0) {
        return Err(CommandError::invalid_argument(
            "estSeconds",
            "must be greater than zero when provided",
        ));
    }
    crate::board_task_metrics::commit_metric_draft(
        &drafts,
        task_id,
        crate::title_draft_registry::MetricField::Estimate,
        draft_revision.as_deref(),
        expected_est_seconds.map(u64::from),
        est_seconds,
        || {
            timer_service.set_estimate_while_paused(
                &app_handle,
                expected,
                list_id,
                expected_est_seconds,
                est_seconds,
            )
        },
    )
}

// Tauri IPC preserves exact work-session identity, expected total and draft revision.
#[allow(clippy::too_many_arguments)]
#[tauri::command(rename_all = "camelCase")]
pub fn timer_set_time_taken(
    timer_service: State<'_, TimerService>,
    drafts: State<'_, crate::title_draft_registry::MetricDraftRegistry>,
    app_handle: tauri::AppHandle,
    task_id: String,
    session_id: String,
    expected_total_seconds: String,
    total_seconds: u32,
    draft_revision: Option<String>,
) -> CommandResult<TimerSessionPayload> {
    let task_id = parse_task_id(&task_id)?;
    let session_id = SessionId::parse_str(&session_id)
        .map_err(|_| CommandError::invalid_argument("sessionId", "must be a session UUID"))?;
    let expected = ExpectedWorkSession {
        task_id,
        session_id,
    };
    let expected_total_seconds = parse_expected_total_seconds(&expected_total_seconds)?;
    crate::board_task_metrics::commit_metric_draft(
        &drafts,
        task_id,
        crate::title_draft_registry::MetricField::TimeTaken,
        draft_revision.as_deref(),
        Some(expected_total_seconds),
        Some(total_seconds),
        || {
            timer_service.set_time_taken_while_paused(
                &app_handle,
                expected,
                expected_total_seconds,
                total_seconds,
            )
        },
    )
}

pub fn install_background_advance(app_handle: tauri::AppHandle) {
    if let Err(error) = std::thread::Builder::new()
        .name("narro-timer-runtime".to_owned())
        .spawn(move || loop {
            std::thread::sleep(BACKGROUND_ADVANCE_INTERVAL);
            let timer_service = app_handle.state::<TimerService>();
            if let Err(error) = timer_service.advance_and_report(&app_handle) {
                eprintln!("Timer background advance failed: {error}");
            }
        })
    {
        eprintln!("Fatal: failed to start authoritative timer runtime thread: {error}");
        std::process::exit(1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::lists::NewListInput;
    use crate::domain::model::PlanningLane;
    use crate::domain::sessions::SessionKind;
    use crate::domain::tasks::NewTaskInput;
    use crate::domain::timer_events::TimerSessionChange;
    use crate::persistence::lists::create_list;
    use crate::persistence::pomodoro_effects::claim_pending_notifications;
    use crate::persistence::preferences::{initialize_preferences, mutate_preferences};
    use crate::persistence::run_migrations;
    use crate::persistence::sessions::{get_open_session, sessions_for_task};
    use crate::persistence::tasks::create_task;
    use rusqlite::Connection;
    use std::fs;
    use std::path::PathBuf;
    use uuid::Uuid;

    const T0: &str = "2026-09-05T12:00:00Z";
    const T6: &str = "2026-09-05T12:00:06Z";

    #[test]
    fn prior_alert_is_delivered_after_unlock_on_stale_failed_and_committed_actions() {
        for (stale, invalid) in [(true, false), (false, true), (false, false)] {
            let (controller, mut effects, task_id, path) = fixture();
            drop(controller);
            let connection = Connection::open(&path).unwrap();
            configure_connection(&connection).unwrap();
            let mut service = TimerService::recover_at(connection, T0).unwrap();
            let (old_id, live_id) = {
                let mut state = service.state.lock().unwrap();
                let first = state
                    .controller
                    .start_task(task_id, TimerMode::CountUp, 0, T0)
                    .unwrap();
                state.controller.skip_task(1000, T6).unwrap();
                let second = state
                    .controller
                    .start_task(task_id, TimerMode::CountUp, 2000, T6)
                    .unwrap();
                state.observed_ms = 2000;
                (
                    first.runtime.open_session_id.unwrap(),
                    second.runtime.open_session_id.unwrap(),
                )
            };
            assert_ne!(old_id, live_id);
            // Create a due, still unclaimed alert without sleeping or starting Windows.
            for elapsed in [0, 1] {
                observe_timed_alert_run(
                    &mut effects,
                    TimedAlertObservation {
                        task_id,
                        seed_run_id: live_id,
                        work_elapsed_seconds: elapsed,
                        enabled: true,
                        interval_seconds: 1,
                        reset_run: elapsed == 0,
                    },
                    T6,
                )
                .unwrap();
            }
            service.monotonic_origin = Instant::now() - Duration::from_secs(4);
            let id = if stale { old_id } else { live_id };
            let expected: ExpectedWorkSession = serde_json::from_value(serde_json::json!({
                "taskId": task_id, "sessionId": id
            }))
            .unwrap();
            assert!(serde_json::from_value::<ExpectedWorkSession>(
                serde_json::json!({ "taskId": task_id })
            )
            .is_err());
            let mut delivered = Vec::new();
            let outcome = service.transition_with_delivery(
                |before| expected.matches(before),
                |controller, now, wall| {
                    if invalid {
                        // Finishing a break during Work must fail before persistence.
                        controller.finish_break(now, wall)
                    } else {
                        controller.pause(now, wall)
                    }
                },
                |_| assert!(service.state.try_lock().is_ok()),
                |alerts, _| {
                    assert!(service.state.try_lock().is_ok());
                    assert_eq!(
                        service.snapshot().unwrap().runtime.open_session_id,
                        Some(live_id)
                    );
                    delivered.extend(alerts);
                },
            );
            if stale {
                assert!(outcome.unwrap().is_none());
            } else if invalid {
                assert!(outcome.is_err());
            } else {
                assert_eq!(
                    outcome.unwrap().unwrap().runtime.timer.state,
                    TimerStateKind::Paused
                );
            }
            if stale || invalid {
                assert_eq!(
                    service.snapshot().unwrap().runtime.timer.state,
                    TimerStateKind::Running
                );
            }
            assert_eq!(delivered.len(), 1);
            assert_eq!(delivered[0].run_id, live_id);
            assert_eq!(delivered[0].boundary_seconds, 1);
            assert!(claim_pending_timed_alerts(&mut effects, T6)
                .unwrap()
                .is_empty());
            assert_eq!(get_open_session(&effects).unwrap().unwrap().id, live_id);
            drop(effects);
            drop(service);
            fs::remove_file(path).unwrap();
        }
    }

    #[test]
    fn failed_hint_lookup_preserves_committed_pause_and_reports_explicit_read_errors() {
        let (mut controller, effects, task_id, path) = fixture();
        let mode = TimerMode::Pomodoro {
            work_ms: 10_000,
            break_ms: 5_000,
        };
        controller.start_task(task_id, mode, 0, T0).unwrap();
        let paused = controller.pause(1500, T0).unwrap();
        let missing_tables = Connection::open_in_memory().unwrap();
        assert!(decorate_timer_payload(&missing_tables, paused.clone(), false).is_err());
        let published = committed_projection(&missing_tables, paused.clone(), false);
        assert_eq!(published, paused);
        let mut automatic = paused;
        automatic.change = Some(TimerSessionChange::AutomaticBoundary {
            previous_state: TimerStateKind::Break,
            current_state: TimerStateKind::Paused,
            closed_session_id: None,
            opened_session_id: automatic.runtime.open_session_id,
        });
        assert!(committed_projection(&missing_tables, automatic, false).awaiting_resume);
        drop(effects);
        drop(controller);
        fs::remove_file(path).unwrap();
    }

    #[test]
    fn delayed_work_action_never_targets_a_replacement_session() {
        let (mut controller, effects, task_id, path) = fixture();
        let initial = controller
            .start_task(task_id, TimerMode::CountUp, 0, T0)
            .unwrap();
        let expected = ExpectedWorkSession {
            task_id,
            session_id: initial.runtime.open_session_id.unwrap(),
        };
        assert!(expected.matches(&initial));
        let paused = controller.pause(1500, T0).unwrap();
        assert!(expected.matches(&paused));
        let mut changed = paused.clone();
        changed.runtime.timer.task_id = Some(TaskId::generate());
        assert!(!expected.matches(&changed));
        changed.runtime.timer.task_id = Some(task_id);
        changed.runtime.timer.state = TimerStateKind::Break;
        assert!(!expected.matches(&changed));
        changed.runtime.timer.break_kind = Some(BreakKind::Manual);
        assert!(matches_task_break(&changed, expected.session_id));
        assert!(!matches_task_break(&changed, SessionId::generate()));
        changed.runtime.timer.break_kind = Some(BreakKind::PostCompletion);
        assert!(!matches_task_break(&changed, expected.session_id));
        let idle = controller.skip_task(2000, T6).unwrap();
        assert!(!expected.matches(&idle));
        let restarted = controller
            .start_task(task_id, TimerMode::CountUp, 6000, T6)
            .unwrap();
        assert!(!expected.matches(&restarted));
        let replacement_paused = controller.pause(7000, T6).unwrap();
        assert!(
            !expected.matches(&replacement_paused),
            "an old paused editor cannot write a same-task replacement session"
        );
        assert_eq!(
            get_open_session(&effects).unwrap().unwrap().id,
            restarted.runtime.open_session_id.unwrap()
        );
        drop(effects);
        drop(controller);
        fs::remove_file(path).unwrap();
    }

    #[test]
    fn paused_history_receipt_reaches_event_publication_once_and_preserves_resume_policy() {
        for mode in [
            TimerMode::CountUp,
            TimerMode::Pomodoro {
                work_ms: 10_000,
                break_ms: 5_000,
            },
        ] {
            let (mut controller, mut effects, task_id, path) = fixture();
            controller.start_task(task_id, mode, 0, T0).unwrap();
            controller.pause(1500, T0).unwrap();
            let before = controller.snapshot();
            crate::persistence::sessions::create_manual_work_session(
                &mut effects,
                task_id,
                "2026-09-05T11:58:00Z",
                T0,
                90,
                T0,
            )
            .unwrap();
            controller.time_taken_invalidator().invalidate();
            controller.advance(2000, T6).unwrap();
            let pomodoro = matches!(mode, TimerMode::Pomodoro { .. });
            let mut emitted = Vec::new();
            if pomodoro {
                // Decoration failure must not consume the publication receipt.
                let unavailable = Connection::open_in_memory().unwrap();
                assert!(record_time_taken_history_projection(
                    &mut controller,
                    &unavailable,
                    false,
                    |p| emitted.push(p.clone()),
                )
                .is_err());
                assert!(emitted.is_empty());
                assert!(controller.pending_time_taken_history_projection().is_some());
            }
            record_time_taken_history_projection(&mut controller, &effects, pomodoro, |p| {
                emitted.push(p.clone())
            })
            .unwrap();
            assert_eq!(emitted.len(), 1);
            assert_eq!(emitted[0].revision, before.revision);
            assert_eq!(emitted[0].runtime, before.runtime);
            assert!(emitted[0].change.is_none());
            assert_eq!(emitted[0].awaiting_resume, pomodoro);
            assert_eq!(
                emitted[0]
                    .live_time_taken
                    .as_ref()
                    .unwrap()
                    .seconds
                    .as_deref(),
                Some("91")
            );
            controller.advance(3000, T6).unwrap();
            record_time_taken_history_projection(&mut controller, &effects, pomodoro, |p| {
                emitted.push(p.clone())
            })
            .unwrap();
            assert_eq!(emitted.len(), 1, "no idle publication or database polling");
            drop(effects);
            drop(controller);
            fs::remove_file(path).unwrap();
        }
    }

    #[test]
    fn contending_timer_workers_observe_monotonic_commit_order() {
        let (controller, effects, _, path) = fixture();
        drop(controller);
        drop(effects);
        let service = TimerService::recover_at(Connection::open(&path).unwrap(), T6).unwrap();
        std::thread::scope(|scope| {
            for _ in 0..4 {
                scope.spawn(|| {
                    for _ in 0..100 {
                        let (mut state, raw_ms, _) = service.lock_and_sample("test").unwrap();
                        let now = state.clock.now(raw_ms).unwrap();
                        assert!(now >= state.observed_ms);
                        state.observed_ms = now;
                    }
                });
            }
        });
        drop(service);
        fs::remove_file(path).unwrap();
    }

    #[test]
    fn poisoned_timer_mutex_fails_closed_and_does_not_corrupt_sqlite_or_session_identity() {
        use std::sync::Arc;
        let (mut controller, effects, task_id, path) = fixture();
        controller
            .start_task(task_id, TimerMode::CountUp, 0, T0)
            .unwrap();
        controller
            .checkpoint(5_000, "2026-09-05T12:00:05Z")
            .unwrap();
        let session = controller.snapshot().runtime.open_session_id.unwrap();
        drop(controller);
        drop(effects);

        let service =
            Arc::new(TimerService::recover_at(Connection::open(&path).unwrap(), T6).unwrap());
        let injected = Arc::clone(&service);
        let failed_worker = std::thread::spawn(move || {
            let _held = injected.state.lock().unwrap();
            panic!("synthetic Timer failure: test-owned mutex only");
        });
        assert!(failed_worker.join().is_err());
        let refused = service.snapshot().unwrap_err();
        assert_eq!(refused.code, "TIMER_SERVICE_LOCK_POISONED");
        let connection = Connection::open(&path).unwrap();
        let check: String = connection
            .query_row("PRAGMA quick_check", [], |row| row.get(0))
            .unwrap();
        assert_eq!(check, "ok");
        let open_session = get_open_session(&connection).unwrap().unwrap();
        assert_eq!(open_session.id, session);
        assert_eq!(open_session.duration_seconds, 5);
        drop(connection);
        drop(service);
        let restarted = TimerService::recover_at(Connection::open(&path).unwrap(), T6).unwrap();
        let snapshot = restarted.snapshot().unwrap();
        assert_eq!(snapshot.runtime.open_session_id, Some(session));
        assert_eq!(snapshot.runtime.timer.task_id, Some(task_id));
        assert_eq!(snapshot.runtime.timer.state, TimerStateKind::Paused);
        drop(restarted);
        fs::remove_file(path).unwrap();
    }

    #[test]
    fn deferred_reports_publish_after_unlock_once_and_flush_on_error() {
        let gate = Mutex::new(());
        let (controller, effects, _task_id, path) = fixture();
        let payload = controller.snapshot();
        let mut observed = 0;
        {
            let mut reports = DeferredTimerReports::new(|_| {
                assert!(gate.try_lock().is_ok(), "report callback must run unlocked");
                observed += 1;
            });
            let guard = gate.lock().unwrap();
            reports.record(&payload);
            drop(guard);
            reports.publish();
            reports.publish();
        }
        assert_eq!(observed, 1);
        let failed: Result<(), &'static str> = {
            let mut reports = DeferredTimerReports::new(|_| {
                assert!(
                    gate.try_lock().is_ok(),
                    "error-path publication must run unlocked"
                );
                observed += 1;
            });
            let _guard = gate.lock().unwrap();
            reports.record(&payload);
            Err("later checkpoint failed")
        };
        assert_eq!(failed, Err("later checkpoint failed"));
        assert_eq!(observed, 2, "committed revision must survive later failure");
        drop(controller);
        drop(effects);
        fs::remove_file(path).unwrap();
    }

    #[test]
    fn normal_exit_checkpoint_preserves_final_interval_identity_and_excludes_downtime() {
        let (mut controller, mut effects, task_id, path) = fixture();
        controller
            .start_task(task_id, TimerMode::CountUp, 0, T0)
            .unwrap();
        let session_id = controller.snapshot().runtime.open_session_id.unwrap();
        controller
            .checkpoint(5_000, "2026-09-05T12:00:05Z")
            .unwrap();
        let mut observed_ms = 5_000;
        checkpoint_runtime_before_exit(
            &mut controller,
            &mut effects,
            &mut observed_ms,
            9_480,
            "2026-09-05T12:00:09.480Z",
            |_| {},
        )
        .unwrap();
        assert_eq!(
            get_open_session(&effects)
                .unwrap()
                .unwrap()
                .duration_seconds,
            9
        );
        drop(controller);
        let recovered =
            TimerController::recover(Connection::open(&path).unwrap(), 0, "2026-09-05T13:00:00Z")
                .unwrap();
        let payload = recovered.snapshot();
        assert_eq!(payload.runtime.open_session_id, Some(session_id));
        assert_eq!(payload.runtime.timer.task_id, Some(task_id));
        assert_eq!(payload.runtime.timer.state, TimerStateKind::Paused);
        assert_eq!(payload.runtime.timer.work_elapsed_ms, 9_480);
        drop(recovered);
        drop(effects);
        fs::remove_file(path).unwrap();
    }

    #[test]
    fn normal_exit_checkpoint_applies_due_countdown_boundary_before_persistence() {
        let (mut controller, mut effects, task_id, path) = fixture();
        controller
            .start_task(task_id, TimerMode::EstCountdown { est_ms: 2_000 }, 0, T0)
            .unwrap();
        let mut observed_ms = 0;
        let mut changes = Vec::new();
        checkpoint_runtime_before_exit(
            &mut controller,
            &mut effects,
            &mut observed_ms,
            9_480,
            "2026-09-05T12:00:09.480Z",
            |payload| changes.push(payload.clone()),
        )
        .unwrap();
        assert_eq!(
            controller.snapshot().runtime.timer.state,
            TimerStateKind::OvertimeRunning
        );
        assert_eq!(controller.snapshot().runtime.timer.work_elapsed_ms, 9_480);
        assert_eq!(
            get_open_session(&effects)
                .unwrap()
                .unwrap()
                .duration_seconds,
            9
        );
        assert_eq!(changes.len(), 1);
        assert_eq!(changes[0].runtime.timer.work_elapsed_ms, 9_480);
        assert_eq!(changes[0].runtime.timer.overtime_ms, 7_480);
        drop(controller);
        let recovered =
            TimerController::recover(Connection::open(&path).unwrap(), 0, "2026-09-05T13:00:00Z")
                .unwrap();
        let snapshot = recovered.snapshot();
        assert_eq!(
            snapshot.runtime.open_session_id,
            changes[0].runtime.open_session_id
        );
        assert_eq!(snapshot.runtime.timer.state, TimerStateKind::OvertimePaused);
        assert_eq!(snapshot.runtime.timer.work_elapsed_ms, 9_480);
        drop(recovered);
        drop(effects);
        fs::remove_file(path).unwrap();
    }

    #[test]
    fn failed_normal_exit_checkpoint_does_not_exit_and_can_retry_without_duplicate_session() {
        let (mut controller, mut effects, task_id, path) = fixture();
        controller
            .start_task(task_id, TimerMode::CountUp, 0, T0)
            .unwrap();
        let session_id = controller.snapshot().runtime.open_session_id.unwrap();
        controller
            .checkpoint(5_000, "2026-09-05T12:00:05Z")
            .unwrap();
        effects.execute_batch("CREATE TRIGGER fail_exit_checkpoint BEFORE UPDATE ON timer_runtime_checkpoint BEGIN SELECT RAISE(ABORT, 'owned checkpoint failure'); END;").unwrap();
        let mut observed_ms = 5_000;
        let mut exited = false;
        let result = crate::normal_shutdown::complete_after_checkpoint(
            || {
                checkpoint_runtime_before_exit(
                    &mut controller,
                    &mut effects,
                    &mut observed_ms,
                    9_480,
                    "2026-09-05T12:00:09.480Z",
                    |_| {},
                )
            },
            || {
                exited = true;
            },
        );
        assert!(result.is_err());
        assert!(!exited);
        assert_eq!(
            get_open_session(&effects)
                .unwrap()
                .unwrap()
                .duration_seconds,
            5
        );
        effects
            .execute_batch("DROP TRIGGER fail_exit_checkpoint;")
            .unwrap();
        crate::normal_shutdown::complete_after_checkpoint(
            || {
                checkpoint_runtime_before_exit(
                    &mut controller,
                    &mut effects,
                    &mut observed_ms,
                    9_480,
                    "2026-09-05T12:00:09.480Z",
                    |_| {},
                )
            },
            || {
                exited = true;
            },
        )
        .unwrap();
        assert!(exited);
        assert_eq!(
            controller.snapshot().runtime.open_session_id,
            Some(session_id)
        );
        assert_eq!(
            get_open_session(&effects)
                .unwrap()
                .unwrap()
                .duration_seconds,
            9
        );
        drop(controller);
        drop(effects);
        fs::remove_file(path).unwrap();
    }

    #[test]
    fn recovered_timer_checkpoint_rebases_cursor_without_replaying_delivered_alert() {
        let (mut controller, mut effects, task_id, path) = fixture();
        controller
            .start_task(task_id, TimerMode::CountUp, 0, T0)
            .expect("start authoritative work");
        controller
            .pause(91_000, "2026-09-05T12:01:31Z")
            .expect("checkpoint an authoritative 91-second pause");
        let session_id = controller.snapshot().runtime.open_session_id.unwrap();

        let observed = |seconds, reset_run| TimedAlertObservation {
            task_id,
            seed_run_id: session_id,
            work_elapsed_seconds: seconds,
            enabled: true,
            interval_seconds: 60,
            reset_run,
        };
        observe_timed_alert_run(&mut effects, observed(0, true), T0).unwrap();
        observe_timed_alert_run(&mut effects, observed(95, false), T0).unwrap();
        let first = claim_pending_timed_alerts(&mut effects, T0).unwrap();
        assert_eq!(first.len(), 1);
        assert_eq!(first[0].boundary_seconds, 60);

        drop(effects);
        drop(controller);
        let conn = Connection::open(&path).unwrap();
        let service = TimerService::recover_at(conn, "2026-09-05T12:02:00Z")
            .expect("recover timer without losing the durable notification watermark");
        assert_eq!(
            service.snapshot().unwrap().runtime.timer.work_elapsed_ms,
            91_000
        );
        let mut independent = Connection::open(&path).unwrap();
        configure_connection(&independent).unwrap();
        assert_eq!(
            observe_timed_alert_run(&mut independent, observed(91, false), T0).unwrap(),
            0,
            "the recovered cursor must no longer repeatedly reject the checkpoint"
        );
        assert_eq!(
            observe_timed_alert_run(&mut independent, observed(119, false), T0).unwrap(),
            0
        );
        assert_eq!(
            observe_timed_alert_run(&mut independent, observed(120, false), T0).unwrap(),
            1
        );
        let second = claim_pending_timed_alerts(&mut independent, T0).unwrap();
        assert_eq!(second.len(), 1);
        assert_eq!(second[0].boundary_seconds, 120);
        drop(independent);
        drop(service);
        fs::remove_file(path).unwrap();
    }

    #[test]
    fn time_taken_metadata_edit_does_not_rewind_authoritative_alert_cursor() {
        let (mut controller, mut effects, task_id, path) = fixture();
        initialize_preferences(&mut effects, T0).unwrap();
        mutate_preferences(&mut effects, "2026-09-05T12:00:01Z", |preferences| {
            preferences.alerts.timed_alerts_enabled = true;
            preferences.alerts.task_alert_interval_seconds = 60;
        })
        .unwrap();
        controller
            .start_task(task_id, TimerMode::CountUp, 0, T0)
            .unwrap();
        controller.pause(95_000, "2026-09-05T12:01:35Z").unwrap();
        let session_id = controller.snapshot().runtime.open_session_id.unwrap();
        let observed = |seconds, reset_run| TimedAlertObservation {
            task_id,
            seed_run_id: session_id,
            work_elapsed_seconds: seconds,
            enabled: true,
            interval_seconds: 60,
            reset_run,
        };
        observe_timed_alert_run(&mut effects, observed(0, true), T0).unwrap();
        observe_timed_alert_run(&mut effects, observed(95, false), T0).unwrap();
        assert_eq!(
            claim_pending_timed_alerts(&mut effects, T0).unwrap().len(),
            1
        );

        let rebased = controller
            .set_time_taken_while_paused(
                task_id,
                95,
                SetTaskTimeTakenInput { total_seconds: 91 },
                95_000,
                "2026-09-05T12:01:35Z",
            )
            .expect("commit a lower authoritative Time Taken value");
        assert!(matches!(
            rebased.change.as_ref(),
            Some(TimerSessionChange::TimeTakenRebased { .. })
        ));
        assert_eq!(
            rebased.runtime.timer.work_elapsed_ms, 95_000,
            "editing task-level Time Taken must never rebase authoritative timer elapsed"
        );
        assert_eq!(rebased.runtime.open_session_id, Some(session_id));
        reconcile_timed_alert_transition_best_effort(
            &mut effects,
            &rebased,
            "2026-09-05T12:01:35Z",
        );
        assert_eq!(
            observe_timed_alert_run(&mut effects, observed(95, false), T0).unwrap(),
            0
        );
        assert_eq!(
            observe_timed_alert_run(&mut effects, observed(120, false), T0).unwrap(),
            1
        );
        let next = claim_pending_timed_alerts(&mut effects, T0).unwrap();
        assert_eq!(next.len(), 1);
        assert_eq!(next[0].boundary_seconds, 120);
        drop(effects);
        drop(controller);
        fs::remove_file(path).unwrap();
    }

    fn fixture() -> (TimerController, Connection, TaskId, PathBuf) {
        let path =
            std::env::temp_dir().join(format!("narro-pomodoro-boundary-{}.db", Uuid::new_v4()));
        let mut connection = Connection::open(&path).expect("open test database");
        run_migrations(&mut connection).expect("migrate test database");
        let list = create_list(
            &mut connection,
            NewListInput {
                title: "Inbox".into(),
                color: None,
                icon_asset: None,
            },
            T0,
        )
        .expect("create list");
        let task = create_task(
            &mut connection,
            NewTaskInput {
                list_id: list.id,
                title: "Late Pomodoro".into(),
                manual_lane: PlanningLane::Today,
                est_seconds: None,
            },
            T0,
        )
        .expect("create task");
        let effects_connection = Connection::open(&path).expect("open effects database");
        configure_connection(&effects_connection).expect("configure effects database");
        let controller = TimerController::recover(connection, 0, T0).expect("recover controller");
        (controller, effects_connection, task.id, path)
    }

    fn simulate_sleep(
        controller: &mut TimerController,
        effects: &mut Connection,
        clock: &mut TimerLogicalClock,
        observed_ms: &mut u64,
        policy: SleepAccountingPolicy,
    ) {
        let suspend_now = clock.begin_suspend(5_000, 100_000).unwrap();
        advance_controller_to(
            controller,
            effects,
            observed_ms,
            suspend_now,
            "2026-09-05T12:00:05Z",
            |_| {},
        )
        .unwrap();
        controller
            .checkpoint(suspend_now, "2026-09-05T12:00:05Z")
            .unwrap();

        let resume_now = clock.resume(5_100, 160_000, policy).unwrap();
        advance_controller_to(
            controller,
            effects,
            observed_ms,
            resume_now,
            "2026-09-05T12:01:05Z",
            |_| {},
        )
        .unwrap();
        controller
            .checkpoint(resume_now, "2026-09-05T12:01:05Z")
            .unwrap();
    }

    #[test]
    fn est_crosses_during_sleep_only_when_the_existing_policy_counts_it() {
        for (policy, state, elapsed) in [
            (
                SleepAccountingPolicy::Count,
                TimerStateKind::OvertimeRunning,
                65_000,
            ),
            (
                SleepAccountingPolicy::Exclude,
                TimerStateKind::Running,
                5_000,
            ),
        ] {
            let (mut controller, mut effects, task_id, path) = fixture();
            controller
                .start_task(task_id, TimerMode::EstCountdown { est_ms: 60_000 }, 0, T0)
                .unwrap();
            let mut clock = TimerLogicalClock::new(0);
            let mut observed_ms = 0;
            simulate_sleep(
                &mut controller,
                &mut effects,
                &mut clock,
                &mut observed_ms,
                policy,
            );
            let timer = controller.snapshot().runtime.timer;
            assert_eq!(timer.state, state);
            assert_eq!(timer.work_elapsed_ms, elapsed);
            assert_eq!(timer.overtime_ms, elapsed.saturating_sub(60_000));
            drop(controller);
            drop(effects);
            fs::remove_file(path).unwrap();
        }
    }

    #[test]
    fn exclude_sleep_keeps_work_and_session_duration_frozen() {
        let (mut controller, mut effects, task_id, path) = fixture();
        controller
            .start_task(task_id, TimerMode::CountUp, 0, T0)
            .unwrap();
        let mut clock = TimerLogicalClock::new(0);
        let mut observed_ms = 0;

        simulate_sleep(
            &mut controller,
            &mut effects,
            &mut clock,
            &mut observed_ms,
            SleepAccountingPolicy::Exclude,
        );

        assert_eq!(controller.snapshot().runtime.timer.work_elapsed_ms, 5_000);
        assert_eq!(
            get_open_session(&effects)
                .unwrap()
                .unwrap()
                .duration_seconds,
            5
        );
        drop(effects);
        drop(controller);
        fs::remove_file(path).expect("remove test database");
    }

    #[test]
    fn count_sleep_advances_work_and_persisted_session_by_sleep_interval() {
        let (mut controller, mut effects, task_id, path) = fixture();
        controller
            .start_task(task_id, TimerMode::CountUp, 0, T0)
            .unwrap();
        let mut clock = TimerLogicalClock::new(0);
        let mut observed_ms = 0;

        simulate_sleep(
            &mut controller,
            &mut effects,
            &mut clock,
            &mut observed_ms,
            SleepAccountingPolicy::Count,
        );

        assert_eq!(controller.snapshot().runtime.timer.work_elapsed_ms, 65_000);
        assert_eq!(
            get_open_session(&effects)
                .unwrap()
                .unwrap()
                .duration_seconds,
            65
        );
        drop(effects);
        drop(controller);
        fs::remove_file(path).expect("remove test database");
    }

    #[test]
    fn late_pomodoro_observation_persists_reports_and_claims_each_boundary_once() {
        let (mut controller, mut effects, task_id, path) = fixture();
        controller
            .start_task(
                task_id,
                TimerMode::Pomodoro {
                    work_ms: 2_000,
                    break_ms: 3_000,
                },
                0,
                T0,
            )
            .expect("start Pomodoro");
        let first_work_session = controller.snapshot().runtime.open_session_id.unwrap();
        let mut observed_ms = 0;
        let mut events = Vec::new();

        advance_controller_to(
            &mut controller,
            &mut effects,
            &mut observed_ms,
            6_000,
            T6,
            |payload| events.push(payload.clone()),
        )
        .expect("advance through late Pomodoro boundaries");

        assert_eq!(observed_ms, 6_000);
        assert_eq!(events.len(), 2);
        assert_eq!(events[0].revision, 2);
        assert_eq!(events[1].revision, 3);
        assert!(!events[0].awaiting_resume);
        assert!(events[1].awaiting_resume);
        assert!(matches!(
            events[0].change,
            Some(TimerSessionChange::AutomaticBoundary {
                previous_state: TimerStateKind::Running,
                current_state: TimerStateKind::Break,
                closed_session_id: Some(closed),
                opened_session_id: Some(_),
            }) if closed == first_work_session
        ));
        assert!(matches!(
            events[1].change,
            Some(TimerSessionChange::AutomaticBoundary {
                previous_state: TimerStateKind::Break,
                current_state: TimerStateKind::Paused,
                closed_session_id: Some(_),
                opened_session_id: Some(_),
            })
        ));

        let pending = claim_pending_notifications(&mut effects, T6).expect("claim notifications");
        assert_eq!(
            pending.iter().map(|effect| effect.kind).collect::<Vec<_>>(),
            vec![
                PomodoroBoundaryEffectKind::BreakStarted,
                PomodoroBoundaryEffectKind::BreakFinished,
            ]
        );
        assert!(claim_pending_notifications(&mut effects, T6)
            .expect("second claim")
            .is_empty());

        let inspection = Connection::open(&path).expect("reopen test database");
        let sessions = sessions_for_task(&inspection, task_id).expect("load sessions");
        assert_eq!(sessions.len(), 3);
        assert_eq!(
            sessions
                .iter()
                .map(|session| (session.kind, session.duration_seconds, session.is_open()))
                .collect::<Vec<_>>(),
            vec![
                (SessionKind::Work, 2, false),
                (SessionKind::Break, 3, false),
                (SessionKind::Work, 0, true),
            ]
        );
        assert_eq!(
            sessions[0].ended_at.as_deref(),
            Some("2026-09-05T12:00:02.000Z")
        );
        assert_eq!(sessions[1].started_at, "2026-09-05T12:00:02.000Z");
        assert_eq!(
            sessions[1].ended_at.as_deref(),
            Some("2026-09-05T12:00:05.000Z")
        );
        assert_eq!(sessions[2].started_at, "2026-09-05T12:00:05.000Z");

        drop(inspection);
        drop(effects);
        drop(controller);
        fs::remove_file(path).expect("remove test database");
    }

    #[test]
    fn disabled_notification_alerts_consume_boundaries_without_submitting_or_backfilling() {
        let (mut controller, mut effects, task_id, path) = fixture();
        initialize_preferences(&mut effects, T0).expect("initialize notification preferences");
        controller
            .start_task(
                task_id,
                TimerMode::Pomodoro {
                    work_ms: 2_000,
                    break_ms: 3_000,
                },
                0,
                T0,
            )
            .expect("start Pomodoro");
        let mut observed_ms = 0;
        advance_controller_to(
            &mut controller,
            &mut effects,
            &mut observed_ms,
            6_000,
            T6,
            |_| {},
        )
        .expect("advance through Pomodoro boundaries");

        assert!(
            claim_notifications_best_effort(&mut effects, T6).is_empty(),
            "disabled Notification Alerts must suppress Windows-toast submissions"
        );
        assert!(
            claim_pending_notifications(&mut effects, T6)
                .expect("inspect suppressed notification claims")
                .is_empty(),
            "suppressed durable effects must be consumed so later enablement cannot backfill them"
        );

        mutate_preferences(&mut effects, "2026-09-05T12:00:07Z", |preferences| {
            preferences.alerts.notification_alerts_enabled = true;
        })
        .expect("enable notification alerts after suppressed boundaries");
        assert!(
            claim_notifications_best_effort(&mut effects, "2026-09-05T12:00:08Z").is_empty(),
            "enabling Notification Alerts later must not replay old Pomodoro boundaries"
        );

        drop(effects);
        drop(controller);
        fs::remove_file(path).expect("remove test database");
    }

    #[test]
    fn enabled_notification_alerts_submit_each_existing_m3_boundary_once() {
        let (mut controller, mut effects, task_id, path) = fixture();
        initialize_preferences(&mut effects, T0).expect("initialize notification preferences");
        mutate_preferences(&mut effects, "2026-09-05T12:00:01Z", |preferences| {
            preferences.alerts.notification_alerts_enabled = true;
        })
        .expect("enable notification alerts");
        controller
            .start_task(
                task_id,
                TimerMode::Pomodoro {
                    work_ms: 2_000,
                    break_ms: 3_000,
                },
                0,
                T0,
            )
            .expect("start Pomodoro");
        let mut observed_ms = 0;
        advance_controller_to(
            &mut controller,
            &mut effects,
            &mut observed_ms,
            6_000,
            T6,
            |_| {},
        )
        .expect("advance through Pomodoro boundaries");

        let pending = claim_notifications_best_effort(&mut effects, T6);
        assert_eq!(
            pending.iter().map(|effect| effect.kind).collect::<Vec<_>>(),
            vec![
                PomodoroBoundaryEffectKind::BreakStarted,
                PomodoroBoundaryEffectKind::BreakFinished,
            ],
            "PREF-R03 must gate the existing M3 effects rather than create a second notification path"
        );
        assert!(
            claim_notifications_best_effort(&mut effects, "2026-09-05T12:00:07Z").is_empty(),
            "claimed M3 boundary notifications must remain at-most-once"
        );

        drop(effects);
        drop(controller);
        fs::remove_file(path).expect("remove test database");
    }

    #[test]
    fn awaiting_resume_survives_service_recovery() {
        let (mut controller, mut effects, task_id, path) = fixture();
        controller
            .start_task(
                task_id,
                TimerMode::Pomodoro {
                    work_ms: 2_000,
                    break_ms: 3_000,
                },
                0,
                T0,
            )
            .unwrap();
        let mut observed_ms = 0;
        advance_controller_to(
            &mut controller,
            &mut effects,
            &mut observed_ms,
            5_000,
            "2026-09-05T12:00:05Z",
            |_| {},
        )
        .unwrap();
        let live = decorate_timer_payload(&effects, controller.snapshot(), false).unwrap();
        assert!(live.awaiting_resume);

        drop(controller);
        drop(effects);
        let connection = Connection::open(&path).unwrap();
        let service = TimerService::recover_at(connection, "2026-09-05T12:01:00Z")
            .expect("recover awaiting resume service");
        let recovered_payload = service.snapshot().unwrap();
        assert!(recovered_payload.awaiting_resume);
        assert_eq!(
            recovered_payload.runtime.timer.state,
            TimerStateKind::Paused
        );

        drop(service);
        fs::remove_file(path).expect("remove test database");
    }

    #[test]
    fn recovered_awaiting_resume_fallback_clears_after_running_projection() {
        let (mut controller, mut effects, task_id, path) = fixture();
        controller
            .start_task(
                task_id,
                TimerMode::Pomodoro {
                    work_ms: 2_000,
                    break_ms: 3_000,
                },
                0,
                T0,
            )
            .unwrap();
        let mut observed_ms = 0;
        advance_controller_to(
            &mut controller,
            &mut effects,
            &mut observed_ms,
            5_000,
            "2026-09-05T12:00:05Z",
            |_| {},
        )
        .unwrap();

        let resumed = controller
            .resume(6_000, "2026-09-05T12:00:06Z")
            .expect("resume after prompt");
        assert!(!is_paused_pomodoro_projection(&resumed));
        let resumed = decorate_timer_payload(&effects, resumed, true).unwrap();
        assert!(!resumed.awaiting_resume);

        drop(effects);
        drop(controller);
        fs::remove_file(path).expect("remove test database");
    }

    #[test]
    fn boundary_wall_time_is_interpolated_from_authoritative_observation() {
        assert_eq!(
            wall_time_at_monotonic("2026-09-05T12:00:06Z", 6_000, 2_000).unwrap(),
            "2026-09-05T12:00:02.000Z"
        );
    }

    #[test]
    fn focus_home_pause_lease_requires_exact_paused_timer_identity() {
        let task_id = TaskId::generate();
        let session_id = SessionId::generate();
        let lease = FocusHomePauseLease {
            nonce: 11,
            revision: 7,
            task_id,
            session_id,
        };
        let mut payload = TimerSessionPayload {
            revision: 7,
            runtime: crate::timer::runtime::TimerRuntimeSnapshot {
                timer: TimerSnapshot {
                    state: TimerStateKind::Paused,
                    task_id: Some(task_id),
                    mode: Some(TimerMode::CountUp),
                    work_elapsed_ms: 0,
                    total_break_ms: 0,
                    countdown_remaining_ms: None,
                    overtime_ms: 0,
                    break_kind: None,
                    break_remaining_ms: None,
                    break_planned_ms: None,
                },
                open_session_id: Some(session_id),
            },
            awaiting_resume: false,
            change: Some(TimerSessionChange::Paused),
            live_time_taken: None,
        };

        assert!(focus_home_pause_lease_matches(lease, &payload));
        let renewed = renew_focus_home_pause_lease(Some(lease), &payload, 12)
            .expect("exact Home pause provenance must be renewable");
        assert_eq!(renewed.nonce, 12);
        assert_eq!(renewed.revision, lease.revision);
        assert_eq!(renewed.task_id, lease.task_id);
        assert_eq!(renewed.session_id, lease.session_id);

        payload.revision += 1;
        assert_eq!(
            renew_focus_home_pause_lease(Some(lease), &payload, 13),
            None
        );
        assert!(!focus_home_pause_lease_matches(lease, &payload));
        payload.revision = lease.revision;
        payload.runtime.timer.task_id = Some(TaskId::generate());
        assert!(!focus_home_pause_lease_matches(lease, &payload));
        payload.runtime.timer.task_id = Some(task_id);
        payload.runtime.open_session_id = Some(SessionId::generate());
        assert!(!focus_home_pause_lease_matches(lease, &payload));
        payload.runtime.open_session_id = Some(session_id);
        payload.runtime.timer.state = TimerStateKind::Running;
        assert!(!focus_home_pause_lease_matches(lease, &payload));
        payload.runtime.timer.state = TimerStateKind::OvertimePaused;
        assert!(focus_home_pause_lease_matches(lease, &payload));
    }

    #[test]
    fn live_metric_command_parsers_reject_stale_identifier_and_total_shapes() {
        assert!(parse_task_id("not-a-task").is_err());
        assert!(parse_list_id("not-a-list").is_err());
        for value in ["-1", "1.5", "abc", ""] {
            assert!(parse_expected_total_seconds(value).is_err());
        }
        assert_eq!(parse_expected_total_seconds("0").unwrap(), 0);
    }
}
