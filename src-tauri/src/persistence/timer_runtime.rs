use crate::domain::ids::{SessionId, TaskId};
use crate::domain::sessions::{SessionKind, SessionRecord};
use crate::focus_entry::{FocusEntryError, FocusQueueAdmission};
use crate::persistence::session_intervals::{checkpoint_elapsed_total, record_runtime_interval};
use crate::persistence::sessions::{get_open_session, get_session, SessionStoreError};
use crate::persistence::sleep_accounting::{
    policy_token, resolve_task_sleep_accounting_policy, session_sleep_accounting_policy,
    SleepAccountingStoreError,
};
use chrono::DateTime;
use rusqlite::{params, Connection, OptionalExtension, Transaction, TransactionBehavior};
use std::fmt::{Display, Formatter};

// Only standalone rests require a new shape. Keep existing work and resumable breaks readable.
pub(crate) const WORK_CHECKPOINT_VERSION: u32 = 1;
pub(crate) const REST_CHECKPOINT_VERSION: u32 = 2;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RuntimeCheckpointRecord {
    pub session_id: SessionId,
    pub payload_json: String,
    pub updated_at: String,
}

#[derive(Debug)]
pub enum TimerRuntimeStoreError {
    Session(SessionStoreError),
    SleepAccounting(SleepAccountingStoreError),
    QueueAdmission(FocusEntryError),
    MissingCheckpoint,
    UnexpectedCheckpoint(SessionId),
    CheckpointBindingMismatch {
        expected: SessionId,
        actual: SessionId,
    },
}

impl Display for TimerRuntimeStoreError {
    fn fmt(&self, formatter: &mut Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Session(error) => Display::fmt(error, formatter),
            Self::SleepAccounting(error) => Display::fmt(error, formatter),
            Self::QueueAdmission(error) => Display::fmt(error, formatter),
            Self::MissingCheckpoint => {
                formatter.write_str("open timer session has no durable runtime checkpoint")
            }
            Self::UnexpectedCheckpoint(id) => write!(
                formatter,
                "durable runtime checkpoint exists without the expected open session: {id}"
            ),
            Self::CheckpointBindingMismatch { expected, actual } => write!(
                formatter,
                "durable runtime checkpoint is bound to {actual} instead of open session {expected}"
            ),
        }
    }
}

impl std::error::Error for TimerRuntimeStoreError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Session(error) => Some(error),
            Self::SleepAccounting(error) => Some(error),
            Self::QueueAdmission(error) => Some(error),
            _ => None,
        }
    }
}

impl From<SessionStoreError> for TimerRuntimeStoreError {
    fn from(value: SessionStoreError) -> Self {
        Self::Session(value)
    }
}

impl From<SleepAccountingStoreError> for TimerRuntimeStoreError {
    fn from(value: SleepAccountingStoreError) -> Self {
        Self::SleepAccounting(value)
    }
}

impl From<rusqlite::Error> for TimerRuntimeStoreError {
    fn from(value: rusqlite::Error) -> Self {
        Self::Session(SessionStoreError::Sqlite(value))
    }
}

fn validate_mutation_timestamp(value: &str) -> Result<(), TimerRuntimeStoreError> {
    DateTime::parse_from_rfc3339(value)
        .map(|_| ())
        .map_err(|_| SessionStoreError::InvalidMutationTimestamp.into())
}

fn parsed_stored_timestamp(
    value: &str,
) -> Result<DateTime<chrono::FixedOffset>, TimerRuntimeStoreError> {
    DateTime::parse_from_rfc3339(value)
        .map_err(|_| SessionStoreError::CorruptStoredTimestamp(value.to_owned()).into())
}

fn ensure_not_before_start(started_at: &str, now: &str) -> Result<(), TimerRuntimeStoreError> {
    let started = parsed_stored_timestamp(started_at)?;
    let now = DateTime::parse_from_rfc3339(now).map_err(|_| {
        TimerRuntimeStoreError::Session(SessionStoreError::InvalidMutationTimestamp)
    })?;
    if now < started {
        return Err(SessionStoreError::EndBeforeStart.into());
    }
    Ok(())
}

fn ensure_not_before_previous_update(
    updated_at: &str,
    now: &str,
) -> Result<(), TimerRuntimeStoreError> {
    let previous = parsed_stored_timestamp(updated_at)?;
    let now = DateTime::parse_from_rfc3339(now).map_err(|_| {
        TimerRuntimeStoreError::Session(SessionStoreError::InvalidMutationTimestamp)
    })?;
    if now < previous {
        return Err(SessionStoreError::TimestampBeforePreviousUpdate.into());
    }
    Ok(())
}

fn duration_for_sql(value: u64) -> Result<i64, TimerRuntimeStoreError> {
    i64::try_from(value)
        .map_err(|_| TimerRuntimeStoreError::Session(SessionStoreError::DurationOverflow))
}

fn validate_focus_task(conn: &Connection, task_id: TaskId) -> Result<(), TimerRuntimeStoreError> {
    let state: Option<(Option<String>, Option<String>, Option<String>)> = conn
        .query_row(
            "SELECT tasks.completed_at, tasks.archived_at, lists.archived_at
             FROM tasks
             JOIN lists ON lists.id = tasks.list_id
             WHERE tasks.id = ?1",
            [task_id.to_string()],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .optional()?;

    match state {
        None => Err(SessionStoreError::TaskNotFound(task_id).into()),
        Some((None, None, None)) => Ok(()),
        Some(_) => Err(SessionStoreError::TaskNotActive(task_id).into()),
    }
}

fn checkpoint_session_id(conn: &Connection) -> Result<Option<SessionId>, TimerRuntimeStoreError> {
    let raw: Option<String> = conn
        .query_row(
            "SELECT session_id FROM timer_runtime_checkpoint WHERE singleton = 1",
            [],
            |row| row.get(0),
        )
        .optional()?;

    raw.map(|value| {
        SessionId::parse_str(&value).map_err(|_| {
            TimerRuntimeStoreError::Session(SessionStoreError::CorruptIdentity {
                field: "timer_runtime_checkpoint.session_id",
                value,
            })
        })
    })
    .transpose()
}

fn ensure_checkpoint_binding(
    conn: &Connection,
    expected: SessionId,
) -> Result<(), TimerRuntimeStoreError> {
    match checkpoint_session_id(conn)? {
        None => Err(TimerRuntimeStoreError::MissingCheckpoint),
        Some(actual) if actual == expected => Ok(()),
        Some(actual) => Err(TimerRuntimeStoreError::CheckpointBindingMismatch { expected, actual }),
    }
}

fn upsert_checkpoint(
    conn: &Connection,
    session_id: SessionId,
    payload_json: &str,
    updated_at: &str,
) -> Result<(), TimerRuntimeStoreError> {
    conn.execute(
        "INSERT INTO timer_runtime_checkpoint (singleton, session_id, payload_json, updated_at)
         VALUES (1, ?1, ?2, ?3)
         ON CONFLICT(singleton) DO UPDATE SET
             session_id = excluded.session_id,
             payload_json = excluded.payload_json,
             updated_at = excluded.updated_at",
        params![session_id.to_string(), payload_json, updated_at],
    )?;
    Ok(())
}

pub fn load_runtime_checkpoint(
    conn: &Connection,
) -> Result<Option<RuntimeCheckpointRecord>, TimerRuntimeStoreError> {
    let raw: Option<(String, String, String)> = conn
        .query_row(
            "SELECT session_id, payload_json, updated_at
             FROM timer_runtime_checkpoint
             WHERE singleton = 1",
            [],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .optional()?;

    let Some((session_id, payload_json, updated_at)) = raw else {
        return Ok(None);
    };
    let parsed_id = SessionId::parse_str(&session_id).map_err(|_| {
        TimerRuntimeStoreError::Session(SessionStoreError::CorruptIdentity {
            field: "timer_runtime_checkpoint.session_id",
            value: session_id,
        })
    })?;
    parsed_stored_timestamp(&updated_at)?;

    Ok(Some(RuntimeCheckpointRecord {
        session_id: parsed_id,
        payload_json,
        updated_at,
    }))
}

pub fn open_focus_work_session_with_checkpoint(
    conn: &mut Connection,
    task_id: TaskId,
    started_at: &str,
    payload_json: &str,
) -> Result<SessionRecord, TimerRuntimeStoreError> {
    open_focus_work_session_with_admission(conn, task_id, started_at, payload_json, None)
}

// This check runs after acquisition of the SQLite write reservation. The
// semantic timer sample predates that lock; also require eligibility at the
// session's actual persisted start so a lock wait cannot backdate new work.
fn validate_queue_admission(
    conn: &Connection,
    task_id: TaskId,
    excluded: Option<TaskId>,
    started_at: &str,
    admission: Option<&FocusQueueAdmission>,
) -> Result<(), TimerRuntimeStoreError> {
    if !crate::habit_focus::admits(conn, task_id, admission.is_some(), jiff::Timestamp::now())? {
        return Err(TimerRuntimeStoreError::QueueAdmission(
            crate::focus_entry::FocusEntryError::QueueChanged,
        ));
    }
    if let Some(admission) = admission {
        let start = started_at
            .parse::<jiff::Timestamp>()
            .map_err(|_| SessionStoreError::InvalidMutationTimestamp)?;
        admission
            .validate_at(conn, task_id, excluded, jiff::Timestamp::now(), start)
            .map_err(TimerRuntimeStoreError::QueueAdmission)?;
    }
    Ok(())
}

pub(crate) fn open_focus_work_session_with_admission(
    conn: &mut Connection,
    task_id: TaskId,
    started_at: &str,
    payload_json: &str,
    admission: Option<&FocusQueueAdmission>,
) -> Result<SessionRecord, TimerRuntimeStoreError> {
    validate_mutation_timestamp(started_at)?;
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;

    if let Some(id) = checkpoint_session_id(&tx)? {
        return Err(TimerRuntimeStoreError::UnexpectedCheckpoint(id));
    }
    if let Some(existing) = get_open_session(&tx)? {
        return Err(SessionStoreError::OpenSessionExists(existing.id).into());
    }
    validate_queue_admission(&tx, task_id, None, started_at, admission)?;
    validate_focus_task(&tx, task_id)?;
    let sleep_policy = resolve_task_sleep_accounting_policy(&tx, task_id)?;

    let id = SessionId::generate();
    tx.execute(
        "INSERT INTO sessions (
            id, task_id, kind, started_at, ended_at, duration_seconds,
            source, sleep_accounting_policy, created_at, updated_at
         ) VALUES (?1, ?2, 'work', ?3, NULL, 0, 'focus', ?4, ?3, ?3)",
        params![
            id.to_string(),
            task_id.to_string(),
            started_at,
            policy_token(sleep_policy)
        ],
    )?;
    upsert_checkpoint(&tx, id, payload_json, started_at)?;

    let created = get_session(&tx, id)?;
    tx.commit()?;
    Ok(created)
}

pub(crate) fn open_rest_with_checkpoint(
    conn: &mut Connection,
    completed_task_id: TaskId,
    started_at: &str,
    payload_json: &str,
) -> Result<SessionRecord, TimerRuntimeStoreError> {
    validate_mutation_timestamp(started_at)?;
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    if let Some(id) = checkpoint_session_id(&tx)? {
        return Err(TimerRuntimeStoreError::UnexpectedCheckpoint(id));
    }
    if let Some(existing) = get_open_session(&tx)? {
        return Err(SessionStoreError::OpenSessionExists(existing.id).into());
    }
    let id = SessionId::generate();
    let inserted = tx.execute(
        "INSERT INTO sessions (id, task_id, break_list_id, kind, started_at, ended_at, duration_seconds, source, sleep_accounting_policy, created_at, updated_at)
         SELECT ?1, NULL, list_id, 'break', ?2, NULL, 0, 'focus', 'exclude', ?2, ?2
         FROM tasks WHERE id = ?3 AND completed_at IS NOT NULL",
        params![id.to_string(), started_at, completed_task_id.to_string()],
    )?;
    if inserted != 1 {
        return Err(SessionStoreError::TaskNotFound(completed_task_id).into());
    }
    upsert_checkpoint(&tx, id, payload_json, started_at)?;
    let created = get_session(&tx, id)?;
    tx.commit()?;
    Ok(created)
}

pub fn checkpoint_open_session_with_runtime(
    conn: &mut Connection,
    id: SessionId,
    duration_seconds: u64,
    now: &str,
    payload_json: &str,
) -> Result<SessionRecord, TimerRuntimeStoreError> {
    validate_mutation_timestamp(now)?;
    let duration_sql = duration_for_sql(duration_seconds)?;
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    ensure_checkpoint_binding(&tx, id)?;

    let current = get_session(&tx, id)?;
    if !current.is_open() {
        return Err(SessionStoreError::AlreadyClosed(id).into());
    }
    ensure_not_before_start(&current.started_at, now)?;
    ensure_not_before_previous_update(&current.updated_at, now)?;
    if duration_seconds < current.duration_seconds {
        return Err(SessionStoreError::DurationDecreased {
            stored_seconds: current.duration_seconds,
            attempted_seconds: duration_seconds,
        }
        .into());
    }

    record_runtime_interval(
        &tx,
        &current,
        duration_seconds,
        checkpoint_elapsed_total(payload_json, current.kind),
        now,
    )?;
    let changed = tx.execute(
        "UPDATE sessions
         SET duration_seconds = ?1, updated_at = ?2
         WHERE id = ?3 AND ended_at IS NULL",
        params![duration_sql, now, id.to_string()],
    )?;
    if changed != 1 {
        return Err(SessionStoreError::AlreadyClosed(id).into());
    }
    upsert_checkpoint(&tx, id, payload_json, now)?;

    let updated = get_session(&tx, id)?;
    tx.commit()?;
    Ok(updated)
}

// Preserve explicit current session credit, next identity and atomic checkpoint inputs.
#[allow(clippy::too_many_arguments)]
pub fn replace_open_focus_session_with_checkpoint(
    conn: &mut Connection,
    current_id: SessionId,
    current_duration_seconds: u64,
    current_total_ms: u64,
    next_kind: SessionKind,
    next_task_id: Option<TaskId>,
    transitioned_at: &str,
    payload_json: &str,
) -> Result<(SessionRecord, SessionRecord), TimerRuntimeStoreError> {
    replace_open_focus_session_with_admission(
        conn,
        current_id,
        current_duration_seconds,
        current_total_ms,
        next_kind,
        next_task_id,
        transitioned_at,
        payload_json,
        None,
    )
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn replace_open_focus_session_with_admission(
    conn: &mut Connection,
    current_id: SessionId,
    current_duration_seconds: u64,
    current_total_ms: u64,
    next_kind: SessionKind,
    next_task_id: Option<TaskId>,
    transitioned_at: &str,
    payload_json: &str,
    admission: Option<&FocusQueueAdmission>,
) -> Result<(SessionRecord, SessionRecord), TimerRuntimeStoreError> {
    validate_mutation_timestamp(transitioned_at)?;
    if next_kind == SessionKind::Work && next_task_id.is_none() {
        return Err(SessionStoreError::InvalidSessionShape.into());
    }
    let duration_sql = duration_for_sql(current_duration_seconds)?;
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    ensure_checkpoint_binding(&tx, current_id)?;

    let current = get_session(&tx, current_id)?;
    if !current.is_open() {
        return Err(SessionStoreError::AlreadyClosed(current_id).into());
    }
    ensure_not_before_start(&current.started_at, transitioned_at)?;
    ensure_not_before_previous_update(&current.updated_at, transitioned_at)?;
    if current_duration_seconds < current.duration_seconds {
        return Err(SessionStoreError::DurationDecreased {
            stored_seconds: current.duration_seconds,
            attempted_seconds: current_duration_seconds,
        }
        .into());
    }
    if admission.is_some() && (next_kind != SessionKind::Work || next_task_id.is_none()) {
        return Err(SessionStoreError::InvalidSessionShape.into());
    }
    if let Some(task_id) = next_task_id {
        validate_queue_admission(&tx, task_id, current.task_id, transitioned_at, admission)?;
        validate_focus_task(&tx, task_id)?;
    }

    let current_sleep_policy = session_sleep_accounting_policy(&tx, current_id)?;
    let next_sleep_policy = if current.kind == SessionKind::Work
        && next_kind == SessionKind::Work
        && current.task_id != next_task_id
    {
        let task_id = next_task_id.ok_or(SessionStoreError::InvalidSessionShape)?;
        resolve_task_sleep_accounting_policy(&tx, task_id)?
    } else {
        current_sleep_policy
    };

    record_runtime_interval(
        &tx,
        &current,
        current_duration_seconds,
        Some(current_total_ms),
        transitioned_at,
    )?;
    let changed = tx.execute(
        "UPDATE sessions
         SET ended_at = ?1, duration_seconds = ?2, updated_at = ?1
         WHERE id = ?3 AND ended_at IS NULL",
        params![transitioned_at, duration_sql, current_id.to_string()],
    )?;
    if changed != 1 {
        return Err(SessionStoreError::AlreadyClosed(current_id).into());
    }

    let next_id = SessionId::generate();
    tx.execute(
        "INSERT INTO sessions (
            id, task_id, kind, started_at, ended_at, duration_seconds,
            source, sleep_accounting_policy, created_at, updated_at
         ) VALUES (?1, ?2, ?3, ?4, NULL, 0, 'focus', ?5, ?4, ?4)",
        params![
            next_id.to_string(),
            next_task_id.map(|value| value.to_string()),
            next_kind.as_str(),
            transitioned_at,
            policy_token(next_sleep_policy)
        ],
    )?;
    upsert_checkpoint(&tx, next_id, payload_json, transitioned_at)?;

    let closed = get_session(&tx, current_id)?;
    let opened = get_session(&tx, next_id)?;
    tx.commit()?;
    Ok((closed, opened))
}

pub(crate) fn close_session_and_clear_runtime_in_transaction(
    tx: &Transaction<'_>,
    id: SessionId,
    duration_seconds: u64,
    total_ms: u64,
    ended_at: &str,
) -> Result<SessionRecord, TimerRuntimeStoreError> {
    validate_mutation_timestamp(ended_at)?;
    let duration_sql = duration_for_sql(duration_seconds)?;
    ensure_checkpoint_binding(tx, id)?;

    let current = get_session(tx, id)?;
    if !current.is_open() {
        return Err(SessionStoreError::AlreadyClosed(id).into());
    }
    ensure_not_before_start(&current.started_at, ended_at)?;
    ensure_not_before_previous_update(&current.updated_at, ended_at)?;
    if duration_seconds < current.duration_seconds {
        return Err(SessionStoreError::DurationDecreased {
            stored_seconds: current.duration_seconds,
            attempted_seconds: duration_seconds,
        }
        .into());
    }

    record_runtime_interval(tx, &current, duration_seconds, Some(total_ms), ended_at)?;
    let changed = tx.execute(
        "UPDATE sessions
         SET ended_at = ?1, duration_seconds = ?2, updated_at = ?1
         WHERE id = ?3 AND ended_at IS NULL",
        params![ended_at, duration_sql, id.to_string()],
    )?;
    if changed != 1 {
        return Err(SessionStoreError::AlreadyClosed(id).into());
    }
    let deleted = tx.execute(
        "DELETE FROM timer_runtime_checkpoint WHERE singleton = 1 AND session_id = ?1",
        [id.to_string()],
    )?;
    if deleted != 1 {
        return Err(TimerRuntimeStoreError::MissingCheckpoint);
    }

    get_session(tx, id).map_err(TimerRuntimeStoreError::from)
}

pub fn close_session_and_clear_runtime(
    conn: &mut Connection,
    id: SessionId,
    duration_seconds: u64,
    total_ms: u64,
    ended_at: &str,
) -> Result<SessionRecord, TimerRuntimeStoreError> {
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let closed = close_session_and_clear_runtime_in_transaction(
        &tx,
        id,
        duration_seconds,
        total_ms,
        ended_at,
    )?;
    tx.commit()?;
    Ok(closed)
}
