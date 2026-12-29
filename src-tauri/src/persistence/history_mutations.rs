//! Admission for user-authored history writes. All validation happens in the
//! same immediate transaction as the existing session and adjustment writers.
use crate::domain::ids::{SessionId, TaskId};
use crate::domain::sessions::SessionRecord;
use crate::persistence::session_intervals::{interval_history, SessionIntervalHistory};
use crate::persistence::sessions::{
    create_manual_work_session_in_transaction, edit_closed_session_in_transaction, get_session,
    SessionStoreError,
};
use chrono::{DateTime, FixedOffset};
use rusqlite::{Connection, TransactionBehavior};

#[derive(Debug)]
pub enum HistoryMutationError {
    Store(SessionStoreError),
    InvalidDuration,
    Overlap {
        session_id: SessionId,
        uncertain: bool,
    },
    ReplaceUncertain(SessionId),
}
impl std::fmt::Display for HistoryMutationError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Store(error) => write!(f, "{error}"),
            Self::InvalidDuration => f.write_str("Enter a positive duration matching the start and end instants."),
            Self::Overlap { session_id, uncertain: true } => write!(f, "The interval intersects uncertain or active history ({session_id}). Review the existing session first."),
            Self::Overlap { session_id, uncertain: false } => write!(f, "The interval overlaps recorded work or break ({session_id})."),
            Self::ReplaceUncertain(id) => write!(f, "Session {id} has uncertain historical allocation. Explicitly confirm replacing it with one continuous interval."),
        }
    }
}
impl std::error::Error for HistoryMutationError {}
impl From<SessionStoreError> for HistoryMutationError {
    fn from(error: SessionStoreError) -> Self {
        Self::Store(error)
    }
}
impl From<rusqlite::Error> for HistoryMutationError {
    fn from(error: rusqlite::Error) -> Self {
        Self::Store(SessionStoreError::Sqlite(error))
    }
}

type Instant = DateTime<FixedOffset>;

fn input_bounds(
    start: &str,
    end: &str,
    seconds: u64,
) -> Result<(Instant, Instant), HistoryMutationError> {
    let start = DateTime::parse_from_rfc3339(start)
        .map_err(|_| SessionStoreError::InvalidSessionTimestamp("started_at"))?;
    let end = DateTime::parse_from_rfc3339(end)
        .map_err(|_| SessionStoreError::InvalidSessionTimestamp("ended_at"))?;
    if end <= start
        || seconds == 0
        || u64::try_from((end - start).num_seconds()).ok() != Some(seconds)
    {
        return Err(HistoryMutationError::InvalidDuration);
    }
    Ok((start, end))
}
fn stored(value: &str) -> Result<Instant, HistoryMutationError> {
    DateTime::parse_from_rfc3339(value)
        .map_err(|_| SessionStoreError::CorruptStoredTimestamp(value.to_owned()).into())
}
fn overlaps(a: Instant, b: Instant, c: Instant, d: Instant) -> bool {
    a < d && c < b
}
pub(crate) fn uncertain_allocation(history: &SessionIntervalHistory) -> bool {
    history.unallocated_seconds > 0
        || history.intervals.iter().any(|span| {
            !span.observed && (span.credited_seconds > 0 || span.elapsed_ms.unwrap_or(0) > 0)
        })
}

pub(crate) fn requires_continuous_replacement(
    session: &SessionRecord,
    history: &SessionIntervalHistory,
) -> Result<bool, HistoryMutationError> {
    let observed_ms: u64 = history
        .intervals
        .iter()
        .filter(|span| span.observed)
        .try_fold(0u64, |total, span| {
            total.checked_add(span.elapsed_ms.unwrap_or(0))
        })
        .ok_or(SessionStoreError::DurationOverflow)?;
    let previous_start = stored(&session.started_at)?;
    let envelope_ms = session
        .ended_at
        .as_deref()
        .map(stored)
        .transpose()?
        .and_then(|end| u64::try_from((end - previous_start).num_milliseconds()).ok());
    // Clock samples may differ slightly without implying a pause. Check
    // observed wall endpoints for adjacency as well as cumulative duration.
    let mut previous_end = None;
    let mut gap = false;
    for interval in history.intervals.iter().filter(|span| span.observed) {
        let start = stored(
            interval
                .started_at
                .as_deref()
                .ok_or(SessionStoreError::InvalidSessionShape)?,
        )?;
        let end = stored(
            interval
                .ended_at
                .as_deref()
                .ok_or(SessionStoreError::InvalidSessionShape)?,
        )?;
        if let Some(previous) = previous_end {
            gap |= start != previous;
        } else {
            gap |= start != previous_start;
        }
        previous_end = Some(end);
    }
    let final_end = session.ended_at.as_deref().map(stored).transpose()?;
    Ok(uncertain_allocation(history)
        || gap
        || previous_end != final_end
        || envelope_ms.is_none_or(|ms| ms.abs_diff(observed_ms) > 50))
}

/// Match real instants, not lexical RFC3339 strings or floating Julian dates.
/// A known paused session's empty gap is available. Unlocated legacy credit
/// cannot prove a gap is available, so block conservatively inside its envelope.
pub(crate) fn ensure_no_overlap(
    conn: &Connection,
    start: Instant,
    end: Instant,
    exclude: Option<SessionId>,
) -> Result<(), HistoryMutationError> {
    let mut statement = conn.prepare(
        "SELECT id, started_at, ended_at FROM sessions
         WHERE ended_at IS NULL OR duration_seconds > 0",
    )?;
    let rows = statement.query_map([], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, Option<String>>(2)?,
        ))
    })?;
    for row in rows {
        let (raw_id, raw_start, raw_end) = row?;
        let id = SessionId::parse_str(&raw_id).map_err(|_| SessionStoreError::CorruptIdentity {
            field: "session.id",
            value: raw_id,
        })?;
        if exclude == Some(id) {
            continue;
        }
        let other_start = stored(&raw_start)?;
        let Some(raw_end) = raw_end else {
            // An open binding may continue to accrue until its committed close.
            if end > other_start {
                return Err(HistoryMutationError::Overlap {
                    session_id: id,
                    uncertain: true,
                });
            }
            continue;
        };
        let other_end = stored(&raw_end)?;
        // Some old imports have nonzero credit with equal endpoints. A point
        // inside the proposed interval remains uncertain, never invented as a span.
        if !(overlaps(start, end, other_start, other_end)
            || (other_start == other_end && start <= other_start && other_start < end))
        {
            continue;
        }
        let session = get_session(conn, id)?;
        let history = interval_history(conn, &session)?;
        for span in history.intervals.iter().filter(|span| span.observed) {
            if let (Some(a), Some(b)) = (&span.started_at, &span.ended_at) {
                if overlaps(start, end, stored(a)?, stored(b)?) {
                    return Err(HistoryMutationError::Overlap {
                        session_id: id,
                        uncertain: false,
                    });
                }
            }
        }
        if uncertain_allocation(&history) {
            return Err(HistoryMutationError::Overlap {
                session_id: id,
                uncertain: true,
            });
        }
    }
    Ok(())
}

pub fn create_history_session(
    conn: &mut Connection,
    task_id: TaskId,
    started_at: &str,
    ended_at: &str,
    duration_seconds: u64,
    now: &str,
) -> Result<SessionRecord, HistoryMutationError> {
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let created = create_history_session_in_transaction(
        &tx,
        task_id,
        started_at,
        ended_at,
        duration_seconds,
        now,
    )?;
    tx.commit()?;
    Ok(created)
}

pub(super) fn create_history_session_in_transaction(
    conn: &Connection,
    task_id: TaskId,
    started_at: &str,
    ended_at: &str,
    duration_seconds: u64,
    now: &str,
) -> Result<SessionRecord, HistoryMutationError> {
    let (start, end) = input_bounds(started_at, ended_at, duration_seconds)?;
    ensure_no_overlap(conn, start, end, None)?;
    Ok(create_manual_work_session_in_transaction(
        conn,
        task_id,
        started_at,
        ended_at,
        duration_seconds,
        now,
    )?)
}

// Explicit historical CAS, interval bounds and uncertainty acknowledgement are required.
#[allow(clippy::too_many_arguments)]
pub fn edit_history_session(
    conn: &mut Connection,
    id: SessionId,
    expected_updated_at: &str,
    started_at: &str,
    ended_at: &str,
    duration_seconds: u64,
    replace_uncertain: bool,
    now: &str,
) -> Result<SessionRecord, HistoryMutationError> {
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let updated = edit_history_session_in_transaction(
        &tx,
        id,
        expected_updated_at,
        started_at,
        ended_at,
        duration_seconds,
        replace_uncertain,
        now,
    )?;
    tx.commit()?;
    Ok(updated)
}

// Same guarded history edit contract inside the caller-owned transaction.
#[allow(clippy::too_many_arguments)]
pub(super) fn edit_history_session_in_transaction(
    conn: &Connection,
    id: SessionId,
    expected_updated_at: &str,
    started_at: &str,
    ended_at: &str,
    duration_seconds: u64,
    replace_uncertain: bool,
    now: &str,
) -> Result<SessionRecord, HistoryMutationError> {
    let (start, end) = input_bounds(started_at, ended_at, duration_seconds)?;
    let current = get_session(conn, id)?;
    if current.is_open() {
        return Err(SessionStoreError::OpenSessionMutation(id).into());
    }
    if current.updated_at != expected_updated_at {
        return Err(SessionStoreError::StaleVersion {
            expected: expected_updated_at.into(),
            actual: current.updated_at,
        }
        .into());
    }
    let history = interval_history(conn, &current)?;
    // Editing a paused multi-segment session replaces all old credited spans
    // with an explicit interval. Do not silently flatten even a known gap.
    if !replace_uncertain && requires_continuous_replacement(&current, &history)? {
        return Err(HistoryMutationError::ReplaceUncertain(id));
    }
    ensure_no_overlap(conn, start, end, Some(id))?;
    Ok(edit_closed_session_in_transaction(
        conn,
        id,
        expected_updated_at,
        started_at,
        ended_at,
        duration_seconds,
        now,
    )?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::{lists::NewListInput, model::PlanningLane, tasks::NewTaskInput};
    use crate::persistence::sessions::{
        close_session, open_focus_break_session, open_focus_work_session, sessions_for_task,
    };
    use crate::persistence::{lists::create_list, run_migrations, tasks::create_task};
    const T0: &str = "2026-09-04T10:00:00Z";
    const T1: &str = "2026-09-04T10:01:00Z";
    const T2: &str = "2026-09-04T10:02:00Z";
    const T3: &str = "2026-09-04T10:03:00Z";
    const T4: &str = "2026-09-04T10:04:00Z";
    fn fixture() -> (Connection, TaskId, TaskId) {
        let mut conn = Connection::open_in_memory().unwrap();
        run_migrations(&mut conn).unwrap();
        let list = create_list(
            &mut conn,
            NewListInput {
                title: "History".into(),
                color: None,
                icon_asset: None,
            },
            T0,
        )
        .unwrap();
        let mut task = |title: &str| {
            create_task(
                &mut conn,
                NewTaskInput {
                    list_id: list.id,
                    title: title.into(),
                    manual_lane: PlanningLane::Today,
                    est_seconds: Some(60),
                },
                T0,
            )
            .unwrap()
            .id
        };
        let a = task("A");
        let b = task("B");
        (conn, a, b)
    }
    #[test]
    fn history_admission_is_global_half_open_and_atomic() {
        let (mut conn, a, b) = fixture();
        let first = create_history_session(&mut conn, a, T0, T1, 60, T4).unwrap();
        let next = create_history_session(&mut conn, b, T1, T2, 60, T4).unwrap();
        assert!(matches!(
            create_history_session(&mut conn, b, "2026-09-04T12:00:30+02:00", T1, 30, T4),
            Err(HistoryMutationError::Overlap {
                uncertain: false,
                ..
            })
        ));
        assert!(matches!(
            create_history_session(&mut conn, b, T2, T2, 0, T4),
            Err(HistoryMutationError::InvalidDuration)
        ));
        assert!(matches!(
            create_history_session(&mut conn, b, T2, T3, 59, T4),
            Err(HistoryMutationError::InvalidDuration)
        ));
        assert!(matches!(
            edit_history_session(&mut conn, next.id, &next.updated_at, T0, T1, 60, false, T4),
            Err(HistoryMutationError::Overlap { .. })
        ));
        assert_eq!(get_session(&conn, next.id).unwrap(), next);
        assert!(matches!(
            edit_history_session(&mut conn, first.id, "stale", T0, T1, 60, false, T4),
            Err(HistoryMutationError::Store(
                SessionStoreError::StaleVersion { .. }
            ))
        ));
        assert_eq!(sessions_for_task(&conn, a).unwrap().len(), 1);
        assert_eq!(sessions_for_task(&conn, b).unwrap().len(), 1);
        let active = open_focus_break_session(&mut conn, None, T3).unwrap();
        assert!(matches!(
            create_history_session(&mut conn, a, T3, T4, 60, T4),
            Err(HistoryMutationError::Overlap {
                uncertain: true,
                ..
            })
        ));
        close_session(&mut conn, active.id, 60, T4).unwrap();
        assert!(matches!(
            create_history_session(&mut conn, a, T3, T4, 60, T4),
            Err(HistoryMutationError::Overlap { .. })
        ));
        assert!(create_history_session(&mut conn, a, T2, T3, 60, T4).is_ok());
    }
    #[test]
    fn uncertain_history_requires_explicit_continuous_replacement() {
        let (mut conn, a, b) = fixture();
        let opened = open_focus_work_session(&mut conn, a, T0).unwrap();
        let old = close_session(&mut conn, opened.id, 60, T2).unwrap();
        assert!(matches!(
            create_history_session(&mut conn, b, T1, T2, 60, T4),
            Err(HistoryMutationError::Overlap {
                uncertain: true,
                ..
            })
        ));
        assert!(matches!(
            edit_history_session(&mut conn, old.id, &old.updated_at, T0, T1, 60, false, T4),
            Err(HistoryMutationError::ReplaceUncertain(_))
        ));
        assert_eq!(get_session(&conn, old.id).unwrap(), old);
        let edited =
            edit_history_session(&mut conn, old.id, &old.updated_at, T0, T1, 60, true, T4).unwrap();
        assert_eq!(edited.id, old.id);
        assert!(!requires_continuous_replacement(
            &edited,
            &interval_history(&conn, &edited).unwrap()
        )
        .unwrap());
        assert!(create_history_session(&mut conn, b, T1, T2, 60, T4).is_ok());
    }
}
