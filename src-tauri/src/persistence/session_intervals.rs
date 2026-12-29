//! Canonical session interval ledger. Existing session seconds remain the
//! accounting authority; any missing/uncertain credit is explicitly unallocated.
use crate::domain::ids::SessionId;
use crate::domain::sessions::{SessionKind, SessionRecord};
use chrono::DateTime;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SessionInterval {
    pub id: i64,
    pub started_at: Option<String>,
    pub ended_at: Option<String>,
    pub elapsed_ms: Option<u64>,
    pub credited_seconds: u64,
    pub observed: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SessionIntervalHistory {
    pub original_source: String,
    pub legacy: bool,
    pub intervals: Vec<SessionInterval>,
    /// Includes both explicitly uncertain spans and old unlocated credit.
    pub unallocated_seconds: u64,
}

/// Both wall samples are actual observations. Only agreeably ticking spans
/// can be allocated; a clock discontinuity or excluded sleep is not spread
/// over the gap. A 50ms sampling tolerance allows wall/monotonic clock reads
/// taken a few milliseconds apart without altering their observed endpoints.
const CLOCK_SAMPLE_TOLERANCE_MS: u64 = 50;

fn checkpoint_total(value: &Value, kind: SessionKind) -> Option<(u64, bool)> {
    let state = value.get("state")?;
    match (kind, state.get("kind")?.as_str()?) {
        (SessionKind::Work, "work") => {
            let ticking = matches!(
                state.get("phase")?.as_str()?,
                "running" | "overtime_running"
            );
            Some((state.get("total_work_ms")?.as_u64()?, ticking))
        }
        (SessionKind::Break, "break") => Some((
            value
                .get("committed_break_ms")?
                .as_u64()?
                .checked_add(state.get("elapsed_ms")?.as_u64()?)?,
            true,
        )),
        (SessionKind::Break, "rest") => Some((state.get("elapsed_ms")?.as_u64()?, true)),
        _ => None,
    }
}

pub(crate) fn checkpoint_elapsed_total(payload: &str, kind: SessionKind) -> Option<u64> {
    checkpoint_total(&serde_json::from_str(payload).ok()?, kind).map(|(value, _)| value)
}

fn wall_elapsed_ms(start: &str, end: &str) -> Option<u64> {
    let start = DateTime::parse_from_rfc3339(start).ok()?;
    let end = DateTime::parse_from_rfc3339(end).ok()?;
    if end <= start {
        return None;
    }
    u64::try_from((end - start).num_milliseconds()).ok()
}

fn insert_interval(
    conn: &Connection,
    session_id: SessionId,
    credited_seconds: u64,
    elapsed_ms: Option<u64>,
    observed_bounds: Option<(&str, &str)>,
) -> rusqlite::Result<()> {
    if credited_seconds == 0 && elapsed_ms.unwrap_or(0) == 0 {
        return Ok(());
    }
    let credit = i64::try_from(credited_seconds).map_err(|_| rusqlite::Error::InvalidQuery)?;
    let elapsed = elapsed_ms
        .map(i64::try_from)
        .transpose()
        .map_err(|_| rusqlite::Error::InvalidQuery)?;
    let (start, end, placement) = match observed_bounds {
        Some((start, end)) => (Some(start), Some(end), "observed"),
        None => (None, None, "unallocated"),
    };
    conn.execute(
        "INSERT INTO session_time_intervals (session_id, started_at, ended_at, elapsed_ms, credited_seconds, placement)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![session_id.to_string(), start, end, elapsed, credit, placement],
    )?;
    Ok(())
}

/// Called before changing the bound session/checkpoint in the same transaction.
pub(crate) fn record_runtime_interval(
    conn: &Connection,
    session: &SessionRecord,
    next_seconds: u64,
    next_total_ms: Option<u64>,
    now: &str,
) -> rusqlite::Result<()> {
    let credit = next_seconds
        .checked_sub(session.duration_seconds)
        .ok_or(rusqlite::Error::InvalidQuery)?;
    let (payload, previous_wall): (String, String) = conn.query_row(
        "SELECT payload_json, updated_at FROM timer_runtime_checkpoint WHERE singleton = 1 AND session_id = ?1",
        [session.id.to_string()], |row| Ok((row.get(0)?, row.get(1)?)),
    )?;
    let previous = serde_json::from_str::<Value>(&payload)
        .ok()
        .and_then(|v| checkpoint_total(&v, session.kind));
    let elapsed_ms = previous
        .zip(next_total_ms)
        .and_then(|((before, _), after)| after.checked_sub(before));
    let observed = match (previous, elapsed_ms, wall_elapsed_ms(&previous_wall, now)) {
        (Some((_, true)), Some(elapsed), Some(wall))
            if elapsed > 0 && wall.abs_diff(elapsed) <= CLOCK_SAMPLE_TOLERANCE_MS =>
        {
            Some((previous_wall.as_str(), now))
        }
        _ => None,
    };
    insert_interval(conn, session.id, credit, elapsed_ms, observed)
}

/// A user-entered interval is a real asserted span only when its duration
/// agrees with its bounds. Legacy mismatched edit inputs remain unallocated.
pub(crate) fn record_explicit_interval(
    conn: &Connection,
    session: &SessionRecord,
) -> rusqlite::Result<()> {
    let Some(end) = session.ended_at.as_deref() else {
        return Ok(());
    };
    let elapsed = wall_elapsed_ms(&session.started_at, end);
    let observed = elapsed
        .filter(|ms| *ms > 0 && *ms / 1000 == session.duration_seconds)
        .map(|_| (session.started_at.as_str(), end));
    insert_interval(
        conn,
        session.id,
        session.duration_seconds,
        elapsed.filter(|_| observed.is_some()),
        observed,
    )
}

pub fn interval_history(
    conn: &Connection,
    session: &SessionRecord,
) -> rusqlite::Result<SessionIntervalHistory> {
    interval_history_by_id(conn, session.id, session.duration_seconds)
}

pub(crate) fn interval_history_by_id(
    conn: &Connection,
    session_id: SessionId,
    duration_seconds: u64,
) -> rusqlite::Result<SessionIntervalHistory> {
    let (original_source, legacy): (String, bool) = conn.query_row(
        "SELECT original_source, legacy FROM session_history_origin WHERE session_id = ?1",
        [session_id.to_string()],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )?;
    let mut statement = conn.prepare(
        "SELECT id, started_at, ended_at, elapsed_ms, credited_seconds, placement
         FROM session_time_intervals WHERE session_id = ?1 ORDER BY id",
    )?;
    let rows = statement.query_map([session_id.to_string()], |row| {
        let placement: String = row.get(5)?;
        Ok(SessionInterval {
            id: row.get(0)?,
            started_at: row.get(1)?,
            ended_at: row.get(2)?,
            elapsed_ms: row.get(3)?,
            credited_seconds: row.get(4)?,
            observed: placement == "observed",
        })
    })?;
    let mut intervals = Vec::new();
    let mut recorded = 0u64;
    let mut located = 0u64;
    for row in rows {
        let row = row?;
        recorded = recorded
            .checked_add(row.credited_seconds)
            .ok_or(rusqlite::Error::InvalidQuery)?;
        if row.observed {
            if row
                .started_at
                .as_deref()
                .zip(row.ended_at.as_deref())
                .and_then(|(start, end)| wall_elapsed_ms(start, end))
                .is_none()
            {
                return Err(rusqlite::Error::InvalidQuery);
            }
            located = located
                .checked_add(row.credited_seconds)
                .ok_or(rusqlite::Error::InvalidQuery)?;
        }
        intervals.push(row);
    }
    if recorded > duration_seconds {
        return Err(rusqlite::Error::InvalidQuery);
    }
    Ok(SessionIntervalHistory {
        original_source,
        legacy,
        intervals,
        unallocated_seconds: duration_seconds
            .checked_sub(located)
            .ok_or(rusqlite::Error::InvalidQuery)?,
    })
}
