//! Canonical signed adjustment history. No adjustment becomes a work session.
use crate::domain::ids::TaskId;
use chrono::DateTime;
use rusqlite::{params, Connection};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TimeAdjustment {
    pub id: i64,
    pub task_id: TaskId,
    pub balance_before: i64,
    pub balance_after: i64,
    pub occurred_at: Option<String>,
    pub provenance: String,
}

impl TimeAdjustment {
    pub fn delta_seconds(&self) -> i128 {
        i128::from(self.balance_after) - i128::from(self.balance_before)
    }
}

/// Annotate exactly the trigger-created balance change. Caller must hold the
/// same write transaction as the task update; failure rolls back both.
pub(crate) fn annotate_adjustment(
    conn: &Connection,
    task_id: TaskId,
    before: i64,
    after: i64,
    now: &str,
    provenance: &str,
) -> rusqlite::Result<()> {
    if before == after {
        return Ok(());
    }
    if DateTime::parse_from_rfc3339(now).is_err()
        || !matches!(provenance, "manual" | "history_floor")
    {
        return Err(rusqlite::Error::InvalidQuery);
    }
    let changed = conn.execute(
        "UPDATE task_time_adjustments SET occurred_at = ?1, provenance = ?2
         WHERE id = (SELECT MAX(id) FROM task_time_adjustments WHERE task_id = ?3)
           AND task_id = ?3 AND balance_before = ?4 AND balance_after = ?5
           AND provenance = 'unattributed' AND occurred_at IS NULL",
        params![now, provenance, task_id.to_string(), before, after],
    )?;
    if changed != 1 {
        return Err(rusqlite::Error::QueryReturnedNoRows);
    }
    Ok(())
}

pub fn adjustments_for_task(
    conn: &Connection,
    task_id: TaskId,
) -> rusqlite::Result<Vec<TimeAdjustment>> {
    let current: i64 = conn.query_row(
        "SELECT manual_time_adjustment_seconds FROM tasks WHERE id = ?1",
        [task_id.to_string()],
        |row| row.get(0),
    )?;
    let mut statement = conn.prepare(
        "SELECT id, balance_before, balance_after, occurred_at, provenance
         FROM task_time_adjustments WHERE task_id = ?1 ORDER BY id",
    )?;
    let rows = statement.query_map([task_id.to_string()], |row| {
        Ok(TimeAdjustment {
            id: row.get(0)?,
            task_id,
            balance_before: row.get(1)?,
            balance_after: row.get(2)?,
            occurred_at: row.get(3)?,
            provenance: row.get(4)?,
        })
    })?;
    let mut history = Vec::new();
    let mut balance = 0;
    for row in rows {
        let row = row?;
        if row.balance_before != balance
            || row
                .occurred_at
                .as_ref()
                .is_some_and(|date| DateTime::parse_from_rfc3339(date).is_err())
        {
            return Err(rusqlite::Error::InvalidQuery);
        }
        balance = row.balance_after;
        history.push(row);
    }
    if balance != current {
        return Err(rusqlite::Error::InvalidQuery);
    }
    Ok(history)
}
