use super::{
    BreakKind, BreakRuntime, RuntimeState, TaskExitReason, TimerEngine, TimerError, TimerExit,
    TimerMode, TimerSnapshot, TimerStateKind, TimerSwitchResult, WorkPhase, WorkRuntime,
};
use crate::domain::ids::{ListId, SessionId, TaskId};
use crate::domain::sessions::{SessionKind, SessionRecord, SessionSource};
use crate::domain::tasks::TaskRecord;
use crate::focus_entry::FocusQueueAdmission;
use crate::persistence::sessions::{get_open_session, SessionStoreError};
use crate::persistence::task_estimate_edit::{
    update_task_estimate_in_transaction, TaskEstimateEditError,
};
use crate::persistence::tasks::TaskStoreError;
use crate::persistence::timer_runtime::{
    checkpoint_open_session_with_runtime, close_session_and_clear_runtime, load_runtime_checkpoint,
    open_focus_work_session_with_admission, open_rest_with_checkpoint,
    replace_open_focus_session_with_admission, replace_open_focus_session_with_checkpoint,
    TimerRuntimeStoreError, REST_CHECKPOINT_VERSION, WORK_CHECKPOINT_VERSION,
};
use chrono::DateTime;
use rusqlite::{params, Connection, TransactionBehavior};
use serde::{Deserialize, Serialize};
use std::fmt::{Display, Formatter};

const PERIODIC_CHECKPOINT_INTERVAL_MS: u64 = 30_000;

#[derive(Debug, Clone, PartialEq, Eq)]
struct SessionBinding {
    id: SessionId,
    kind: SessionKind,
    task_id: Option<TaskId>,
}

impl SessionBinding {
    fn from_record(record: &SessionRecord) -> Self {
        Self {
            id: record.id,
            kind: record.kind,
            task_id: record.task_id,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct DurableTimerCheckpoint {
    version: u32,
    closed_work_seconds: u64,
    closed_break_seconds: u64,
    committed_break_ms: u64,
    state: DurableTimerState,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
enum DurableTimerState {
    Rest {
        duration_ms: u64,
        elapsed_ms: u64,
    },
    Work {
        task_id: TaskId,
        mode: TimerMode,
        phase: TimerStateKind,
        total_work_ms: u64,
        interval_work_ms: u64,
    },
    Break {
        task_id: TaskId,
        mode: TimerMode,
        resume_phase: TimerStateKind,
        resume_total_work_ms: u64,
        resume_interval_work_ms: u64,
        break_kind: BreakKind,
        duration_ms: u64,
        elapsed_ms: u64,
    },
}

impl DurableTimerState {
    fn checkpoint_version(&self) -> u32 {
        match self {
            Self::Rest { .. } => REST_CHECKPOINT_VERSION,
            Self::Work { .. } | Self::Break { .. } => WORK_CHECKPOINT_VERSION,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TimerRuntimeSnapshot {
    pub timer: TimerSnapshot,
    pub open_session_id: Option<SessionId>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PersistedTimerExit {
    pub timer: TimerExit,
    pub closed_session: SessionRecord,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PersistedTimerSwitch {
    pub timer: TimerSwitchResult,
    pub previous_session: SessionRecord,
    pub current_session: SessionRecord,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LiveEstimateUpdate {
    pub runtime: TimerRuntimeSnapshot,
    pub task: TaskRecord,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct LiveEstimateEditInput {
    pub expected_task_id: TaskId,
    pub expected_list_id: ListId,
    pub expected_est_seconds: Option<u32>,
    pub est_seconds: Option<u32>,
}

#[derive(Debug)]
pub enum LiveEstimateEditError {
    Runtime(TimerRuntimeError),
    Estimate(TaskEstimateEditError),
    Sqlite(rusqlite::Error),
    NotPaused(TimerStateKind),
    TaskBindingMismatch {
        expected: TaskId,
        actual: Option<TaskId>,
    },
    SessionBindingMismatch,
    CheckpointWriteConflict(SessionId),
}

impl Display for LiveEstimateEditError {
    fn fmt(&self, formatter: &mut Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Runtime(error) => Display::fmt(error, formatter),
            Self::Estimate(error) => Display::fmt(error, formatter),
            Self::Sqlite(error) => write!(formatter, "live EST persistence failed: {error}"),
            Self::NotPaused(state) => write!(
                formatter,
                "live EST can only be edited while paused; current timer state is {state:?}"
            ),
            Self::TaskBindingMismatch { expected, actual } => write!(
                formatter,
                "live EST editor is stale: expected task {expected}, authoritative task is {actual:?}"
            ),
            Self::SessionBindingMismatch => formatter.write_str(
                "live EST runtime, open session and durable checkpoint bindings are inconsistent",
            ),
            Self::CheckpointWriteConflict(session_id) => write!(
                formatter,
                "live EST checkpoint changed before the atomic write committed for session {session_id}"
            ),
        }
    }
}

impl std::error::Error for LiveEstimateEditError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Runtime(error) => Some(error),
            Self::Estimate(error) => Some(error),
            Self::Sqlite(error) => Some(error),
            _ => None,
        }
    }
}

impl From<TimerRuntimeError> for LiveEstimateEditError {
    fn from(value: TimerRuntimeError) -> Self {
        Self::Runtime(value)
    }
}

impl From<TaskEstimateEditError> for LiveEstimateEditError {
    fn from(value: TaskEstimateEditError) -> Self {
        Self::Estimate(value)
    }
}

impl From<rusqlite::Error> for LiveEstimateEditError {
    fn from(value: rusqlite::Error) -> Self {
        Self::Sqlite(value)
    }
}

#[derive(Debug)]
pub enum TimerRuntimeError {
    Timer(TimerError),
    Session(SessionStoreError),
    Store(TimerRuntimeStoreError),
    CheckpointJson(serde_json::Error),
    BindingMismatch,
    DurationAccountingUnderflow,
    UnsupportedCheckpointVersion(u32),
    InvalidRecoveryState,
    CheckpointDurationMismatch {
        session_id: SessionId,
        stored_seconds: u64,
        checkpoint_seconds: u64,
    },
}

impl Display for TimerRuntimeError {
    fn fmt(&self, formatter: &mut Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Timer(error) => Display::fmt(error, formatter),
            Self::Session(error) => Display::fmt(error, formatter),
            Self::Store(error) => Display::fmt(error, formatter),
            Self::CheckpointJson(error) => {
                write!(formatter, "timer runtime checkpoint JSON is invalid: {error}")
            }
            Self::BindingMismatch => formatter
                .write_str("timer runtime and persisted open-session binding are inconsistent"),
            Self::DurationAccountingUnderflow => formatter
                .write_str("timer runtime duration is lower than already-closed session duration"),
            Self::UnsupportedCheckpointVersion(version) => write!(
                formatter,
                "timer runtime checkpoint version {version} is not supported"
            ),
            Self::InvalidRecoveryState => {
                formatter.write_str("timer runtime checkpoint contains an invalid recovery state")
            }
            Self::CheckpointDurationMismatch {
                session_id,
                stored_seconds,
                checkpoint_seconds,
            } => write!(
                formatter,
                "timer runtime checkpoint duration disagrees with open session {session_id}: stored={stored_seconds}s checkpoint={checkpoint_seconds}s"
            ),
        }
    }
}

impl std::error::Error for TimerRuntimeError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Timer(error) => Some(error),
            Self::Session(error) => Some(error),
            Self::Store(error) => Some(error),
            Self::CheckpointJson(error) => Some(error),
            _ => None,
        }
    }
}

impl From<TimerError> for TimerRuntimeError {
    fn from(value: TimerError) -> Self {
        Self::Timer(value)
    }
}

impl From<SessionStoreError> for TimerRuntimeError {
    fn from(value: SessionStoreError) -> Self {
        Self::Session(value)
    }
}

impl From<TimerRuntimeStoreError> for TimerRuntimeError {
    fn from(value: TimerRuntimeStoreError) -> Self {
        match value {
            TimerRuntimeStoreError::Session(error) => Self::Session(error),
            other => Self::Store(other),
        }
    }
}

impl From<serde_json::Error> for TimerRuntimeError {
    fn from(value: serde_json::Error) -> Self {
        Self::CheckpointJson(value)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TimerRuntime {
    engine: TimerEngine,
    binding: Option<SessionBinding>,
    closed_work_seconds: u64,
    closed_break_seconds: u64,
    last_state: TimerStateKind,
    last_checkpoint_ms: Option<u64>,
    last_checkpoint_work_seconds: u64,
}

impl Default for TimerRuntime {
    fn default() -> Self {
        Self::new()
    }
}

impl TimerRuntime {
    pub const fn new() -> Self {
        Self {
            engine: TimerEngine::new(),
            binding: None,
            closed_work_seconds: 0,
            closed_break_seconds: 0,
            last_state: TimerStateKind::Idle,
            last_checkpoint_ms: None,
            last_checkpoint_work_seconds: 0,
        }
    }

    pub fn recover(
        conn: &mut Connection,
        now_ms: u64,
        wall_time: &str,
    ) -> Result<Self, TimerRuntimeError> {
        let checkpoint = load_runtime_checkpoint(conn)?;
        let open_session = get_open_session(conn)?;

        match (checkpoint, open_session) {
            (None, None) => Ok(Self::new()),
            (None, Some(_)) => Err(TimerRuntimeStoreError::MissingCheckpoint.into()),
            (Some(checkpoint), None) => {
                Err(TimerRuntimeStoreError::UnexpectedCheckpoint(checkpoint.session_id).into())
            }
            (Some(checkpoint), Some(open_session)) => {
                if checkpoint.session_id != open_session.id {
                    return Err(TimerRuntimeStoreError::CheckpointBindingMismatch {
                        expected: open_session.id,
                        actual: checkpoint.session_id,
                    }
                    .into());
                }

                let durable: DurableTimerCheckpoint =
                    serde_json::from_str(&checkpoint.payload_json)?;
                let (engine, closed_work_seconds, closed_break_seconds) =
                    restore_engine(durable, now_ms)?;
                let snapshot = engine.snapshot(now_ms)?;
                let desired =
                    desired_binding(&snapshot)?.ok_or(TimerRuntimeError::BindingMismatch)?;
                if desired.kind != open_session.kind || desired.task_id != open_session.task_id {
                    return Err(TimerRuntimeError::BindingMismatch);
                }

                let checkpoint_seconds = open_duration_seconds_for(
                    &snapshot,
                    open_session.kind,
                    closed_work_seconds,
                    closed_break_seconds,
                )?;
                if checkpoint_seconds != open_session.duration_seconds {
                    return Err(TimerRuntimeError::CheckpointDurationMismatch {
                        session_id: open_session.id,
                        stored_seconds: open_session.duration_seconds,
                        checkpoint_seconds,
                    });
                }

                let mut runtime = Self {
                    engine,
                    binding: Some(SessionBinding::from_record(&open_session)),
                    closed_work_seconds,
                    closed_break_seconds,
                    last_state: snapshot.state,
                    last_checkpoint_ms: Some(now_ms),
                    last_checkpoint_work_seconds: seconds(snapshot.work_elapsed_ms),
                };
                let normalized_payload = runtime.checkpoint_payload(now_ms)?;
                checkpoint_open_session_with_runtime(
                    conn,
                    open_session.id,
                    checkpoint_seconds,
                    wall_time,
                    &normalized_payload,
                )?;
                runtime.last_checkpoint_ms = Some(now_ms);
                Ok(runtime)
            }
        }
    }

    pub fn snapshot(&self, now_ms: u64) -> Result<TimerRuntimeSnapshot, TimerRuntimeError> {
        Ok(self.runtime_snapshot(self.engine.snapshot(now_ms)?))
    }

    pub fn open_session_id(&self) -> Option<SessionId> {
        self.binding.as_ref().map(|binding| binding.id)
    }

    /// Raw work already represented by the durable checkpoint. Display-only
    /// projections subtract this basis; they never add the whole runtime twice.
    pub(crate) fn checkpointed_work_seconds(&self) -> u64 {
        self.last_checkpoint_work_seconds
    }

    pub fn start_task(
        &mut self,
        conn: &mut Connection,
        task_id: TaskId,
        mode: TimerMode,
        now_ms: u64,
        wall_time: &str,
    ) -> Result<TimerRuntimeSnapshot, TimerRuntimeError> {
        self.start_task_with_admission(conn, task_id, mode, now_ms, wall_time, None)
    }

    pub(crate) fn start_task_with_admission(
        &mut self,
        conn: &mut Connection,
        task_id: TaskId,
        mode: TimerMode,
        now_ms: u64,
        wall_time: &str,
        admission: Option<&FocusQueueAdmission>,
    ) -> Result<TimerRuntimeSnapshot, TimerRuntimeError> {
        if self.binding.is_some() {
            return Err(TimerRuntimeError::BindingMismatch);
        }

        let mut engine = self.engine.clone();
        let snapshot = engine.start_task(task_id, mode, now_ms)?;
        let payload = checkpoint_payload_for(&engine, 0, 0, now_ms)?;
        let session =
            open_focus_work_session_with_admission(conn, task_id, wall_time, &payload, admission)?;

        self.engine = engine;
        self.binding = Some(SessionBinding::from_record(&session));
        self.closed_work_seconds = 0;
        self.closed_break_seconds = 0;
        self.last_state = snapshot.state;
        self.last_checkpoint_ms = Some(now_ms);
        self.last_checkpoint_work_seconds = seconds(snapshot.work_elapsed_ms);
        Ok(self.runtime_snapshot(snapshot))
    }

    pub fn advance(
        &mut self,
        conn: &mut Connection,
        now_ms: u64,
        wall_time: &str,
    ) -> Result<TimerRuntimeSnapshot, TimerRuntimeError> {
        let mut engine = self.engine.clone();
        let snapshot = engine.advance(now_ms)?;
        let checkpoint_same =
            snapshot.state != self.last_state || self.checkpoint_due(now_ms, snapshot.state);
        self.commit_candidate(conn, engine, snapshot, now_ms, wall_time, checkpoint_same)
    }

    pub fn checkpoint(
        &mut self,
        conn: &mut Connection,
        now_ms: u64,
        wall_time: &str,
    ) -> Result<TimerRuntimeSnapshot, TimerRuntimeError> {
        let mut engine = self.engine.clone();
        let snapshot = engine.advance(now_ms)?;
        self.commit_candidate(conn, engine, snapshot, now_ms, wall_time, true)
    }

    pub fn pause(
        &mut self,
        conn: &mut Connection,
        now_ms: u64,
        wall_time: &str,
    ) -> Result<TimerRuntimeSnapshot, TimerRuntimeError> {
        let mut engine = self.engine.clone();
        let snapshot = engine.pause(now_ms)?;
        self.commit_candidate(conn, engine, snapshot, now_ms, wall_time, true)
    }

    pub fn resume(
        &mut self,
        conn: &mut Connection,
        now_ms: u64,
        wall_time: &str,
    ) -> Result<TimerRuntimeSnapshot, TimerRuntimeError> {
        let mut engine = self.engine.clone();
        let snapshot = engine.resume(now_ms)?;
        self.commit_candidate(conn, engine, snapshot, now_ms, wall_time, true)
    }

    pub fn extend(
        &mut self,
        conn: &mut Connection,
        now_ms: u64,
        wall_time: &str,
    ) -> Result<TimerRuntimeSnapshot, TimerRuntimeError> {
        let mut engine = self.engine.clone();
        let snapshot = engine.extend(now_ms)?;
        self.commit_candidate(conn, engine, snapshot, now_ms, wall_time, true)
    }

    pub fn set_estimate_while_paused(
        &mut self,
        conn: &mut Connection,
        input: LiveEstimateEditInput,
        now_ms: u64,
        wall_time: &str,
    ) -> Result<LiveEstimateUpdate, LiveEstimateEditError> {
        let LiveEstimateEditInput {
            expected_task_id,
            expected_list_id,
            expected_est_seconds,
            est_seconds,
        } = input;
        let current = self.snapshot(now_ms)?;
        if !matches!(
            current.timer.state,
            TimerStateKind::Paused | TimerStateKind::OvertimePaused
        ) {
            return Err(LiveEstimateEditError::NotPaused(current.timer.state));
        }
        if current.timer.task_id != Some(expected_task_id) {
            return Err(LiveEstimateEditError::TaskBindingMismatch {
                expected: expected_task_id,
                actual: current.timer.task_id,
            });
        }
        let session_id = current
            .open_session_id
            .ok_or(LiveEstimateEditError::SessionBindingMismatch)?;
        let binding = self
            .binding
            .as_ref()
            .ok_or(LiveEstimateEditError::SessionBindingMismatch)?;
        if binding.id != session_id
            || binding.kind != SessionKind::Work
            || binding.task_id != Some(expected_task_id)
        {
            return Err(LiveEstimateEditError::SessionBindingMismatch);
        }
        if est_seconds == Some(0) {
            return Err(TaskEstimateEditError::Task(TaskStoreError::InvalidEstimate).into());
        }

        let mut engine = self.engine.clone();
        engine.advance(now_ms)?;
        let RuntimeState::Work(work) = &mut engine.runtime else {
            return Err(LiveEstimateEditError::SessionBindingMismatch);
        };
        if work.task_id != expected_task_id {
            return Err(LiveEstimateEditError::TaskBindingMismatch {
                expected: expected_task_id,
                actual: Some(work.task_id),
            });
        }
        if !matches!(work.phase, WorkPhase::Paused | WorkPhase::OvertimePaused) {
            return Err(LiveEstimateEditError::NotPaused(work.phase.state_kind()));
        }

        if !matches!(work.mode, TimerMode::Pomodoro { .. }) {
            match est_seconds {
                None => {
                    work.mode = TimerMode::CountUp;
                    work.phase = WorkPhase::Paused;
                }
                Some(seconds) => {
                    let est_ms = u64::from(seconds)
                        .checked_mul(1_000)
                        .ok_or(TimerError::DurationOverflow)?;
                    work.mode = TimerMode::EstCountdown { est_ms };
                    work.interval_work_ms = work.total_work_ms;
                    if work.interval_work_ms >= est_ms {
                        work.phase = WorkPhase::OvertimePaused;
                    } else {
                        work.phase = WorkPhase::Paused;
                    }
                }
            }
        }

        let next_timer = engine.snapshot(now_ms)?;
        let checkpoint_payload = checkpoint_payload_for(
            &engine,
            self.closed_work_seconds,
            self.closed_break_seconds,
            now_ms,
        )?;

        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let open_session =
            get_open_session(&tx)?.ok_or(LiveEstimateEditError::SessionBindingMismatch)?;
        if open_session.id != session_id
            || open_session.kind != SessionKind::Work
            || open_session.source != SessionSource::Focus
            || open_session.task_id != Some(expected_task_id)
        {
            return Err(LiveEstimateEditError::SessionBindingMismatch);
        }
        let checkpoint =
            load_runtime_checkpoint(&tx)?.ok_or(TimerRuntimeStoreError::MissingCheckpoint)?;
        if checkpoint.session_id != session_id {
            return Err(TimerRuntimeStoreError::CheckpointBindingMismatch {
                expected: session_id,
                actual: checkpoint.session_id,
            }
            .into());
        }

        let previous_update =
            DateTime::parse_from_rfc3339(&open_session.updated_at).map_err(|_| {
                SessionStoreError::CorruptStoredTimestamp(open_session.updated_at.clone())
            })?;
        let next_update = DateTime::parse_from_rfc3339(wall_time)
            .map_err(|_| SessionStoreError::InvalidMutationTimestamp)?;
        if next_update < previous_update {
            return Err(SessionStoreError::TimestampBeforePreviousUpdate.into());
        }

        let task = update_task_estimate_in_transaction(
            &tx,
            expected_task_id,
            expected_list_id,
            expected_est_seconds,
            est_seconds,
            wall_time,
        )?;
        let changed = tx.execute(
            "UPDATE timer_runtime_checkpoint
             SET payload_json = ?1, updated_at = ?2
             WHERE singleton = 1 AND session_id = ?3",
            params![checkpoint_payload, wall_time, session_id.to_string()],
        )?;
        if changed != 1 {
            return Err(LiveEstimateEditError::CheckpointWriteConflict(session_id));
        }
        tx.commit()?;

        self.engine = engine;
        self.last_state = next_timer.state;
        self.last_checkpoint_ms = Some(now_ms);
        self.last_checkpoint_work_seconds = seconds(next_timer.work_elapsed_ms);
        Ok(LiveEstimateUpdate {
            runtime: self.runtime_snapshot(next_timer),
            task,
        })
    }

    pub fn start_post_completion_break(
        &mut self,
        conn: &mut Connection,
        completed_task_id: TaskId,
        duration_ms: u64,
        now_ms: u64,
        wall_time: &str,
    ) -> Result<TimerRuntimeSnapshot, TimerRuntimeError> {
        if self.binding.is_some() {
            return Err(TimerRuntimeError::BindingMismatch);
        }
        let mut engine = self.engine.clone();
        let snapshot = engine.start_rest(duration_ms, now_ms)?;
        let payload = checkpoint_payload_for(&engine, 0, 0, now_ms)?;
        let session = open_rest_with_checkpoint(conn, completed_task_id, wall_time, &payload)?;
        self.engine = engine;
        self.binding = Some(SessionBinding::from_record(&session));
        self.closed_work_seconds = 0;
        self.closed_break_seconds = 0;
        self.last_state = snapshot.state;
        self.last_checkpoint_ms = Some(now_ms);
        self.last_checkpoint_work_seconds = 0;
        Ok(self.runtime_snapshot(snapshot))
    }

    pub fn start_manual_break(
        &mut self,
        conn: &mut Connection,
        duration_ms: u64,
        now_ms: u64,
        wall_time: &str,
    ) -> Result<TimerRuntimeSnapshot, TimerRuntimeError> {
        let mut engine = self.engine.clone();
        let snapshot = engine.start_manual_break(duration_ms, now_ms)?;
        self.commit_candidate(conn, engine, snapshot, now_ms, wall_time, false)
    }

    pub fn finish_break(
        &mut self,
        conn: &mut Connection,
        now_ms: u64,
        wall_time: &str,
    ) -> Result<TimerRuntimeSnapshot, TimerRuntimeError> {
        let mut engine = self.engine.clone();
        let snapshot = engine.finish_break(now_ms)?;
        self.commit_candidate(conn, engine, snapshot, now_ms, wall_time, false)
    }

    pub fn skip_break(
        &mut self,
        conn: &mut Connection,
        now_ms: u64,
        wall_time: &str,
    ) -> Result<TimerRuntimeSnapshot, TimerRuntimeError> {
        let mut engine = self.engine.clone();
        let snapshot = engine.skip_break(now_ms)?;
        self.commit_candidate(conn, engine, snapshot, now_ms, wall_time, false)
    }

    pub fn finish_task(
        &mut self,
        conn: &mut Connection,
        now_ms: u64,
        wall_time: &str,
    ) -> Result<PersistedTimerExit, TimerRuntimeError> {
        self.exit_task(conn, TaskExitReason::Done, now_ms, wall_time)
    }

    pub fn skip_task(
        &mut self,
        conn: &mut Connection,
        now_ms: u64,
        wall_time: &str,
    ) -> Result<PersistedTimerExit, TimerRuntimeError> {
        self.exit_task(conn, TaskExitReason::Skip, now_ms, wall_time)
    }

    pub fn switch_task(
        &mut self,
        conn: &mut Connection,
        task_id: TaskId,
        mode: TimerMode,
        now_ms: u64,
        wall_time: &str,
    ) -> Result<PersistedTimerSwitch, TimerRuntimeError> {
        self.switch_task_with_admission(conn, task_id, mode, now_ms, wall_time, None)
    }

    pub(crate) fn switch_task_with_admission(
        &mut self,
        conn: &mut Connection,
        task_id: TaskId,
        mode: TimerMode,
        now_ms: u64,
        wall_time: &str,
        admission: Option<&FocusQueueAdmission>,
    ) -> Result<PersistedTimerSwitch, TimerRuntimeError> {
        let current = self
            .binding
            .clone()
            .ok_or(TimerRuntimeError::BindingMismatch)?;
        if current.kind != SessionKind::Work {
            return Err(TimerRuntimeError::BindingMismatch);
        }

        let mut engine = self.engine.clone();
        let result = engine.switch_task(task_id, mode, now_ms)?;
        if current.task_id != Some(result.previous.task_id) {
            return Err(TimerRuntimeError::BindingMismatch);
        }
        let current_total = seconds(result.previous.work_elapsed_ms);
        let current_duration = current_total
            .checked_sub(self.closed_work_seconds)
            .ok_or(TimerRuntimeError::DurationAccountingUnderflow)?;
        let payload = checkpoint_payload_for(&engine, 0, 0, now_ms)?;
        let (closed, opened) = replace_open_focus_session_with_admission(
            conn,
            current.id,
            current_duration,
            result.previous.work_elapsed_ms,
            SessionKind::Work,
            Some(task_id),
            wall_time,
            &payload,
            admission,
        )?;

        self.engine = engine;
        self.binding = Some(SessionBinding::from_record(&opened));
        self.closed_work_seconds = 0;
        self.closed_break_seconds = 0;
        self.last_state = result.current.state;
        self.last_checkpoint_ms = Some(now_ms);
        self.last_checkpoint_work_seconds = seconds(result.current.work_elapsed_ms);

        Ok(PersistedTimerSwitch {
            timer: result,
            previous_session: closed,
            current_session: opened,
        })
    }

    fn exit_task(
        &mut self,
        conn: &mut Connection,
        reason: TaskExitReason,
        now_ms: u64,
        wall_time: &str,
    ) -> Result<PersistedTimerExit, TimerRuntimeError> {
        let current = self
            .binding
            .clone()
            .ok_or(TimerRuntimeError::BindingMismatch)?;
        if current.kind != SessionKind::Work {
            return Err(TimerRuntimeError::BindingMismatch);
        }

        let mut engine = self.engine.clone();
        let exit = match reason {
            TaskExitReason::Done => engine.finish_task(now_ms)?,
            TaskExitReason::Skip => engine.skip_task(now_ms)?,
            TaskExitReason::Switch => return Err(TimerRuntimeError::BindingMismatch),
        };
        if current.task_id != Some(exit.task_id) {
            return Err(TimerRuntimeError::BindingMismatch);
        }
        let current_total = seconds(exit.work_elapsed_ms);
        let current_duration = current_total
            .checked_sub(self.closed_work_seconds)
            .ok_or(TimerRuntimeError::DurationAccountingUnderflow)?;
        let closed = close_session_and_clear_runtime(
            conn,
            current.id,
            current_duration,
            exit.work_elapsed_ms,
            wall_time,
        )?;

        self.engine = engine;
        self.binding = None;
        self.closed_work_seconds = 0;
        self.closed_break_seconds = 0;
        self.last_state = TimerStateKind::Idle;
        self.last_checkpoint_ms = None;
        self.last_checkpoint_work_seconds = 0;

        Ok(PersistedTimerExit {
            timer: exit,
            closed_session: closed,
        })
    }

    fn commit_candidate(
        &mut self,
        conn: &mut Connection,
        engine: TimerEngine,
        snapshot: TimerSnapshot,
        now_ms: u64,
        wall_time: &str,
        checkpoint_same: bool,
    ) -> Result<TimerRuntimeSnapshot, TimerRuntimeError> {
        let desired = desired_binding(&snapshot)?;
        let mut next_closed_work_seconds = self.closed_work_seconds;
        let mut next_closed_break_seconds = self.closed_break_seconds;
        let mut next_binding = self.binding.clone();
        let mut checkpoint_written = false;

        match (self.binding.clone(), desired) {
            (None, None) => {}
            (None, Some(_)) => return Err(TimerRuntimeError::BindingMismatch),
            (Some(current), None)
                if current.kind == SessionKind::Break && current.task_id.is_none() =>
            {
                let elapsed = self
                    .engine
                    .rest_elapsed(now_ms)
                    .ok_or(TimerRuntimeError::BindingMismatch)?;
                close_session_and_clear_runtime(
                    conn,
                    current.id,
                    seconds(elapsed),
                    elapsed,
                    wall_time,
                )?;
                next_binding = None;
                checkpoint_written = true;
            }
            (Some(_), None) => return Err(TimerRuntimeError::BindingMismatch),
            (Some(current), Some(next))
                if current.kind == next.kind && current.task_id == next.task_id =>
            {
                if checkpoint_same {
                    let duration = open_duration_seconds_for(
                        &snapshot,
                        current.kind,
                        self.closed_work_seconds,
                        self.closed_break_seconds,
                    )?;
                    let payload = checkpoint_payload_for(
                        &engine,
                        self.closed_work_seconds,
                        self.closed_break_seconds,
                        now_ms,
                    )?;
                    checkpoint_open_session_with_runtime(
                        conn, current.id, duration, wall_time, &payload,
                    )?;
                    checkpoint_written = true;
                }
            }
            (Some(current), Some(next)) => {
                let total = total_seconds(&snapshot, current.kind);
                let duration = open_duration_seconds_for(
                    &snapshot,
                    current.kind,
                    self.closed_work_seconds,
                    self.closed_break_seconds,
                )?;
                match current.kind {
                    SessionKind::Work => next_closed_work_seconds = total,
                    SessionKind::Break => next_closed_break_seconds = total,
                }
                let payload = checkpoint_payload_for(
                    &engine,
                    next_closed_work_seconds,
                    next_closed_break_seconds,
                    now_ms,
                )?;
                let (_, opened) = replace_open_focus_session_with_checkpoint(
                    conn,
                    current.id,
                    duration,
                    match current.kind {
                        SessionKind::Work => snapshot.work_elapsed_ms,
                        SessionKind::Break => snapshot.total_break_ms,
                    },
                    next.kind,
                    next.task_id,
                    wall_time,
                    &payload,
                )?;
                next_binding = Some(SessionBinding::from_record(&opened));
                checkpoint_written = true;
            }
        }

        self.engine = engine;
        self.binding = next_binding;
        self.closed_work_seconds = next_closed_work_seconds;
        self.closed_break_seconds = next_closed_break_seconds;
        self.last_state = snapshot.state;
        if checkpoint_written {
            self.last_checkpoint_ms = Some(now_ms);
            self.last_checkpoint_work_seconds = seconds(snapshot.work_elapsed_ms);
        }
        Ok(self.runtime_snapshot(snapshot))
    }

    fn checkpoint_due(&self, now_ms: u64, state: TimerStateKind) -> bool {
        if !matches!(
            state,
            TimerStateKind::Running | TimerStateKind::OvertimeRunning | TimerStateKind::Break
        ) {
            return false;
        }

        self.last_checkpoint_ms
            .map(|previous| now_ms.saturating_sub(previous) >= PERIODIC_CHECKPOINT_INTERVAL_MS)
            .unwrap_or(true)
    }

    fn checkpoint_payload(&self, now_ms: u64) -> Result<String, TimerRuntimeError> {
        checkpoint_payload_for(
            &self.engine,
            self.closed_work_seconds,
            self.closed_break_seconds,
            now_ms,
        )
    }

    fn runtime_snapshot(&self, timer: TimerSnapshot) -> TimerRuntimeSnapshot {
        TimerRuntimeSnapshot {
            timer,
            open_session_id: self.open_session_id(),
        }
    }
}

fn checkpoint_payload_for(
    engine: &TimerEngine,
    closed_work_seconds: u64,
    closed_break_seconds: u64,
    now_ms: u64,
) -> Result<String, TimerRuntimeError> {
    let state = match &engine.runtime {
        RuntimeState::Idle => return Err(TimerRuntimeError::BindingMismatch),
        RuntimeState::Rest { duration_ms, .. } => DurableTimerState::Rest {
            duration_ms: *duration_ms,
            elapsed_ms: engine
                .rest_elapsed(now_ms)
                .ok_or(TimerRuntimeError::BindingMismatch)?,
        },
        RuntimeState::Work(work) => DurableTimerState::Work {
            task_id: work.task_id,
            mode: work.mode,
            phase: work.phase.state_kind(),
            total_work_ms: work.projected_total(now_ms)?,
            interval_work_ms: work.projected_interval(now_ms)?,
        },
        RuntimeState::Break(break_runtime) => DurableTimerState::Break {
            task_id: break_runtime.resume_work.task_id,
            mode: break_runtime.resume_work.mode,
            resume_phase: break_runtime.resume_work.phase.state_kind(),
            resume_total_work_ms: break_runtime.resume_work.total_work_ms,
            resume_interval_work_ms: break_runtime.resume_work.interval_work_ms,
            break_kind: break_runtime.kind,
            duration_ms: break_runtime.duration_ms,
            elapsed_ms: break_runtime.projected_elapsed(now_ms)?,
        },
    };

    serde_json::to_string(&DurableTimerCheckpoint {
        version: state.checkpoint_version(),
        closed_work_seconds,
        closed_break_seconds,
        committed_break_ms: engine.committed_break_ms,
        state,
    })
    .map_err(TimerRuntimeError::from)
}

fn restore_engine(
    checkpoint: DurableTimerCheckpoint,
    now_ms: u64,
) -> Result<(TimerEngine, u64, u64), TimerRuntimeError> {
    if checkpoint.version != checkpoint.state.checkpoint_version() {
        return Err(TimerRuntimeError::UnsupportedCheckpointVersion(
            checkpoint.version,
        ));
    }

    let runtime = match checkpoint.state {
        DurableTimerState::Rest {
            duration_ms,
            elapsed_ms,
        } => {
            if elapsed_ms >= duration_ms
                || checkpoint.committed_break_ms != 0
                || checkpoint.closed_work_seconds != 0
                || checkpoint.closed_break_seconds != 0
            {
                return Err(TimerRuntimeError::InvalidRecoveryState);
            }
            RuntimeState::Rest {
                duration_ms,
                elapsed_ms,
                run_started_ms: now_ms,
            }
        }
        DurableTimerState::Work {
            task_id,
            mode,
            phase,
            total_work_ms,
            interval_work_ms,
        } => {
            validate_mode(mode)?;
            let phase = recover_work_phase(phase)?;
            validate_work_checkpoint(mode, phase, total_work_ms, interval_work_ms)?;
            // v1 could clip the interval on an EST edit while retaining full
            // credit. Validate the original fields before restoring that credit.
            let (phase, interval_work_ms) = match mode {
                TimerMode::EstCountdown { est_ms } if total_work_ms >= est_ms => {
                    (WorkPhase::OvertimePaused, total_work_ms)
                }
                _ => (phase, interval_work_ms),
            };
            RuntimeState::Work(WorkRuntime {
                task_id,
                mode,
                phase,
                total_work_ms,
                interval_work_ms,
                run_started_ms: None,
            })
        }
        DurableTimerState::Break {
            task_id,
            mode,
            resume_phase,
            resume_total_work_ms,
            resume_interval_work_ms,
            break_kind,
            duration_ms,
            elapsed_ms,
        } => {
            validate_mode(mode)?;
            if break_kind == BreakKind::PostCompletion
                || duration_ms == 0
                || elapsed_ms >= duration_ms
            {
                return Err(TimerRuntimeError::InvalidRecoveryState);
            }
            if break_kind == BreakKind::Pomodoro {
                let TimerMode::Pomodoro { break_ms, .. } = mode else {
                    return Err(TimerRuntimeError::InvalidRecoveryState);
                };
                if duration_ms != break_ms {
                    return Err(TimerRuntimeError::InvalidRecoveryState);
                }
            }
            let resume_phase = recover_break_resume_phase(resume_phase)?;
            validate_work_checkpoint(
                mode,
                resume_phase,
                resume_total_work_ms,
                resume_interval_work_ms,
            )?;
            RuntimeState::Break(BreakRuntime {
                kind: break_kind,
                duration_ms,
                elapsed_ms,
                run_started_ms: now_ms,
                resume_work: WorkRuntime {
                    task_id,
                    mode,
                    phase: resume_phase,
                    total_work_ms: resume_total_work_ms,
                    interval_work_ms: resume_interval_work_ms,
                    run_started_ms: None,
                },
            })
        }
    };

    Ok((
        TimerEngine {
            runtime,
            committed_break_ms: checkpoint.committed_break_ms,
            last_observed_ms: Some(now_ms),
        },
        checkpoint.closed_work_seconds,
        checkpoint.closed_break_seconds,
    ))
}

fn recover_work_phase(state: TimerStateKind) -> Result<WorkPhase, TimerRuntimeError> {
    match state {
        TimerStateKind::Running => Ok(WorkPhase::Paused),
        TimerStateKind::Paused => Ok(WorkPhase::Paused),
        TimerStateKind::TimeUp => Ok(WorkPhase::TimeUp),
        TimerStateKind::OvertimeRunning => Ok(WorkPhase::OvertimePaused),
        TimerStateKind::OvertimePaused => Ok(WorkPhase::OvertimePaused),
        TimerStateKind::Idle | TimerStateKind::Break => {
            Err(TimerRuntimeError::InvalidRecoveryState)
        }
    }
}

fn recover_break_resume_phase(state: TimerStateKind) -> Result<WorkPhase, TimerRuntimeError> {
    match state {
        TimerStateKind::Paused => Ok(WorkPhase::Paused),
        TimerStateKind::OvertimePaused => Ok(WorkPhase::OvertimePaused),
        _ => Err(TimerRuntimeError::InvalidRecoveryState),
    }
}

fn validate_mode(mode: TimerMode) -> Result<(), TimerRuntimeError> {
    match mode {
        TimerMode::CountUp => Ok(()),
        TimerMode::EstCountdown { est_ms } if est_ms > 0 => Ok(()),
        TimerMode::Pomodoro { work_ms, break_ms } if work_ms > 0 && break_ms > 0 => Ok(()),
        _ => Err(TimerError::ZeroDuration.into()),
    }
}

fn validate_work_checkpoint(
    mode: TimerMode,
    phase: WorkPhase,
    total_work_ms: u64,
    interval_work_ms: u64,
) -> Result<(), TimerRuntimeError> {
    if interval_work_ms > total_work_ms {
        return Err(TimerRuntimeError::InvalidRecoveryState);
    }

    match mode {
        TimerMode::CountUp => {
            if matches!(
                phase,
                WorkPhase::TimeUp | WorkPhase::OvertimeRunning | WorkPhase::OvertimePaused
            ) {
                return Err(TimerRuntimeError::InvalidRecoveryState);
            }
        }
        TimerMode::EstCountdown { est_ms } => match phase {
            WorkPhase::Running | WorkPhase::Paused if interval_work_ms <= est_ms => {}
            WorkPhase::TimeUp if interval_work_ms == est_ms => {}
            WorkPhase::OvertimeRunning | WorkPhase::OvertimePaused
                if interval_work_ms >= est_ms => {}
            _ => return Err(TimerRuntimeError::InvalidRecoveryState),
        },
        TimerMode::Pomodoro { work_ms, .. } => {
            if !matches!(phase, WorkPhase::Running | WorkPhase::Paused)
                || interval_work_ms > work_ms
            {
                return Err(TimerRuntimeError::InvalidRecoveryState);
            }
        }
    }
    Ok(())
}

fn seconds(milliseconds: u64) -> u64 {
    milliseconds / 1_000
}

fn total_seconds(snapshot: &TimerSnapshot, kind: SessionKind) -> u64 {
    match kind {
        SessionKind::Work => seconds(snapshot.work_elapsed_ms),
        SessionKind::Break => seconds(snapshot.total_break_ms),
    }
}

fn open_duration_seconds_for(
    snapshot: &TimerSnapshot,
    kind: SessionKind,
    closed_work_seconds: u64,
    closed_break_seconds: u64,
) -> Result<u64, TimerRuntimeError> {
    let total = total_seconds(snapshot, kind);
    let closed = match kind {
        SessionKind::Work => closed_work_seconds,
        SessionKind::Break => closed_break_seconds,
    };
    total
        .checked_sub(closed)
        .ok_or(TimerRuntimeError::DurationAccountingUnderflow)
}

fn desired_binding(snapshot: &TimerSnapshot) -> Result<Option<SessionBinding>, TimerRuntimeError> {
    match snapshot.state {
        TimerStateKind::Idle => Ok(None),
        TimerStateKind::Break => Ok(Some(SessionBinding {
            id: SessionId::generate(),
            kind: SessionKind::Break,
            task_id: snapshot.task_id,
        })),
        _ => Ok(Some(SessionBinding {
            id: SessionId::generate(),
            kind: SessionKind::Work,
            task_id: Some(snapshot.task_id.ok_or(TimerRuntimeError::BindingMismatch)?),
        })),
    }
}

#[cfg(test)]
mod live_estimate_tests {
    use super::*;
    use crate::domain::ids::ListId;
    use crate::domain::lists::NewListInput;
    use crate::domain::model::PlanningLane;
    use crate::domain::tasks::NewTaskInput;
    use crate::persistence::lists::create_list;
    use crate::persistence::run_migrations;
    use crate::persistence::tasks::{create_task, get_task};

    const T0: &str = "2026-09-09T12:00:00Z";
    const T1: &str = "2026-09-09T12:01:00Z";
    const T5: &str = "2026-09-09T12:05:00Z";
    const T10: &str = "2026-09-09T12:10:00Z";

    fn fixture(est_seconds: Option<u32>) -> (Connection, ListId, TaskId) {
        let mut conn = Connection::open_in_memory().expect("open database");
        run_migrations(&mut conn).expect("migrate database");
        let list = create_list(
            &mut conn,
            NewListInput {
                title: "Work".into(),
                color: None,
                icon_asset: None,
            },
            T0,
        )
        .expect("create list");
        let task = create_task(
            &mut conn,
            NewTaskInput {
                list_id: list.id,
                title: "Live estimate".into(),
                manual_lane: PlanningLane::Today,
                est_seconds,
            },
            T0,
        )
        .expect("create task");
        (conn, list.id, task.id)
    }

    #[test]
    fn interval_history_tracks_pause_midnight_gap_and_recovery_without_fabrication() {
        use crate::persistence::session_intervals::interval_history;
        use crate::persistence::sessions::get_session;
        let (mut conn, _, task_id) = fixture(None);
        let mut runtime = TimerRuntime::new();
        let start = runtime
            .start_task(
                &mut conn,
                task_id,
                TimerMode::CountUp,
                0,
                "2026-09-10T23:59:50Z",
            )
            .unwrap();
        let id = start.open_session_id.unwrap();
        runtime
            .pause(&mut conn, 5_000, "2026-09-10T23:59:55Z")
            .unwrap();
        runtime
            .resume(&mut conn, 15_000, "2026-09-11T00:00:05Z")
            .unwrap();
        runtime
            .checkpoint(&mut conn, 20_000, "2026-09-11T00:00:10Z")
            .unwrap();
        // Five credited seconds across a sixty-second wall gap cannot be
        // assigned to a specific portion of that gap.
        runtime
            .checkpoint(&mut conn, 25_000, "2026-09-11T00:01:10Z")
            .unwrap();
        let saved = interval_history(&conn, &get_session(&conn, id).unwrap()).unwrap();
        assert_eq!(saved.unallocated_seconds, 5);
        assert_eq!(saved.intervals.iter().filter(|row| row.observed).count(), 2);
        assert_eq!(
            saved
                .intervals
                .iter()
                .map(|row| row.credited_seconds)
                .sum::<u64>(),
            15
        );
        let mut recovered = TimerRuntime::recover(&mut conn, 0, "2026-09-11T00:02:10Z").unwrap();
        assert_eq!(
            interval_history(&conn, &get_session(&conn, id).unwrap()).unwrap(),
            saved
        );
        recovered
            .resume(&mut conn, 0, "2026-09-11T00:02:10Z")
            .unwrap();
        let closed = recovered
            .skip_task(&mut conn, 1_000, "2026-09-11T00:02:11Z")
            .unwrap()
            .closed_session;
        let final_history = interval_history(&conn, &closed).unwrap();
        assert_eq!(closed.duration_seconds, 16);
        assert_eq!(final_history.unallocated_seconds, 5);
        assert_eq!(
            final_history
                .intervals
                .iter()
                .filter(|row| row.observed)
                .count(),
            3
        );
        assert_eq!(
            final_history
                .intervals
                .iter()
                .map(|row| row.credited_seconds)
                .sum::<u64>(),
            16
        );
        assert_eq!(final_history.original_source, "focus");
    }

    #[test]
    fn short_sessions_preserve_exact_integer_credit() {
        use crate::persistence::session_intervals::interval_history;
        for duration in [0u64, 1, 59, 60] {
            let (mut conn, _, task_id) = fixture(None);
            let mut runtime = TimerRuntime::new();
            runtime
                .start_task(&mut conn, task_id, TimerMode::CountUp, 0, T0)
                .unwrap();
            let end = (DateTime::parse_from_rfc3339(T0).unwrap()
                + chrono::Duration::seconds(duration as i64))
            .to_rfc3339();
            let closed = runtime
                .skip_task(&mut conn, duration * 1000, &end)
                .unwrap()
                .closed_session;
            let history = interval_history(&conn, &closed).unwrap();
            assert_eq!(closed.duration_seconds, duration);
            assert_eq!(history.unallocated_seconds, 0);
            assert_eq!(
                history
                    .intervals
                    .iter()
                    .map(|row| row.credited_seconds)
                    .sum::<u64>(),
                duration
            );
            assert_eq!(history.intervals.is_empty(), duration == 0);
        }
    }

    #[test]
    fn active_break_plan_remains_stable_after_durable_runtime_recovery() {
        let (mut conn, _, task_id) = fixture(Some(1_200));
        let mut runtime = TimerRuntime::new();
        runtime
            .start_task(&mut conn, task_id, TimerMode::CountUp, 0, T0)
            .unwrap();
        let started = runtime
            .start_manual_break(&mut conn, 600_000, 60_000, T1)
            .unwrap();
        assert_eq!(started.timer.break_planned_ms, Some(600_000));

        let checkpoint = runtime.checkpoint(&mut conn, 300_000, T5).unwrap();
        assert_eq!(checkpoint.timer.state, TimerStateKind::Break);
        assert_eq!(checkpoint.timer.break_remaining_ms, Some(360_000));
        assert_eq!(checkpoint.timer.break_planned_ms, Some(600_000));
        let open_session_id = checkpoint.open_session_id;

        let recovered = TimerRuntime::recover(&mut conn, 300_000, T5).unwrap();
        let snapshot = recovered.snapshot(300_000).unwrap();
        assert_eq!(snapshot.open_session_id, open_session_id);
        assert_eq!(snapshot.timer.state, TimerStateKind::Break);
        assert_eq!(snapshot.timer.break_planned_ms, Some(600_000));
        assert_eq!(snapshot.timer.break_remaining_ms, Some(360_000));
        assert_eq!(snapshot.timer.total_break_ms, 240_000);
        assert_eq!(get_task(&conn, task_id).unwrap().est_seconds, Some(1_200));
    }

    #[test]
    fn paused_count_up_rebase_to_estimate_preserves_session_and_recovers() {
        let (mut conn, list_id, task_id) = fixture(None);
        let mut runtime = TimerRuntime::new();
        runtime
            .start_task(&mut conn, task_id, TimerMode::CountUp, 0, T0)
            .unwrap();
        runtime.pause(&mut conn, 600_000, T10).unwrap();
        let session_id = runtime.open_session_id().unwrap();

        let edited = runtime
            .set_estimate_while_paused(
                &mut conn,
                LiveEstimateEditInput {
                    expected_task_id: task_id,
                    expected_list_id: list_id,
                    expected_est_seconds: None,
                    est_seconds: Some(1_200),
                },
                600_000,
                T10,
            )
            .unwrap();
        assert_eq!(edited.task.est_seconds, Some(1_200));
        assert_eq!(edited.runtime.open_session_id, Some(session_id));
        assert_eq!(edited.runtime.timer.state, TimerStateKind::Paused);
        assert_eq!(
            edited.runtime.timer.mode,
            Some(TimerMode::EstCountdown { est_ms: 1_200_000 })
        );
        assert_eq!(edited.runtime.timer.work_elapsed_ms, 600_000);
        assert_eq!(edited.runtime.timer.countdown_remaining_ms, Some(600_000));

        let recovered = TimerRuntime::recover(&mut conn, 600_000, T10).unwrap();
        let snapshot = recovered.snapshot(600_000).unwrap();
        assert_eq!(snapshot.open_session_id, Some(session_id));
        assert_eq!(snapshot.timer.state, TimerStateKind::Paused);
        assert_eq!(
            snapshot.timer.mode,
            Some(TimerMode::EstCountdown { est_ms: 1_200_000 })
        );
        assert_eq!(snapshot.timer.work_elapsed_ms, 600_000);
    }

    #[test]
    fn paused_estimate_round_trip_preserves_work_and_session_across_recovery() {
        let (mut conn, list_id, task_id) = fixture(Some(90));
        let mut runtime = TimerRuntime::new();
        let started = runtime
            .start_task(
                &mut conn,
                task_id,
                TimerMode::EstCountdown { est_ms: 90_000 },
                0,
                T0,
            )
            .unwrap();
        runtime
            .pause(&mut conn, 72_000, "2026-09-09T12:01:12Z")
            .unwrap();
        for (old, new, state, remaining, overtime, wall) in [
            (90, 60, TimerStateKind::OvertimePaused, 0, 12_000, T5),
            (60, 90, TimerStateKind::Paused, 18_000, 0, T10),
        ] {
            let edited = runtime
                .set_estimate_while_paused(
                    &mut conn,
                    LiveEstimateEditInput {
                        expected_task_id: task_id,
                        expected_list_id: list_id,
                        expected_est_seconds: Some(old),
                        est_seconds: Some(new),
                    },
                    72_000,
                    wall,
                )
                .unwrap();
            assert_eq!(edited.runtime.timer.state, state);
            assert_eq!(edited.runtime.timer.work_elapsed_ms, 72_000);
            assert_eq!(edited.runtime.timer.countdown_remaining_ms, Some(remaining));
            assert_eq!(edited.runtime.timer.overtime_ms, overtime);
            assert_eq!(edited.runtime.open_session_id, started.open_session_id);
            assert_eq!(get_task(&conn, task_id).unwrap().est_seconds, Some(new));
            runtime = TimerRuntime::recover(&mut conn, 0, wall).unwrap();
            assert_eq!(runtime.snapshot(72_000).unwrap(), edited.runtime);
        }
    }

    #[test]
    fn legacy_time_up_validates_the_old_limit_then_recovers_paused_at_saved_credit() {
        let (_, _, task_id) = fixture(None);
        for (saved, interval) in [(60_000, 60_000), (72_000, 60_000), (72_000, 59_999)] {
            let checkpoint = DurableTimerCheckpoint {
                version: 1,
                closed_work_seconds: 0,
                closed_break_seconds: 0,
                committed_break_ms: 0,
                state: DurableTimerState::Work {
                    task_id,
                    mode: TimerMode::EstCountdown { est_ms: 60_000 },
                    phase: TimerStateKind::TimeUp,
                    total_work_ms: saved,
                    interval_work_ms: interval,
                },
            };
            let restored = restore_engine(checkpoint, 0);
            if interval != 60_000 {
                assert!(matches!(
                    restored,
                    Err(TimerRuntimeError::InvalidRecoveryState)
                ));
                continue;
            }
            let (mut engine, _, _) = restored.unwrap();
            let paused = engine.snapshot(90_000).unwrap();
            assert_eq!(paused.state, TimerStateKind::OvertimePaused);
            assert_eq!(paused.work_elapsed_ms, saved);
            assert_eq!(paused.overtime_ms, saved - 60_000);
            engine.resume(90_000).unwrap();
            assert_eq!(
                engine.advance(91_000).unwrap().work_elapsed_ms,
                saved + 1_000
            );
        }
    }

    #[test]
    fn paused_pomodoro_estimate_edit_preserves_pomodoro_precedence() {
        let (mut conn, list_id, task_id) = fixture(Some(1_800));
        let mode = TimerMode::Pomodoro {
            work_ms: 1_500_000,
            break_ms: 300_000,
        };
        let mut runtime = TimerRuntime::new();
        runtime.start_task(&mut conn, task_id, mode, 0, T0).unwrap();
        runtime.pause(&mut conn, 300_000, T5).unwrap();

        let edited = runtime
            .set_estimate_while_paused(
                &mut conn,
                LiveEstimateEditInput {
                    expected_task_id: task_id,
                    expected_list_id: list_id,
                    expected_est_seconds: Some(1_800),
                    est_seconds: Some(3_600),
                },
                300_000,
                T5,
            )
            .unwrap();
        assert_eq!(edited.task.est_seconds, Some(3_600));
        assert_eq!(edited.runtime.timer.mode, Some(mode));
        assert_eq!(edited.runtime.timer.state, TimerStateKind::Paused);
        assert_eq!(edited.runtime.timer.countdown_remaining_ms, Some(1_200_000));
    }

    #[test]
    fn running_live_estimate_edit_is_rejected_without_write() {
        let (mut conn, list_id, task_id) = fixture(Some(600));
        let mut runtime = TimerRuntime::new();
        runtime
            .start_task(
                &mut conn,
                task_id,
                TimerMode::EstCountdown { est_ms: 600_000 },
                0,
                T0,
            )
            .unwrap();

        let result = runtime.set_estimate_while_paused(
            &mut conn,
            LiveEstimateEditInput {
                expected_task_id: task_id,
                expected_list_id: list_id,
                expected_est_seconds: Some(600),
                est_seconds: Some(1_200),
            },
            60_000,
            T1,
        );
        assert!(matches!(
            result,
            Err(LiveEstimateEditError::NotPaused(TimerStateKind::Running))
        ));
        assert_eq!(get_task(&conn, task_id).unwrap().est_seconds, Some(600));
    }

    #[test]
    fn checkpoint_failure_rolls_back_estimate_and_runtime_candidate() {
        let (mut conn, list_id, task_id) = fixture(None);
        let mut runtime = TimerRuntime::new();
        runtime
            .start_task(&mut conn, task_id, TimerMode::CountUp, 0, T0)
            .unwrap();
        runtime.pause(&mut conn, 300_000, T5).unwrap();
        let before = runtime.snapshot(300_000).unwrap();
        conn.execute_batch(
            "CREATE TRIGGER fail_estimate_checkpoint
             BEFORE UPDATE ON timer_runtime_checkpoint
             BEGIN
                 SELECT RAISE(ABORT, 'forced EST checkpoint failure');
             END;",
        )
        .unwrap();

        let result = runtime.set_estimate_while_paused(
            &mut conn,
            LiveEstimateEditInput {
                expected_task_id: task_id,
                expected_list_id: list_id,
                expected_est_seconds: None,
                est_seconds: Some(900),
            },
            300_000,
            T5,
        );
        assert!(matches!(result, Err(LiveEstimateEditError::Sqlite(_))));
        assert_eq!(get_task(&conn, task_id).unwrap().est_seconds, None);
        assert_eq!(runtime.snapshot(300_000).unwrap(), before);
    }
}
