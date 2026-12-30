//! Exact, transaction-scoped receipts for the last user-authored history write.
//! The caller owns receipt publication and lifetime. No timer transition is
//! invoked by Undo. Compare committed state again under the SQLite writer lock.
use crate::domain::ids::{SessionId, TaskId};
use crate::domain::sessions::{SessionKind, SessionRecord};
use crate::persistence::history_mutations::{
    create_history_session_in_transaction, edit_history_session_in_transaction, ensure_no_overlap,
    uncertain_allocation, HistoryMutationError,
};
use crate::persistence::session_intervals::{
    interval_history, SessionInterval, SessionIntervalHistory,
};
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
    InvalidOperation(&'static str),
}
impl std::fmt::Display for HistoryUndoError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Mutation(error) => write!(f, "{error}"),
            Self::Changed => f.write_str("History has changed. Refresh before editing again."),
            Self::UnsafeRestore => {
                f.write_str("The previous history cannot be restored safely. Refresh its history.")
            }
            Self::InvalidOperation(message) => f.write_str(message),
        }
    }
}
impl std::error::Error for HistoryUndoError {}
impl From<HistoryMutationError> for HistoryUndoError {
    fn from(error: HistoryMutationError) -> Self {
        Self::Mutation(error)
    }
}
impl From<SessionStoreError> for HistoryUndoError {
    fn from(error: SessionStoreError) -> Self {
        Self::Mutation(error.into())
    }
}
impl From<rusqlite::Error> for HistoryUndoError {
    fn from(error: rusqlite::Error) -> Self {
        Self::Mutation(error.into())
    }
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
            [id.to_string()],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )?;
        let boundary_effect = conn.query_row(
            "SELECT effect_kind, decided_at, notification_claimed_at FROM pomodoro_boundary_effects WHERE session_id = ?1",
            [id.to_string()], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        ).optional()?;
        Ok(Some(Self {
            record,
            history,
            sleep_policy,
            break_list_id,
            boundary_effect,
        }))
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct TaskSnapshot {
    id: TaskId,
    sessions: Vec<SessionRecord>,
    adjustments: Vec<TimeAdjustment>,
}
impl TaskSnapshot {
    pub(super) fn read(
        conn: &Connection,
        id: Option<TaskId>,
    ) -> Result<Option<Self>, HistoryUndoError> {
        let Some(id) = id else {
            return Ok(None);
        };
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

/// Manual corrections must remain bound to the task/list and, for paused
/// work, to exactly the persisted runtime checkpoint which admitted the edit.
/// Comparing the checkpoint inside the same writer transaction rejects even
/// a resume/pause cycle that did not change whole-second credit.
#[derive(Debug, Clone, PartialEq, Eq)]
struct AdjustmentContext {
    task_version: String,
    list_id: String,
    task_archived: Option<String>,
    list_archived: Option<String>,
    checkpoint: Option<(String, String, String)>,
}
impl AdjustmentContext {
    fn read(conn: &Connection, task_id: TaskId) -> Result<Self, HistoryUndoError> {
        let (task_version, list_id, task_archived, list_archived) = conn.query_row(
            "SELECT t.updated_at, t.list_id, t.archived_at, l.archived_at
             FROM tasks t JOIN lists l ON l.id=t.list_id WHERE t.id=?1",
            [task_id.to_string()],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
        )?;
        let checkpoint = conn
            .query_row(
                "SELECT c.session_id,c.payload_json,c.updated_at FROM timer_runtime_checkpoint c
             JOIN sessions s ON s.id=c.session_id
             WHERE s.task_id=?1 AND s.ended_at IS NULL AND s.kind='work'",
                [task_id.to_string()],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .optional()?;
        Ok(Self {
            task_version,
            list_id,
            task_archived,
            list_archived,
            checkpoint,
        })
    }
}

/// One committed mutation, with both sides of the compare-and-swap.
/// Not serializable: clients cannot forge or persist an Undo receipt.
#[derive(Debug)]
pub struct HistoryUndoReceipt {
    id: Option<SessionId>,
    committed_at: String,
    adjustment_context: Option<AdjustmentContext>,
    before: Option<SessionSnapshot>,
    after: Option<SessionSnapshot>,
    task_before: Option<TaskSnapshot>,
    task_after: Option<TaskSnapshot>,
    multi: Option<MultiHistoryUndo>,
}
impl HistoryUndoReceipt {
    pub fn session_id(&self) -> Option<SessionId> {
        self.id
    }
    pub fn affected_task_ids(&self) -> Vec<TaskId> {
        if let Some(multi) = &self.multi {
            return multi.tasks_before.iter().map(|task| task.id).collect();
        }
        self.task_id().into_iter().collect()
    }
    pub fn task_id(&self) -> Option<TaskId> {
        self.task_before.as_ref().map(|task| task.id).or_else(|| {
            self.before
                .as_ref()
                .or(self.after.as_ref())
                .and_then(|row| row.record.task_id)
        })
    }

    /// Build the receipt in the same transaction that changed the balance.
    /// No-op saves do not replace the previous meaningful Undo.
    pub(super) fn capture_adjustment(
        conn: &Connection,
        before: TaskSnapshot,
        now: &str,
    ) -> Result<Option<Self>, HistoryUndoError> {
        let after = TaskSnapshot::read(conn, Some(before.id))?.ok_or(HistoryUndoError::Changed)?;
        if before.sessions != after.sessions {
            return Err(HistoryUndoError::Changed);
        }
        if before.adjustments == after.adjustments {
            return Ok(None);
        }
        if !after.adjustments.starts_with(&before.adjustments)
            || after.adjustments.len() != before.adjustments.len() + 1
            || after
                .adjustments
                .last()
                .is_none_or(|row| row.provenance != "manual")
        {
            return Err(HistoryUndoError::UnsafeRestore);
        }
        let context = AdjustmentContext::read(conn, before.id)?;
        if context.task_archived.is_some()
            || context.list_archived.is_some()
            || after.sessions.iter().any(|session| {
                session.is_open() && session.kind == crate::domain::sessions::SessionKind::Work
            }) != context.checkpoint.is_some()
        {
            return Err(HistoryUndoError::UnsafeRestore);
        }
        Ok(Some(Self {
            multi: None,
            id: None,
            committed_at: now.to_owned(),
            adjustment_context: Some(context),
            before: None,
            after: None,
            task_before: Some(before),
            task_after: Some(after),
        }))
    }

    /// The caller consumes the receipt only after this transaction commits.
    /// A failed inverse leaves the current session, intervals and adjustment
    /// chain unchanged. A new version invalidates old open editors.
    pub fn undo(&self, conn: &mut Connection, now: &str) -> Result<(), HistoryUndoError> {
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        if let Some(multi) = &self.multi {
            multi.undo(&tx, now, &self.committed_at)?;
            tx.commit()?;
            return Ok(());
        }
        if let Some(id) = self.id {
            if SessionSnapshot::read(&tx, id)? != self.after {
                return Err(HistoryUndoError::Changed);
            }
        }
        if TaskSnapshot::read(&tx, self.task_id())? != self.task_after {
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
        if let Some(context) = &self.adjustment_context {
            let task = self.task_id().ok_or(HistoryUndoError::UnsafeRestore)?;
            if AdjustmentContext::read(&tx, task)? != *context
                || version <= instant(&context.task_version)?
            {
                return Err(HistoryUndoError::Changed);
            }
        } else if let Some(before) = &self.before {
            verify_restoration_bounds(&tx, before)?;
            restore_session(&tx, before, self.after.is_some(), now)?;
        } else {
            // Undo Add: delete only the exact closed row admitted above.
            let id = self.id.ok_or(HistoryUndoError::UnsafeRestore)?;
            if tx.execute(
                "DELETE FROM sessions WHERE id = ?1 AND ended_at IS NOT NULL",
                [id.to_string()],
            )? != 1
            {
                return Err(HistoryUndoError::Changed);
            }
        }
        match (&self.task_before, &self.task_after) {
            (Some(before), Some(after)) => restore_adjustments(
                &tx,
                before,
                after,
                self.adjustment_context.as_ref().map(|_| now),
            )?,
            (None, None) => {}
            _ => return Err(HistoryUndoError::UnsafeRestore),
        }
        tx.commit()?;
        Ok(())
    }
}

fn instant(value: &str) -> Result<DateTime<FixedOffset>, HistoryUndoError> {
    DateTime::parse_from_rfc3339(value).map_err(|_| HistoryUndoError::UnsafeRestore)
}

fn verify_restoration_bounds(
    conn: &Connection,
    before: &SessionSnapshot,
) -> Result<(), HistoryUndoError> {
    let row = &before.record;
    if uncertain_allocation(&before.history) {
        let start = instant(&row.started_at)?;
        let mut end = instant(
            row.ended_at
                .as_deref()
                .ok_or(HistoryUndoError::UnsafeRestore)?,
        )?;
        if end == start {
            end = end
                .checked_add_signed(chrono::Duration::nanoseconds(1))
                .ok_or(HistoryUndoError::UnsafeRestore)?;
        }
        if end < start {
            return Err(HistoryUndoError::UnsafeRestore);
        }
        ensure_no_overlap(conn, start, end, Some(row.id))?;
    }
    // Known pauses stay empty; only check observed active spans.
    for span in before.history.intervals.iter().filter(|span| span.observed) {
        let start = instant(
            span.started_at
                .as_deref()
                .ok_or(HistoryUndoError::UnsafeRestore)?,
        )?;
        let end = instant(
            span.ended_at
                .as_deref()
                .ok_or(HistoryUndoError::UnsafeRestore)?,
        )?;
        if end <= start {
            return Err(HistoryUndoError::UnsafeRestore);
        }
        ensure_no_overlap(conn, start, end, Some(row.id))?;
    }
    Ok(())
}

fn restore_session(
    conn: &Connection,
    before: &SessionSnapshot,
    exists: bool,
    now: &str,
) -> Result<(), HistoryUndoError> {
    let row = &before.record;
    let id = row.id.to_string();
    let task = row.task_id.map(|task| task.to_string());
    let seconds =
        i64::try_from(row.duration_seconds).map_err(|_| HistoryUndoError::UnsafeRestore)?;
    // Closed history restoration must not enqueue obsolete Timer notifications.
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
    if affected != 1 {
        return Err(HistoryUndoError::Changed);
    }
    // INSERT creates an origin automatically; edit can invalidate spans.
    if conn.execute(
        "UPDATE session_history_origin SET original_source=?2, legacy=?3 WHERE session_id=?1",
        params![id, before.history.original_source, before.history.legacy],
    )? != 1
    {
        return Err(HistoryUndoError::UnsafeRestore);
    }
    conn.execute(
        "DELETE FROM session_time_intervals WHERE session_id=?1",
        [&id],
    )?;
    for span in &before.history.intervals {
        let elapsed = span
            .elapsed_ms
            .map(i64::try_from)
            .transpose()
            .map_err(|_| HistoryUndoError::UnsafeRestore)?;
        let credit =
            i64::try_from(span.credited_seconds).map_err(|_| HistoryUndoError::UnsafeRestore)?;
        let basis = span.allocation_basis.as_ref();
        let basis_credit = basis
            .map(|basis| i64::try_from(basis.credited_seconds))
            .transpose()
            .map_err(|_| HistoryUndoError::UnsafeRestore)?;
        // Interval row IDs are local ordering keys; allocate fresh keys in
        // original order to avoid overwriting a reused key from another task.
        conn.execute(
            "INSERT INTO session_time_intervals (session_id, started_at, ended_at, elapsed_ms, credited_seconds, placement,
             allocation_start_at, allocation_end_at, allocation_seconds)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)",
            params![id, span.started_at, span.ended_at, elapsed, credit,
                if span.observed { "observed" } else { "unallocated" },
                basis.map(|basis| basis.started_at.as_str()),
                basis.map(|basis| basis.ended_at.as_str()), basis_credit],
        )?;
    }
    if !exists {
        if let Some((kind, decided, claimed)) = &before.boundary_effect {
            // A claim is an at-most-once admission marker, not a delivery
            // receipt. Undo restores the historical decision but consumes
            // any still-unclaimed obsolete notification without delivery.
            conn.execute(
                "INSERT INTO pomodoro_boundary_effects (session_id,effect_kind,decided_at,notification_claimed_at)
                 VALUES (?1,?2,?3,?4)", params![id,kind,decided,claimed.as_deref().unwrap_or(now)],
            )?;
        }
    }
    Ok(())
}

fn restore_adjustments(
    conn: &Connection,
    before: &TaskSnapshot,
    after: &TaskSnapshot,
    manual_version: Option<&str>,
) -> Result<(), HistoryUndoError> {
    // Only the exact appended event is removed. Preserve every unrelated
    // correction and restore period totals rather than adding a new delta.
    if before.id != after.id || !after.adjustments.starts_with(&before.adjustments) {
        return Err(HistoryUndoError::Changed);
    }
    let tail = &after.adjustments[before.adjustments.len()..];
    if tail.is_empty() {
        return Ok(());
    }
    let provenance = if manual_version.is_some() {
        "manual"
    } else {
        "history_floor"
    };
    if tail.len() != 1 || tail[0].provenance != provenance {
        return Err(HistoryUndoError::UnsafeRestore);
    }
    if conn.execute(
        "UPDATE tasks SET manual_time_adjustment_seconds=?2, updated_at=COALESCE(?4,updated_at)
         WHERE id=?1 AND manual_time_adjustment_seconds=?3",
        params![
            before.id.to_string(),
            before.balance(),
            after.balance(),
            manual_version
        ],
    )? != 1
    {
        return Err(HistoryUndoError::Changed);
    }
    // The trigger appends an inverse balance entry. Undo removes just that
    // entry and the exact floor adjustment, restoring the prior period totals.
    let chain = adjustments_for_task(conn, before.id)?;
    if chain.len() != after.adjustments.len() + 1 || !chain.starts_with(&after.adjustments) {
        return Err(HistoryUndoError::Changed);
    }
    let inverse = chain.last().ok_or(HistoryUndoError::UnsafeRestore)?;
    if inverse.balance_before != after.balance()
        || inverse.balance_after != before.balance()
        || inverse.provenance != "unattributed"
        || inverse.occurred_at.is_some()
    {
        return Err(HistoryUndoError::UnsafeRestore);
    }
    if conn.execute(
        "DELETE FROM task_time_adjustments WHERE task_id=?1 AND id IN (?2,?3)",
        params![before.id.to_string(), tail[0].id, inverse.id],
    )? != 2
    {
        return Err(HistoryUndoError::Changed);
    }
    if adjustments_for_task(conn, before.id)? != before.adjustments {
        return Err(HistoryUndoError::UnsafeRestore);
    }
    Ok(())
}

pub fn create_with_undo(
    conn: &mut Connection,
    task_id: TaskId,
    start: &str,
    end: &str,
    seconds: u64,
    now: &str,
) -> Result<(SessionRecord, HistoryUndoReceipt), HistoryUndoError> {
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let task_before = TaskSnapshot::read(&tx, Some(task_id))?;
    let session = create_history_session_in_transaction(&tx, task_id, start, end, seconds, now)?;
    let receipt = HistoryUndoReceipt {
        multi: None,
        id: Some(session.id),
        committed_at: now.to_owned(),
        adjustment_context: None,
        before: None,
        after: SessionSnapshot::read(&tx, session.id)?,
        task_before,
        task_after: TaskSnapshot::read(&tx, Some(task_id))?,
    };
    tx.commit()?;
    Ok((session, receipt))
}

// Guarded history edit and receipt capture share one transaction and explicit uncertainty choice.
#[allow(clippy::too_many_arguments)]
pub fn edit_with_undo(
    conn: &mut Connection,
    id: SessionId,
    expected: &str,
    start: &str,
    end: &str,
    seconds: u64,
    replace_uncertain: bool,
    now: &str,
) -> Result<(SessionRecord, HistoryUndoReceipt), HistoryUndoError> {
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let before = SessionSnapshot::read(&tx, id)?.ok_or(SessionStoreError::NotFound(id))?;
    let task_id = before.record.task_id;
    let task_before = TaskSnapshot::read(&tx, task_id)?;
    let session = edit_history_session_in_transaction(
        &tx,
        id,
        expected,
        start,
        end,
        seconds,
        replace_uncertain,
        now,
    )?;
    let receipt = HistoryUndoReceipt {
        multi: None,
        id: Some(id),
        committed_at: now.to_owned(),
        adjustment_context: None,
        before: Some(before),
        after: SessionSnapshot::read(&tx, id)?,
        task_before,
        task_after: TaskSnapshot::read(&tx, task_id)?,
    };
    tx.commit()?;
    Ok((session, receipt))
}

pub fn delete_with_undo(
    conn: &mut Connection,
    id: SessionId,
    expected: &str,
    now: &str,
) -> Result<(SessionRecord, HistoryUndoReceipt), HistoryUndoError> {
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let before = SessionSnapshot::read(&tx, id)?.ok_or(SessionStoreError::NotFound(id))?;
    let task_id = before.record.task_id;
    let task_before = TaskSnapshot::read(&tx, task_id)?;
    let session = delete_closed_session_in_transaction(&tx, id, expected, now)?;
    let receipt = HistoryUndoReceipt {
        multi: None,
        id: Some(id),
        committed_at: now.to_owned(),
        adjustment_context: None,
        before: Some(before),
        after: None,
        task_before,
        task_after: TaskSnapshot::read(&tx, task_id)?,
    };
    tx.commit()?;
    Ok((session, receipt))
}

/// Multi-row receipts use the same one-use registry as ordinary history Undo.
/// Both task ledgers and every affected session are checked before any write.
#[derive(Debug)]
struct MultiHistoryUndo {
    before: SessionSnapshot,
    after: Vec<SessionSnapshot>,
    tasks_before: Vec<TaskSnapshot>,
    tasks_after: Vec<TaskSnapshot>,
    contexts_after: Vec<(TaskId, AdjustmentContext)>,
}
impl MultiHistoryUndo {
    fn undo(
        &self,
        conn: &Connection,
        now: &str,
        committed_at: &str,
    ) -> Result<(), HistoryUndoError> {
        let version = instant(now)?;
        if version <= instant(committed_at)? {
            return Err(HistoryUndoError::UnsafeRestore);
        }
        for snapshot in &self.after {
            if SessionSnapshot::read(conn, snapshot.record.id)?.as_ref() != Some(snapshot)
                || version <= instant(&snapshot.record.updated_at)?
            {
                return Err(HistoryUndoError::Changed);
            }
        }
        for task in &self.tasks_after {
            if TaskSnapshot::read(conn, Some(task.id))?.as_ref() != Some(task) {
                return Err(HistoryUndoError::Changed);
            }
        }
        for (task, context) in &self.contexts_after {
            if AdjustmentContext::read(conn, *task)? != *context {
                return Err(HistoryUndoError::Changed);
            }
        }
        // Split's new child must be removed before checking the original
        // envelope. Any later conflicting interval rejects the whole inverse.
        for snapshot in &self.after {
            if snapshot.record.id != self.before.record.id
                && conn.execute(
                    "DELETE FROM sessions WHERE id=?1 AND ended_at IS NOT NULL",
                    [snapshot.record.id.to_string()],
                )? != 1
            {
                return Err(HistoryUndoError::Changed);
            }
        }
        verify_restoration_bounds(conn, &self.before)?;
        restore_session(conn, &self.before, true, now)?;
        for (before, after) in self.tasks_before.iter().zip(&self.tasks_after) {
            restore_adjustments(conn, before, after, None)?;
        }
        Ok(())
    }
}
fn capture_tasks(conn: &Connection, ids: &[TaskId]) -> Result<Vec<TaskSnapshot>, HistoryUndoError> {
    ids.iter()
        .map(|id| TaskSnapshot::read(conn, Some(*id))?.ok_or(HistoryUndoError::Changed))
        .collect()
}
fn multi_receipt(
    conn: &Connection,
    before: SessionSnapshot,
    after_ids: &[SessionId],
    tasks_before: Vec<TaskSnapshot>,
    now: &str,
) -> Result<HistoryUndoReceipt, HistoryUndoError> {
    let ids: Vec<_> = tasks_before.iter().map(|task| task.id).collect();
    let tasks_after = capture_tasks(conn, &ids)?;
    let contexts_after = ids
        .iter()
        .map(|id| Ok((*id, AdjustmentContext::read(conn, *id)?)))
        .collect::<Result<Vec<_>, HistoryUndoError>>()?;
    let after = after_ids
        .iter()
        .map(|id| SessionSnapshot::read(conn, *id)?.ok_or(HistoryUndoError::Changed))
        .collect::<Result<Vec<_>, _>>()?;
    Ok(HistoryUndoReceipt {
        id: Some(before.record.id),
        committed_at: now.into(),
        adjustment_context: None,
        before: Some(before.clone()),
        after: None,
        task_before: None,
        task_after: None,
        multi: Some(MultiHistoryUndo {
            before,
            after,
            tasks_before,
            tasks_after,
            contexts_after,
        }),
    })
}
fn checked_closed(
    conn: &Connection,
    id: SessionId,
    expected: &str,
    now: &str,
) -> Result<SessionSnapshot, HistoryUndoError> {
    let before = SessionSnapshot::read(conn, id)?.ok_or(SessionStoreError::NotFound(id))?;
    if before.record.is_open() {
        return Err(SessionStoreError::OpenSessionMutation(id).into());
    }
    if before.record.updated_at != expected || instant(now)? <= instant(&before.record.updated_at)?
    {
        return Err(HistoryUndoError::Changed);
    }
    Ok(before)
}
fn nanos(value: DateTime<FixedOffset>) -> i128 {
    i128::from(value.timestamp()) * 1_000_000_000 + i128::from(value.timestamp_subsec_nanos())
}
fn scaled_part(total: u64, part: i128, length: i128) -> Result<u64, HistoryUndoError> {
    u64::try_from(
        i128::from(total)
            .checked_mul(part)
            .ok_or(HistoryUndoError::UnsafeRestore)?
            / length,
    )
    .map_err(|_| HistoryUndoError::UnsafeRestore)
}
fn split_snapshots(
    before: &SessionSnapshot,
    cut: &str,
) -> Result<(SessionSnapshot, SessionSnapshot), HistoryUndoError> {
    if uncertain_allocation(&before.history) {
        return Err(HistoryUndoError::InvalidOperation(
            "Cannot split unknown time placement. Review and explicitly resolve its history first.",
        ));
    }
    let cut_instant = instant(cut)?;
    let start = instant(&before.record.started_at)?;
    let end = instant(
        before
            .record
            .ended_at
            .as_deref()
            .ok_or(HistoryUndoError::UnsafeRestore)?,
    )?;
    if cut_instant <= start || cut_instant >= end {
        return Err(HistoryUndoError::InvalidOperation(
            "Choose a split strictly inside the session.",
        ));
    }
    let mut left = before.clone();
    let mut right = before.clone();
    left.record.ended_at = Some(cut.into());
    right.record.started_at = cut.into();
    right.record.id = SessionId::generate();
    right.boundary_effect = None;
    left.history.intervals.clear();
    right.history.intervals.clear();
    let mut previous_end = start;
    for span in &before.history.intervals {
        if !span.observed {
            return Err(HistoryUndoError::InvalidOperation(
                "Cannot split uncertain historical intervals.",
            ));
        }
        let a = instant(
            span.started_at
                .as_deref()
                .ok_or(HistoryUndoError::UnsafeRestore)?,
        )?;
        let b = instant(
            span.ended_at
                .as_deref()
                .ok_or(HistoryUndoError::UnsafeRestore)?,
        )?;
        if a < previous_end || b <= a || b > end {
            return Err(HistoryUndoError::UnsafeRestore);
        }
        previous_end = b;
        if b <= cut_instant {
            left.history.intervals.push(span.clone());
        } else if a >= cut_instant {
            right.history.intervals.push(span.clone());
        } else {
            let length = nanos(b) - nanos(a);
            let part = nanos(cut_instant) - nanos(a);
            let seconds = span
                .credit_between(a, cut_instant)
                .ok_or(HistoryUndoError::UnsafeRestore)?;
            let remaining = span
                .credit_between(cut_instant, b)
                .ok_or(HistoryUndoError::UnsafeRestore)?;
            if seconds.checked_add(remaining) != Some(span.credited_seconds) {
                return Err(HistoryUndoError::UnsafeRestore);
            }
            let allocation_basis = span
                .original_allocation()
                .ok_or(HistoryUndoError::UnsafeRestore)?;
            let elapsed = span.elapsed_ms.ok_or(HistoryUndoError::UnsafeRestore)?;
            let elapsed_left = scaled_part(elapsed, part, length)?;
            if elapsed_left == 0 || elapsed_left == elapsed {
                return Err(HistoryUndoError::InvalidOperation(
                    "Split is too close to an observed interval boundary.",
                ));
            }
            left.history.intervals.push(SessionInterval {
                ended_at: Some(cut.into()),
                credited_seconds: seconds,
                elapsed_ms: Some(elapsed_left),
                allocation_basis: Some(allocation_basis.clone()),
                ..span.clone()
            });
            right.history.intervals.push(SessionInterval {
                started_at: Some(cut.into()),
                credited_seconds: remaining,
                elapsed_ms: Some(elapsed - elapsed_left),
                allocation_basis: Some(allocation_basis),
                ..span.clone()
            });
        }
    }
    let total = |history: &SessionIntervalHistory| {
        history.intervals.iter().try_fold(0u64, |sum, span| {
            sum.checked_add(span.credited_seconds)
                .ok_or(HistoryUndoError::UnsafeRestore)
        })
    };
    left.record.duration_seconds = total(&left.history)?;
    right.record.duration_seconds = total(&right.history)?;
    if left.record.duration_seconds == 0
        || right.record.duration_seconds == 0
        || left
            .record
            .duration_seconds
            .checked_add(right.record.duration_seconds)
            != Some(before.record.duration_seconds)
    {
        return Err(HistoryUndoError::InvalidOperation(
            "Each part must retain at least one credited second.",
        ));
    }
    Ok((left, right))
}

pub fn split_with_undo(
    conn: &mut Connection,
    id: SessionId,
    expected: &str,
    cut: &str,
    now: &str,
) -> Result<(SessionRecord, HistoryUndoReceipt), HistoryUndoError> {
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let before = checked_closed(&tx, id, expected, now)?;
    let tasks = capture_tasks(&tx, &before.record.task_id.into_iter().collect::<Vec<_>>())?;
    if tasks
        .iter()
        .any(|task| task.sessions.iter().any(|row| row.is_open()))
    {
        return Err(HistoryUndoError::InvalidOperation(
            "Stop the task's active session before splitting its history.",
        ));
    }
    let (left, right) = split_snapshots(&before, cut)?;
    verify_restoration_bounds(&tx, &before)?;
    restore_session(&tx, &left, true, now)?;
    restore_session(&tx, &right, false, now)?;
    let result = get_session(&tx, id)?;
    let receipt = multi_receipt(&tx, before, &[id, right.record.id], tasks, now)?;
    tx.commit()?;
    Ok((result, receipt))
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryMovePreview {
    pub session_id: String,
    pub expected_updated_at: String,
    pub source_task_id: String,
    pub destination_task_id: String,
    pub source_task_version: String,
    pub destination_task_version: String,
    pub source_before_seconds: String,
    pub source_after_seconds: String,
    pub destination_before_seconds: String,
    pub destination_after_seconds: String,
    pub source_balance_seconds: String,
    pub destination_balance_seconds: String,
    pub floor_delta_seconds: String,
}
fn task_work(task: &TaskSnapshot) -> Result<i64, HistoryUndoError> {
    if task.sessions.iter().any(|row| row.is_open()) {
        return Err(HistoryUndoError::InvalidOperation(
            "Stop active sessions on both tasks before moving history.",
        ));
    }
    task.sessions
        .iter()
        .filter(|row| row.kind == SessionKind::Work)
        .try_fold(0i64, |sum, row| {
            sum.checked_add(
                i64::try_from(row.duration_seconds).map_err(|_| HistoryUndoError::UnsafeRestore)?,
            )
            .ok_or(HistoryUndoError::UnsafeRestore)
        })
}
fn preview_move(
    conn: &Connection,
    before: &SessionSnapshot,
    destination: TaskId,
) -> Result<(HistoryMovePreview, Vec<TaskSnapshot>), HistoryUndoError> {
    let source = before
        .record
        .task_id
        .ok_or(HistoryUndoError::InvalidOperation(
            "Only work sessions can move to another task.",
        ))?;
    if before.record.kind != SessionKind::Work
        || before.record.is_open()
        || source == destination
        || before.record.duration_seconds == 0
    {
        return Err(HistoryUndoError::InvalidOperation(
            "Choose a different destination for a closed work session.",
        ));
    }
    let source_context = AdjustmentContext::read(conn, source)?;
    let dest_context = AdjustmentContext::read(conn, destination)?;
    if dest_context.task_archived.is_some() || dest_context.list_archived.is_some() {
        return Err(HistoryUndoError::InvalidOperation(
            "The destination task or list is archived.",
        ));
    }
    let tasks = capture_tasks(conn, &[source, destination])?;
    let a = task_work(&tasks[0])?;
    let b = task_work(&tasks[1])?;
    let seconds = i64::try_from(before.record.duration_seconds)
        .map_err(|_| HistoryUndoError::UnsafeRestore)?;
    let a_balance = tasks[0].balance();
    let b_balance = tasks[1].balance();
    let checked = |x: i64, y: i64| x.checked_add(y).ok_or(HistoryUndoError::UnsafeRestore);
    let a_before = checked(a, a_balance)?;
    let b_before = checked(b, b_balance)?;
    if a_before < 0 || b_before < 0 {
        return Err(HistoryUndoError::UnsafeRestore);
    }
    let a_raw = a
        .checked_sub(seconds)
        .filter(|n| *n >= 0)
        .ok_or(HistoryUndoError::UnsafeRestore)?;
    let a_after = checked(a_raw, a_balance)?;
    let b_after = checked(checked(b, seconds)?, b_balance)?;
    Ok((
        HistoryMovePreview {
            session_id: before.record.id.to_string(),
            expected_updated_at: before.record.updated_at.clone(),
            source_task_id: source.to_string(),
            destination_task_id: destination.to_string(),
            source_task_version: source_context.task_version,
            destination_task_version: dest_context.task_version,
            source_before_seconds: a_before.to_string(),
            source_after_seconds: a_after.max(0).to_string(),
            destination_before_seconds: b_before.to_string(),
            destination_after_seconds: b_after.to_string(),
            source_balance_seconds: a_balance.to_string(),
            destination_balance_seconds: b_balance.to_string(),
            floor_delta_seconds: (-i128::from(a_after.min(0))).to_string(),
        },
        tasks,
    ))
}
pub fn preview_history_move(
    conn: &Connection,
    id: SessionId,
    expected: &str,
    destination: TaskId,
) -> Result<HistoryMovePreview, HistoryUndoError> {
    let tx = conn.unchecked_transaction()?;
    let before = SessionSnapshot::read(&tx, id)?.ok_or(SessionStoreError::NotFound(id))?;
    if before.record.updated_at != expected {
        return Err(HistoryUndoError::Changed);
    }
    let (preview, _) = preview_move(&tx, &before, destination)?;
    tx.commit()?;
    Ok(preview)
}
pub fn move_with_undo(
    conn: &mut Connection,
    id: SessionId,
    expected: &str,
    destination: TaskId,
    expected_preview: &HistoryMovePreview,
    confirm_floor: bool,
    now: &str,
) -> Result<(SessionRecord, HistoryUndoReceipt), HistoryUndoError> {
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let before = checked_closed(&tx, id, expected, now)?;
    let (preview, tasks) = preview_move(&tx, &before, destination)?;
    if &preview != expected_preview {
        return Err(HistoryUndoError::Changed);
    }
    if preview.floor_delta_seconds != "0" && !confirm_floor {
        return Err(HistoryUndoError::InvalidOperation(
            "Confirm the displayed source adjustment before moving.",
        ));
    }
    verify_restoration_bounds(&tx, &before)?;
    if tx.execute("UPDATE sessions SET task_id=?2,updated_at=?3 WHERE id=?1 AND ended_at IS NOT NULL AND updated_at=?4",
        params![id.to_string(),destination.to_string(),now,expected])?!=1 {return Err(HistoryUndoError::Changed);}
    // The existing floor writer annotates the exact appended event. It is
    // called only after the user has confirmed its recomputed preview.
    if preview.floor_delta_seconds != "0" {
        super::sessions::preserve_nonnegative_time_taken_after_history_mutation(
            &tx,
            &before.record,
            now,
        )?;
    }
    let result = get_session(&tx, id)?;
    let receipt = multi_receipt(&tx, before, &[id], tasks, now)?;
    tx.commit()?;
    Ok((result, receipt))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::{lists::NewListInput, model::PlanningLane, tasks::NewTaskInput};
    use crate::persistence::history_mutations::create_history_session;
    use crate::persistence::{lists::create_list, run_migrations, tasks::create_task};

    const T0: &str = "2026-09-04T10:00:00Z";
    const T1: &str = "2026-09-04T10:01:00Z";
    const T2: &str = "2026-09-04T10:02:00Z";
    const T3: &str = "2026-09-04T10:03:00Z";
    const T4: &str = "2026-09-04T10:04:00Z";
    const T5: &str = "2026-09-04T10:05:00Z";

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

    fn midnight_credit(conn: &Connection) -> (u64, u64, u64, u64) {
        use crate::reporting::{report_history_snapshot, ReportRange};
        let range = |start: &str, end: &str| ReportRange {
            start_at: start.into(),
            end_at: end.into(),
            list_ids: vec![],
        };
        let history =
            report_history_snapshot(conn, range("2026-09-04T00:00:00Z", "2026-09-06T00:00:00Z"))
                .unwrap();
        let attributed = history.period_attribution("UTC").unwrap();
        let before =
            report_history_snapshot(conn, range("2026-09-04T00:00:00Z", "2026-09-05T00:00:00Z"))
                .unwrap()
                .period_credit()
                .unwrap()
                .observed_work_seconds;
        let after =
            report_history_snapshot(conn, range("2026-09-05T00:00:00Z", "2026-09-06T00:00:00Z"))
                .unwrap()
                .period_credit()
                .unwrap()
                .observed_work_seconds;
        assert_eq!(
            attributed.days["2026-09-04"].credit.observed_work_seconds,
            before
        );
        assert_eq!(
            attributed.days["2026-09-05"].credit.observed_work_seconds,
            after
        );
        assert_eq!(attributed.totals.observed_work_seconds, before + after);
        (
            before,
            after,
            attributed.work_by_hour[23],
            attributed.work_by_hour[0],
        )
    }

    #[test]
    fn fractional_split_preserves_midnight_and_hour_credit_through_move_and_undo() {
        let (mut conn, a, b) = fixture();
        let original = create_history_session(
            &mut conn,
            a,
            "2026-09-04T23:59:58.500Z",
            "2026-09-05T00:00:01.400Z",
            2,
            "2026-09-05T01:00:00Z",
        )
        .unwrap();
        assert_eq!(midnight_credit(&conn), (1, 1, 1, 1));
        let cut = "2026-09-05T00:00:01.000Z";
        let (left, split) = split_with_undo(
            &mut conn,
            original.id,
            &original.updated_at,
            cut,
            "2026-09-05T01:01:00Z",
        )
        .unwrap();
        assert_eq!(left.duration_seconds, 1);
        assert_eq!(midnight_credit(&conn), (1, 1, 1, 1));
        split.undo(&mut conn, "2026-09-05T01:02:00Z").unwrap();
        let original = get_session(&conn, original.id).unwrap();
        assert!(interval_history(&conn, &original).unwrap().intervals[0]
            .allocation_basis
            .is_none());
        assert_eq!(midnight_credit(&conn), (1, 1, 1, 1));

        let (left, _) = split_with_undo(
            &mut conn,
            original.id,
            &original.updated_at,
            cut,
            "2026-09-05T01:03:00Z",
        )
        .unwrap();
        let basis = interval_history(&conn, &left).unwrap().intervals[0]
            .allocation_basis
            .clone();
        assert!(basis.is_some());
        let preview = preview_history_move(&conn, left.id, &left.updated_at, b).unwrap();
        let (moved, receipt) = move_with_undo(
            &mut conn,
            left.id,
            &left.updated_at,
            b,
            &preview,
            false,
            "2026-09-05T01:04:00Z",
        )
        .unwrap();
        assert_eq!(moved.task_id, Some(b));
        assert_eq!(midnight_credit(&conn), (1, 1, 1, 1));
        receipt.undo(&mut conn, "2026-09-05T01:05:00Z").unwrap();
        let restored = get_session(&conn, left.id).unwrap();
        assert_eq!(restored.task_id, Some(a));
        assert_eq!(
            interval_history(&conn, &restored).unwrap().intervals[0].allocation_basis,
            basis
        );
        assert_eq!(midnight_credit(&conn), (1, 1, 1, 1));
    }

    #[test]
    fn nested_fractional_splits_keep_original_allocation_basis() {
        let (mut conn, a, _) = fixture();
        let original = create_history_session(
            &mut conn,
            a,
            "2026-09-04T23:59:58.500Z",
            "2026-09-05T00:00:04.400Z",
            5,
            "2026-09-05T01:00:00Z",
        )
        .unwrap();
        assert_eq!(midnight_credit(&conn), (1, 4, 1, 4));
        let (left, _) = split_with_undo(
            &mut conn,
            original.id,
            &original.updated_at,
            "2026-09-05T00:00:03.500Z",
            "2026-09-05T01:01:00Z",
        )
        .unwrap();
        assert_eq!(left.duration_seconds, 4);
        let (left, nested) = split_with_undo(
            &mut conn,
            left.id,
            &left.updated_at,
            "2026-09-05T00:00:01.000Z",
            "2026-09-05T01:02:00Z",
        )
        .unwrap();
        assert_eq!(left.duration_seconds, 2);
        let rows = sessions_for_task(&conn, a).unwrap();
        assert_eq!(rows.len(), 3);
        for row in rows {
            let history = interval_history(&conn, &row).unwrap();
            let basis = history.intervals[0].allocation_basis.as_ref().unwrap();
            assert_eq!(basis.started_at, original.started_at);
            assert_eq!(Some(basis.ended_at.as_str()), original.ended_at.as_deref());
            assert_eq!(basis.credited_seconds, 5);
        }
        assert_eq!(midnight_credit(&conn), (1, 4, 1, 4));
        nested.undo(&mut conn, "2026-09-05T01:03:00Z").unwrap();
        assert_eq!(sessions_for_task(&conn, a).unwrap().len(), 2);
        assert_eq!(midnight_credit(&conn), (1, 4, 1, 4));
    }

    #[test]
    fn split_and_move_preserve_110_seconds_and_undo_both_ledgers() {
        let (mut conn, a, b) = fixture();
        let start = T0;
        let cut = "2026-09-04T10:00:35Z";
        let end = "2026-09-04T10:01:50Z";
        let original = create_history_session(&mut conn, a, start, end, 110, T2).unwrap();
        let (left, split) =
            split_with_undo(&mut conn, original.id, &original.updated_at, cut, T3).unwrap();
        let rows = sessions_for_task(&conn, a).unwrap();
        assert_eq!(rows.len(), 2);
        assert_eq!(left.duration_seconds, 35);
        let right = rows.iter().find(|row| row.id != left.id).unwrap().clone();
        assert_eq!(right.duration_seconds, 75);
        assert_eq!(
            interval_history(&conn, &right).unwrap().original_source,
            "manual"
        );
        assert_eq!(
            interval_history(&conn, &left).unwrap().intervals[0].credited_seconds,
            35
        );
        let preview = preview_history_move(&conn, right.id, &right.updated_at, b).unwrap();
        let (moved, receipt) = move_with_undo(
            &mut conn,
            right.id,
            &right.updated_at,
            b,
            &preview,
            false,
            T4,
        )
        .unwrap();
        assert_eq!(moved.id, right.id);
        assert_eq!(moved.task_id, Some(b));
        assert_eq!(sessions_for_task(&conn, a).unwrap()[0].duration_seconds, 35);
        assert_eq!(sessions_for_task(&conn, b).unwrap()[0].duration_seconds, 75);
        assert!(
            split.undo(&mut conn, T5).is_err(),
            "new move conflicts with old split receipt"
        );
        receipt.undo(&mut conn, T5).unwrap();
        assert_eq!(
            sessions_for_task(&conn, a)
                .unwrap()
                .iter()
                .map(|row| row.duration_seconds)
                .sum::<u64>(),
            110
        );
        assert!(sessions_for_task(&conn, b).unwrap().is_empty());
    }
    #[test]
    fn split_inverse_and_move_floor_confirmation_and_atomic_failure() {
        let (mut conn, a, b) = fixture();
        let original = create_history_session(&mut conn, a, T0, T2, 120, T2).unwrap();
        let (_, split) =
            split_with_undo(&mut conn, original.id, &original.updated_at, T1, T3).unwrap();
        split.undo(&mut conn, T4).unwrap();
        let restored = get_session(&conn, original.id).unwrap();
        assert_eq!(restored.duration_seconds, 120);
        assert_eq!(sessions_for_task(&conn, a).unwrap().len(), 1);
        conn.execute(
            "UPDATE tasks SET manual_time_adjustment_seconds=-90 WHERE id=?1",
            [a.to_string()],
        )
        .unwrap();
        let prior = adjustments_for_task(&conn, a).unwrap();
        let preview = preview_history_move(&conn, restored.id, &restored.updated_at, b).unwrap();
        assert_eq!(preview.floor_delta_seconds, "90");
        assert_eq!(preview.source_after_seconds, "0");
        assert!(move_with_undo(
            &mut conn,
            restored.id,
            &restored.updated_at,
            b,
            &preview,
            false,
            T5
        )
        .is_err());
        assert_eq!(get_session(&conn, restored.id).unwrap().task_id, Some(a));
        // Fail the second effect after the move row has been updated.
        conn.execute_batch("CREATE TRIGGER reject_floor BEFORE UPDATE OF manual_time_adjustment_seconds ON tasks BEGIN SELECT RAISE(ABORT,'test failure'); END;").unwrap();
        assert!(move_with_undo(
            &mut conn,
            restored.id,
            &restored.updated_at,
            b,
            &preview,
            true,
            T5
        )
        .is_err());
        assert_eq!(get_session(&conn, restored.id).unwrap(), restored);
        assert_eq!(adjustments_for_task(&conn, a).unwrap(), prior);
        conn.execute_batch("DROP TRIGGER reject_floor").unwrap();
        let (_, receipt) = move_with_undo(
            &mut conn,
            restored.id,
            &restored.updated_at,
            b,
            &preview,
            true,
            T5,
        )
        .unwrap();
        receipt.undo(&mut conn, "2026-09-04T10:06:00Z").unwrap();
        assert_eq!(adjustments_for_task(&conn, a).unwrap(), prior);
        assert_eq!(get_session(&conn, restored.id).unwrap().task_id, Some(a));
    }

    #[test]
    fn undo_add_edit_delete_preserves_identity_and_allocations() {
        let (mut conn, a, _) = fixture();
        let (added, add) = create_with_undo(&mut conn, a, T0, T1, 60, T2).unwrap();
        add.undo(&mut conn, T3).unwrap();
        assert!(matches!(
            get_session(&conn, added.id),
            Err(SessionStoreError::NotFound(_))
        ));
        assert!(matches!(
            add.undo(&mut conn, T4),
            Err(HistoryUndoError::Changed)
        ));

        let original = create_history_session(&mut conn, a, T0, T2, 120, T3).unwrap();
        let (edited, edit) = edit_with_undo(
            &mut conn,
            original.id,
            &original.updated_at,
            T0,
            T1,
            60,
            false,
            T4,
        )
        .unwrap();
        edit.undo(&mut conn, T5).unwrap();
        let restored = get_session(&conn, original.id).unwrap();
        assert_eq!(restored.id, original.id);
        assert_eq!(restored.source, original.source);
        assert_eq!(restored.duration_seconds, 120);
        assert_ne!(restored.updated_at, edited.updated_at);
        let history = interval_history(&conn, &restored).unwrap();
        assert_eq!(history.original_source, "manual");
        assert_eq!(history.intervals[0].credited_seconds, 120);
        assert_eq!(history.unallocated_seconds, 0);
        let (_, deletion) = delete_with_undo(
            &mut conn,
            restored.id,
            &restored.updated_at,
            "2026-09-04T10:06:00Z",
        )
        .unwrap();
        deletion.undo(&mut conn, "2026-09-04T10:07:00Z").unwrap();
        assert_eq!(
            get_session(&conn, original.id).unwrap().duration_seconds,
            120
        );
    }

    #[test]
    fn undo_rejects_new_overlap_and_same_task_changes() {
        let (mut conn, a, b) = fixture();
        let original = create_history_session(&mut conn, a, T0, T1, 60, T2).unwrap();
        let (_, receipt) =
            delete_with_undo(&mut conn, original.id, &original.updated_at, T3).unwrap();
        let other = create_history_session(&mut conn, b, T0, T1, 60, T4).unwrap();
        assert!(matches!(
            receipt.undo(&mut conn, T5),
            Err(HistoryUndoError::Mutation(
                HistoryMutationError::Overlap { .. }
            ))
        ));
        assert_eq!(get_session(&conn, other.id).unwrap(), other);
        assert!(matches!(
            get_session(&conn, original.id),
            Err(SessionStoreError::NotFound(_))
        ));
        create_history_session(&mut conn, a, T1, T2, 60, T4).unwrap();
        assert!(matches!(
            receipt.undo(&mut conn, T5),
            Err(HistoryUndoError::Changed)
        ));
    }

    #[test]
    fn undo_preserves_observed_paused_gap_and_original_focus_provenance() {
        use crate::timer::{runtime::TimerRuntime, TimerMode};
        let (mut conn, a, b) = fixture();
        let mut runtime = TimerRuntime::new();
        runtime
            .start_task(&mut conn, a, TimerMode::CountUp, 0, T0)
            .unwrap();
        runtime.pause(&mut conn, 60_000, T1).unwrap();
        runtime.resume(&mut conn, 120_000, T2).unwrap();
        let original = runtime
            .complete_task(&mut conn, 180_000, T3)
            .unwrap()
            .closed_session;
        let prior = interval_history(&conn, &original).unwrap();
        assert_eq!(original.duration_seconds, 120);
        assert_eq!(prior.unallocated_seconds, 0);
        let gap = create_history_session(&mut conn, b, T1, T2, 60, T4).unwrap();
        let (_, receipt) = edit_with_undo(
            &mut conn,
            original.id,
            &original.updated_at,
            T3,
            T4,
            60,
            true,
            T5,
        )
        .unwrap();
        receipt.undo(&mut conn, "2026-09-04T10:06:00Z").unwrap();
        let restored = get_session(&conn, original.id).unwrap();
        assert_eq!(restored.duration_seconds, 120);
        assert_eq!(restored.source, original.source);
        let history = interval_history(&conn, &restored).unwrap();
        assert_eq!(history.original_source, prior.original_source);
        assert_eq!(history.unallocated_seconds, 0);
        let shape = |value: &SessionIntervalHistory| {
            value
                .intervals
                .iter()
                .map(|span| {
                    (
                        span.started_at.clone(),
                        span.ended_at.clone(),
                        span.elapsed_ms,
                        span.credited_seconds,
                        span.observed,
                    )
                })
                .collect::<Vec<_>>()
        };
        assert_eq!(shape(&history), shape(&prior));
        assert_eq!(get_session(&conn, gap.id).unwrap(), gap);
    }

    #[test]
    fn repeated_local_hour_uses_distinct_instants() {
        let (mut conn, a, b) = fixture();
        let first = create_history_session(
            &mut conn,
            a,
            "2026-10-25T03:10:00+03:00",
            "2026-10-25T03:20:00+03:00",
            600,
            "2026-10-25T05:00:00+02:00",
        )
        .unwrap();
        let second = create_history_session(
            &mut conn,
            b,
            "2026-10-25T03:10:00+02:00",
            "2026-10-25T03:20:00+02:00",
            600,
            "2026-10-25T05:01:00+02:00",
        )
        .unwrap();
        assert!(matches!(create_history_session(&mut conn,b,
            "2026-10-25T00:15:00Z","2026-10-25T00:16:00Z",60,"2026-10-25T05:02:00+02:00"),
            Err(HistoryMutationError::Overlap{session_id,..}) if session_id==first.id));
        let (_, receipt) = delete_with_undo(
            &mut conn,
            first.id,
            &first.updated_at,
            "2026-10-25T05:02:00+02:00",
        )
        .unwrap();
        receipt
            .undo(&mut conn, "2026-10-25T05:03:00+02:00")
            .unwrap();
        assert_eq!(
            get_session(&conn, first.id).unwrap().started_at,
            first.started_at
        );
        assert_eq!(get_session(&conn, second.id).unwrap(), second);
    }

    #[test]
    fn undo_deleted_break_restores_decision_without_replaying_notification() {
        use crate::persistence::{
            pomodoro_effects::claim_pending_notifications,
            sessions::{close_session, open_focus_break_session},
        };
        for claimed in [None, Some(T1)] {
            let (mut conn, a, _) = fixture();
            let opened = open_focus_break_session(&mut conn, None, T0).unwrap();
            let closed = close_session(&mut conn, opened.id, 60, T1).unwrap();
            let next = create_history_session(&mut conn, a, T1, T2, 60, T2).unwrap();
            conn.execute("INSERT INTO pomodoro_boundary_effects
                (session_id,effect_kind,decided_at,notification_claimed_at) VALUES (?1,'break_finished',?2,?3)",
                params![closed.id.to_string(),T1,claimed]).unwrap();
            let (_, receipt) =
                delete_with_undo(&mut conn, closed.id, &closed.updated_at, T3).unwrap();
            receipt.undo(&mut conn, T4).unwrap();
            let restored = SessionSnapshot::read(&conn, closed.id).unwrap().unwrap();
            assert_eq!(restored.record.kind, closed.kind);
            assert_eq!(restored.record.duration_seconds, 60);
            assert_eq!(
                restored.boundary_effect,
                Some((
                    "break_finished".to_owned(),
                    T1.to_owned(),
                    Some(claimed.unwrap_or(T4).to_owned())
                ))
            );
            assert!(claim_pending_notifications(&mut conn, T5)
                .unwrap()
                .is_empty());
            assert_eq!(get_session(&conn, next.id).unwrap(), next);
        }
    }

    #[test]
    fn undo_restores_exact_floor_chain_and_rejects_new_adjustment() {
        let (mut conn, a, _) = fixture();
        let original = create_history_session(&mut conn, a, T0, T2, 120, T2).unwrap();
        conn.execute(
            "UPDATE tasks SET manual_time_adjustment_seconds=-90 WHERE id=?1",
            [a.to_string()],
        )
        .unwrap();
        let prior = adjustments_for_task(&conn, a).unwrap();
        let (edited, receipt) = edit_with_undo(
            &mut conn,
            original.id,
            &original.updated_at,
            T0,
            T1,
            60,
            false,
            T3,
        )
        .unwrap();
        assert_eq!(
            adjustments_for_task(&conn, a)
                .unwrap()
                .last()
                .unwrap()
                .balance_after,
            -60
        );
        receipt.undo(&mut conn, T4).unwrap();
        assert_eq!(adjustments_for_task(&conn, a).unwrap(), prior);
        assert_eq!(
            get_session(&conn, original.id).unwrap().duration_seconds,
            120
        );
        assert_ne!(
            get_session(&conn, original.id).unwrap().updated_at,
            edited.updated_at
        );
        let restored = get_session(&conn, original.id).unwrap();
        let (_, deletion) =
            delete_with_undo(&mut conn, restored.id, &restored.updated_at, T5).unwrap();
        conn.execute(
            "UPDATE tasks SET manual_time_adjustment_seconds=10 WHERE id=?1",
            [a.to_string()],
        )
        .unwrap();
        assert!(matches!(
            deletion.undo(&mut conn, "2026-09-04T10:06:00Z"),
            Err(HistoryUndoError::Changed)
        ));
        assert_eq!(
            adjustments_for_task(&conn, a)
                .unwrap()
                .last()
                .unwrap()
                .balance_after,
            10
        );
    }
}
