//! Read-only common task history basis for P0b/P8.
use crate::domain::ids::TaskId;
use crate::domain::sessions::{SessionKind, SessionRecord};
use crate::persistence::session_intervals::{interval_history, SessionIntervalHistory};
use crate::persistence::sessions::{sessions_for_task, SessionStoreError};
use crate::persistence::task_metadata::{task_time_taken_seconds, TaskMetadataError};
use crate::persistence::time_adjustments::{adjustments_for_task, TimeAdjustment};
use rusqlite::Connection;

#[derive(Debug)]
pub struct TaskHistorySession {
    pub session: SessionRecord,
    pub intervals: SessionIntervalHistory,
}
#[derive(Debug)]
pub struct TaskTimeHistory {
    pub task_id: TaskId,
    /// Lifetime credited work plus signed balance; includes durable open work.
    pub time_taken_seconds: u64,
    pub sessions: Vec<TaskHistorySession>,
    pub adjustments: Vec<TimeAdjustment>,
}

#[derive(Debug)]
pub enum TaskTimeHistoryError {
    Sqlite(rusqlite::Error),
    Sessions(SessionStoreError),
    Metadata(TaskMetadataError),
}
impl From<rusqlite::Error> for TaskTimeHistoryError {
    fn from(value: rusqlite::Error) -> Self {
        Self::Sqlite(value)
    }
}
impl From<SessionStoreError> for TaskTimeHistoryError {
    fn from(value: SessionStoreError) -> Self {
        Self::Sessions(value)
    }
}
impl From<TaskMetadataError> for TaskTimeHistoryError {
    fn from(value: TaskMetadataError) -> Self {
        Self::Metadata(value)
    }
}
impl std::fmt::Display for TaskTimeHistoryError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Sqlite(error) => write!(formatter, "{error}"),
            Self::Sessions(error) => write!(formatter, "{error}"),
            Self::Metadata(error) => write!(formatter, "{error}"),
        }
    }
}
impl std::error::Error for TaskTimeHistoryError {}

pub fn task_time_history(
    conn: &Connection,
    task_id: TaskId,
) -> Result<TaskTimeHistory, TaskTimeHistoryError> {
    let tx = conn.unchecked_transaction()?;
    let time_taken_seconds = task_time_taken_seconds(&tx, task_id)?;
    let adjustments = adjustments_for_task(&tx, task_id)?;
    let mut sessions = Vec::new();
    for session in sessions_for_task(&tx, task_id)? {
        // Keep the open binding visible for protection, but omit zero-credit
        // closed receipts from actual work history. Breaks are not task work.
        if session.kind != SessionKind::Work
            || (!session.is_open() && session.duration_seconds == 0)
        {
            continue;
        }
        let intervals = interval_history(&tx, &session)?;
        sessions.push(TaskHistorySession { session, intervals });
    }
    tx.commit()?;
    Ok(TaskTimeHistory {
        task_id,
        time_taken_seconds,
        sessions,
        adjustments,
    })
}
