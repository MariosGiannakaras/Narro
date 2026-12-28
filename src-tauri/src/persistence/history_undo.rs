//! Exact, transaction-scoped receipts for the last user-authored history write.
//! The caller owns receipt publication and lifetime. No timer transition is
//! invoked by Undo. Compare committed state again under the SQLite writer lock.
use crate::domain::ids::{SessionId, TaskId};
use crate::domain::sessions::SessionRecord;
use crate::persistence::history_mutations::{
    create_history_session_in_transaction, edit_history_session_in_transaction, ensure_no_overlap,
    uncertain_allocation, HistoryMutationError,
};
use crate::persistence::session_intervals::{interval_history, SessionIntervalHistory};
use crate::persistence::sessions::{
    delete_closed_session_in_transaction, get_session, sessions_for_task, SessionStoreError,
};
use crate::persistence::time_adjustments::{adjustments_for_task, TimeAdjustment};
use chrono::{DateTime, FixedOffset};
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};

#[derive(Debug)]
pub enum HistoryUndoError {
    Mutation(HistoryMutationError),
    Changed,
    UnsafeRestore,
}
impl std::fmt::Display for HistoryUndoError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Mutation(error) => write!(f, "{error}"),
            Self::Changed => f.write_str("History has changed. Refresh before editing again."),
            Self::UnsafeRestore => f.write_str("The previous history cannot be restored safely. Refresh its history."),
        }
    }
}
impl std::error::Error for HistoryUndoError {}
impl From<HistoryMutationError> for HistoryUndoError {
    fn from(error: HistoryMutationError) -> Self { Self::Mutation(error) }
}
impl From<SessionStoreError> for HistoryUndoError {
    fn from(error: SessionStoreError) -> Self { Self::Mutation(error.into()) }
}
impl From<rusqlite::Error> for HistoryUndoError {
    fn from(error: rusqlite::Error) -> Self { Self::Mutation(error.into()) }
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct SessionSnapshot {
    record: SessionRecord,
    history: SessionIntervalHistory,
    sleep_policy: String,
    break_list_id: Option<String>,
    boundary_effect: Option<(String, String, Option<String>)>,
}
impl SessionSnapshot {
    fn read(conn: &Connection, id: SessionId) -> Result<Option<Self>, HistoryUndoError> {
        let record = match get_session(conn, id) {
            Ok(record) => record,
            Err(SessionStoreError::NotFound(_)) => return Ok(None),
            Err(error) => return Err(error.into()),
        };
        let history = interval_history(conn, &record)?;
        let (sleep_policy, break_list_id) = conn.query_row(
            "SELECT sleep_accounting_policy, break_list_id FROM sessions WHERE id = ?1",
            [id.to_string()], |row| Ok((row.get(0)?, row.get(1)?)),
        )?;
        let boundary_effect = conn.query_row(
            "SELECT effect_kind, decided_at, notification_claimed_at FROM pomodoro_boundary_effects WHERE session_id = ?1",
            [id.to_string()], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        ).optional()?;
        Ok(Some(Self { record, history, sleep_policy, break_list_id, boundary_effect }))
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct TaskSnapshot {
    id: TaskId,
    sessions: Vec<SessionRecord>,
    adjustments: Vec<TimeAdjustment>,
}
impl TaskSnapshot {
    fn read(conn: &Connection, id: Option<TaskId>) -> Result<Option<Self>, HistoryUndoError> {
        let Some(id) = id else { return Ok(None); };
        Ok(Some(Self {
            id,
            sessions: sessions_for_task(conn, id)?,
            adjustments: adjustments_for_task(conn, id)?,
        }))
    }
    fn balance(&self) -> i64 {
        self.adjustments.last().map_or(0, |row| row.balance_after)
    }
}

/// One committed mutation, with both sides of the compare-and-swap.
/// Not serializable: clients cannot forge or persist an Undo receipt.
#[derive(Debug)]
pub struct HistoryUndoReceipt {
    id: SessionId,
    committed_at: String,
    before: Option<SessionSnapshot>,
    after: Option<SessionSnapshot>,
    task_before: Option<TaskSnapshot>,
    task_after: Option<TaskSnapshot>,
}
impl HistoryUndoReceipt {
    pub fn session_id(&self) -> SessionId { self.id }
    pub fn task_id(&self) -> Option<TaskId> {
        self.before.as_ref().or(self.after.as_ref()).and_then(|row| row.record.task_id)
    }

    /// The caller consumes the receipt only after this transaction commits.
    /// A failed inverse leaves the current session, intervals and adjustment
    /// chain unchanged. A new version invalidates old open editors.
    pub fn undo(&self, conn: &mut Connection, now: &str) -> Result<(), HistoryUndoError> {
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        if SessionSnapshot::read(&tx, self.id)? != self.after
            || TaskSnapshot::read(&tx, self.task_id())? != self.task_after {
            return Err(HistoryUndoError::Changed);
        }
        let version = instant(now)?;
        if version <= instant(&self.committed_at)? {
            return Err(HistoryUndoError::UnsafeRestore);
        }
        for snapshot in self.before.iter().chain(self.after.iter()) {
            if snapshot.record.is_open() || version <= instant(&snapshot.record.updated_at)? {
                return Err(HistoryUndoError::UnsafeRestore);
            }
        }
        if let Some(before) = &self.before {
            verify_restoration_bounds(&tx, before)?;
            restore_session(&tx, before, self.after.is_some(), now)?;
        } else {
            // Undo Add: delete only the exact closed row admitted above.
            if tx.execute("DELETE FROM sessions WHERE id = ?1 AND ended_at IS NOT NULL",
                [self.id.to_string()])? != 1 {
                return Err(HistoryUndoError::Changed);
            }
        }
        match (&self.task_before, &self.task_after) {
            (Some(before), Some(after)) => restore_adjustments(&tx, before, after)?,
            (None, None) => {},
            _ => return Err(HistoryUndoError::UnsafeRestore),
        }
        tx.commit()?;
        Ok(())
    }
}

fn instant(value: &str) -> Result<DateTime<FixedOffset>, HistoryUndoError> {
    DateTime::parse_from_rfc3339(value).map_err(|_| HistoryUndoError::UnsafeRestore)
}

fn verify_restoration_bounds(conn: &Connection, before: &SessionSnapshot) -> Result<(), HistoryUndoError> {
    let row = &before.record;
    if uncertain_allocation(&before.history) {
        let start = instant(&row.started_at)?;
        let mut end = instant(row.ended_at.as_deref().ok_or(HistoryUndoError::UnsafeRestore)?)?;
        if end == start {
            end = end.checked_add_signed(chrono::Duration::nanoseconds(1))
                .ok_or(HistoryUndoError::UnsafeRestore)?;
        }
        if end < start { return Err(HistoryUndoError::UnsafeRestore); }
        ensure_no_overlap(conn, start, end, Some(row.id))?;
    }
    // Known pauses stay empty; only check observed active spans.
    for span in before.history.intervals.iter().filter(|span| span.observed) {
        let start = instant(span.started_at.as_deref().ok_or(HistoryUndoError::UnsafeRestore)?)?;
        let end = instant(span.ended_at.as_deref().ok_or(HistoryUndoError::UnsafeRestore)?)?;
        if end <= start { return Err(HistoryUndoError::UnsafeRestore); }
        ensure_no_overlap(conn, start, end, Some(row.id))?;
    }
    Ok(())
}

fn restore_session(conn: &Connection, before: &SessionSnapshot, exists: bool, now: &str) -> Result<(), HistoryUndoError> {
    let row = &before.record;
    let id = row.id.to_string();
    let task = row.task_id.map(|task| task.to_string());
    let seconds = i64::try_from(row.duration_seconds).map_err(|_| HistoryUndoError::UnsafeRestore)?;
    // A deleted boundary with an unclaimed notification must never be
    // resurrected as a new pending effect. Fail closed rather than replay it.
    if !exists && before.boundary_effect.as_ref().is_some_and(|(_, _, claimed)| claimed.is_none()) {
        return Err(HistoryUndoError::UnsafeRestore);
    }
    let affected = if exists {
        conn.execute(
            "UPDATE sessions SET task_id=?2, kind=?3, started_at=?4, ended_at=?5, duration_seconds=?6,
             source=?7, created_at=?8, updated_at=?9, sleep_accounting_policy=?10, break_list_id=?11
             WHERE id=?1 AND ended_at IS NOT NULL",
            params![id, task, row.kind.as_str(), row.started_at, row.ended_at, seconds,
                row.source.as_str(), row.created_at, now, before.sleep_policy, before.break_list_id],
        )?
    } else {
        conn.execute(
            "INSERT INTO sessions (id, task_id, kind, started_at, ended_at, duration_seconds, source,
             created_at, updated_at, sleep_accounting_policy, break_list_id)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)",
            params![id, task, row.kind.as_str(), row.started_at, row.ended_at, seconds,
                row.source.as_str(), row.created_at, now, before.sleep_policy, before.break_list_id],
        )?
    };
    if affected != 1 { return Err(HistoryUndoError::Changed); }
    // INSERT creates an origin automatically; edit can invalidate spans.
    if conn.execute(
        "UPDATE session_history_origin SET original_source=?2, legacy=?3 WHERE session_id=?1",
        params![id, before.history.original_source, before.history.legacy],
    )? != 1 { return Err(HistoryUndoError::UnsafeRestore); }
    conn.execute("DELETE FROM session_time_intervals WHERE session_id=?1", [&id])?;
    for span in &before.history.intervals {
        let elapsed = span.elapsed_ms.map(i64::try_from).transpose().map_err(|_| HistoryUndoError::UnsafeRestore)?;
        let credit = i64::try_from(span.credited_seconds).map_err(|_| HistoryUndoError::UnsafeRestore)?;
        // Interval row IDs are local ordering keys; allocate fresh keys in
        // original order to avoid overwriting a reused key from another task.
        conn.execute(
            "INSERT INTO session_time_intervals (session_id, started_at, ended_at, elapsed_ms, credited_seconds, placement)
             VALUES (?1,?2,?3,?4,?5,?6)",
            params![id, span.started_at, span.ended_at, elapsed, credit,
                if span.observed { "observed" } else { "unallocated" }],
        )?;
    }
    if !exists {
        if let Some((kind, decided, claimed)) = &before.boundary_effect {
            conn.execute(
                "INSERT INTO pomodoro_boundary_effects (session_id,effect_kind,decided_at,notification_claimed_at)
                 VALUES (?1,?2,?3,?4)", params![id,kind,decided,claimed],
            )?;
        }
    }
    Ok(())
}

fn restore_adjustments(conn: &Connection, before: &TaskSnapshot, after: &TaskSnapshot) -> Result<(), HistoryUndoError> {
    // At this stage the history mutation may append exactly one automatic
    // floor adjustment; never erase unrelated manual or imported adjustments.
    if before.id != after.id || !after.adjustments.starts_with(&before.adjustments) {
        return Err(HistoryUndoError::Changed);
    }
    let tail = &after.adjustments[before.adjustments.len()..];
    if tail.is_empty() { return Ok(()); }
    if tail.len() != 1 || tail[0].provenance != "history_floor" {
        return Err(HistoryUndoError::UnsafeRestore);
    }
    if conn.execute(
        "UPDATE tasks SET manual_time_adjustment_seconds=?2 WHERE id=?1 AND manual_time_adjustment_seconds=?3",
        params![before.id.to_string(), before.balance(), after.balance()],
    )? != 1 { return Err(HistoryUndoError::Changed); }
    // The trigger appends an inverse balance entry. Undo removes just that
    // entry and the exact floor adjustment, restoring the prior period totals.
    let chain = adjustments_for_task(conn, before.id)?;
    if chain.len() != after.adjustments.len() + 1 || !chain.starts_with(&after.adjustments) {
        return Err(HistoryUndoError::Changed);
    }
    let inverse = chain.last().ok_or(HistoryUndoError::UnsafeRestore)?;
    if inverse.balance_before != after.balance() || inverse.balance_after != before.balance()
        || inverse.provenance != "unattributed" || inverse.occurred_at.is_some() {
        return Err(HistoryUndoError::UnsafeRestore);
    }
    if conn.execute("DELETE FROM task_time_adjustments WHERE task_id=?1 AND id IN (?2,?3)",
        params![before.id.to_string(), tail[0].id, inverse.id])? != 2 {
        return Err(HistoryUndoError::Changed);
    }
    if adjustments_for_task(conn, before.id)? != before.adjustments {
        return Err(HistoryUndoError::UnsafeRestore);
    }
    Ok(())
}

pub fn create_with_undo(conn: &mut Connection, task_id: TaskId, start: &str, end: &str,
    seconds: u64, now: &str) -> Result<(SessionRecord, HistoryUndoReceipt), HistoryUndoError> {
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let task_before = TaskSnapshot::read(&tx, Some(task_id))?;
    let session = create_history_session_in_transaction(&tx, task_id, start, end, seconds, now)?;
    let receipt = HistoryUndoReceipt {
        id: session.id, committed_at: now.to_owned(), before: None, after: SessionSnapshot::read(&tx, session.id)?,
        task_before, task_after: TaskSnapshot::read(&tx, Some(task_id))?,
    };
    tx.commit()?;
    Ok((session, receipt))
}

pub fn edit_with_undo(conn: &mut Connection, id: SessionId, expected: &str, start: &str, end: &str,
    seconds: u64, replace_uncertain: bool, now: &str) -> Result<(SessionRecord, HistoryUndoReceipt), HistoryUndoError> {
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let before = SessionSnapshot::read(&tx, id)?.ok_or(SessionStoreError::NotFound(id))?;
    let task_id = before.record.task_id;
    let task_before = TaskSnapshot::read(&tx, task_id)?;
    let session = edit_history_session_in_transaction(&tx, id, expected, start, end, seconds, replace_uncertain, now)?;
    let receipt = HistoryUndoReceipt {
        id, committed_at: now.to_owned(), before: Some(before), after: SessionSnapshot::read(&tx, id)?,
        task_before, task_after: TaskSnapshot::read(&tx, task_id)?,
    };
    tx.commit()?;
    Ok((session, receipt))
}

pub fn delete_with_undo(conn: &mut Connection, id: SessionId, expected: &str, now: &str)
    -> Result<(SessionRecord, HistoryUndoReceipt), HistoryUndoError> {
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let before = SessionSnapshot::read(&tx, id)?.ok_or(SessionStoreError::NotFound(id))?;
    let task_id = before.record.task_id;
    let task_before = TaskSnapshot::read(&tx, task_id)?;
    let session = delete_closed_session_in_transaction(&tx, id, expected, now)?;
    let receipt = HistoryUndoReceipt {
        id, committed_at: now.to_owned(), before: Some(before), after: None,
        task_before, task_after: TaskSnapshot::read(&tx, task_id)?,
    };
    tx.commit()?;
    Ok((session, receipt))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::{lists::NewListInput, model::PlanningLane, tasks::NewTaskInput};
    use crate::persistence::{lists::create_list, tasks::create_task, run_migrations};
    use crate::persistence::history_mutations::create_history_session;

    const T0: &str = "2026-09-04T10:00:00Z";
    const T1: &str = "2026-09-04T10:01:00Z";
    const T2: &str = "2026-09-04T10:02:00Z";
    const T3: &str = "2026-09-04T10:03:00Z";
    const T4: &str = "2026-09-04T10:04:00Z";
    const T5: &str = "2026-09-04T10:05:00Z";

    fn fixture() -> (Connection, TaskId, TaskId) {
        let mut conn = Connection::open_in_memory().unwrap();
        run_migrations(&mut conn).unwrap();
        let list = create_list(&mut conn, NewListInput { title: "History".into(), color: None, icon_asset: None }, T0).unwrap();
        let mut task = |title: &str| create_task(&mut conn, NewTaskInput {
            list_id: list.id, title: title.into(), manual_lane: PlanningLane::Today, est_seconds: Some(60),
        }, T0).unwrap().id;
        let a = task("A"); let b = task("B"); (conn, a, b)
    }

    #[test]
    fn undo_add_edit_delete_preserves_identity_and_allocations() {
        let (mut conn,a,_) = fixture();
        let (added, add) = create_with_undo(&mut conn,a,T0,T1,60,T2).unwrap();
        add.undo(&mut conn,T3).unwrap();
        assert!(matches!(get_session(&conn,added.id),Err(SessionStoreError::NotFound(_))));
        assert!(matches!(add.undo(&mut conn,T4),Err(HistoryUndoError::Changed)));

        let original = create_history_session(&mut conn,a,T0,T2,120,T3).unwrap();
        let (edited, edit) = edit_with_undo(&mut conn,original.id,&original.updated_at,T0,T1,60,false,T4).unwrap();
        edit.undo(&mut conn,T5).unwrap();
        let restored = get_session(&conn,original.id).unwrap();
        assert_eq!(restored.id, original.id);
        assert_eq!(restored.source, original.source);
        assert_eq!(restored.duration_seconds,120);
        assert_ne!(restored.updated_at, edited.updated_at);
        let history = interval_history(&conn,&restored).unwrap();
        assert_eq!(history.original_source,"manual");
        assert_eq!(history.intervals[0].credited_seconds,120);
        assert_eq!(history.unallocated_seconds,0);
        let (_, deletion) = delete_with_undo(&mut conn,restored.id,&restored.updated_at,"2026-09-04T10:06:00Z").unwrap();
        deletion.undo(&mut conn,"2026-09-04T10:07:00Z").unwrap();
        assert_eq!(get_session(&conn,original.id).unwrap().duration_seconds,120);
    }

    #[test]
    fn undo_rejects_new_overlap_and_same_task_changes() {
        let (mut conn,a,b) = fixture();
        let original = create_history_session(&mut conn,a,T0,T1,60,T2).unwrap();
        let (_, receipt) = delete_with_undo(&mut conn,original.id,&original.updated_at,T3).unwrap();
        let other = create_history_session(&mut conn,b,T0,T1,60,T4).unwrap();
        assert!(matches!(receipt.undo(&mut conn,T5),Err(HistoryUndoError::Mutation(HistoryMutationError::Overlap{..}))));
        assert_eq!(get_session(&conn,other.id).unwrap(),other);
        assert!(matches!(get_session(&conn,original.id),Err(SessionStoreError::NotFound(_))));
        create_history_session(&mut conn,a,T1,T2,60,T4).unwrap();
        assert!(matches!(receipt.undo(&mut conn,T5),Err(HistoryUndoError::Changed)));
    }

    #[test]
    fn undo_restores_exact_floor_chain_and_rejects_new_adjustment() {
        let (mut conn,a,_) = fixture();
        let original = create_history_session(&mut conn,a,T0,T2,120,T2).unwrap();
        conn.execute("UPDATE tasks SET manual_time_adjustment_seconds=-90 WHERE id=?1",[a.to_string()]).unwrap();
        let prior = adjustments_for_task(&conn,a).unwrap();
        let (edited, receipt) = edit_with_undo(&mut conn,original.id,&original.updated_at,T0,T1,60,false,T3).unwrap();
        assert_eq!(adjustments_for_task(&conn,a).unwrap().last().unwrap().balance_after,-60);
        receipt.undo(&mut conn,T4).unwrap();
        assert_eq!(adjustments_for_task(&conn,a).unwrap(),prior);
        assert_eq!(get_session(&conn,original.id).unwrap().duration_seconds,120);
        assert_ne!(get_session(&conn,original.id).unwrap().updated_at,edited.updated_at);
        let restored = get_session(&conn,original.id).unwrap();
        let (_, deletion) = delete_with_undo(&mut conn,restored.id,&restored.updated_at,T5).unwrap();
        conn.execute("UPDATE tasks SET manual_time_adjustment_seconds=10 WHERE id=?1",[a.to_string()]).unwrap();
        assert!(matches!(deletion.undo(&mut conn,"2026-09-04T10:06:00Z"),Err(HistoryUndoError::Changed)));
        assert_eq!(adjustments_for_task(&conn,a).unwrap().last().unwrap().balance_after,10);
    }
}
