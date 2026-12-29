//! Durable, occurrence-local alert rules and the shared notification inbox.
use crate::domain::ids::TaskId;
use crate::domain::tasks::TaskRecord;
use crate::persistence::task_schedule_edit::TaskScheduleEditError as EditError;
use crate::persistence::tasks::get_task;
use crate::scheduling::{day_start, deadline_instant, resolve_local_datetime_strict};
use chrono::{NaiveDate, NaiveTime};
use rusqlite::{params, Connection, TransactionBehavior};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

type Failure = Box<dyn std::error::Error>;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "basis", rename_all = "snake_case", deny_unknown_fields)]
pub enum AlertRule {
    Absolute {
        date: String,
        time: String,
        timezone: String,
    },
    DoDate {
        minutes: u32,
    },
    Deadline {
        minutes: u32,
    },
}

pub(crate) fn instant(date: &str, time: &str, zone: &str) -> Result<i64, EditError> {
    let d =
        NaiveDate::parse_from_str(date, "%Y-%m-%d").map_err(|_| EditError::InvalidScheduleDate)?;
    let t = NaiveTime::parse_from_str(time, "%H:%M").map_err(|_| EditError::InvalidScheduleTime)?;
    if d.format("%Y-%m-%d").to_string() != date
        || t.format("%H:%M").to_string() != time
        || zone.trim() != zone
    {
        return Err(EditError::InvalidAlert);
    }
    resolve_local_datetime_strict(d, t, zone)
        .map(|v| v.as_millisecond())
        .map_err(EditError::Scheduling)
}

impl AlertRule {
    fn basis(&self) -> &'static str {
        match self {
            Self::Absolute { .. } => "absolute",
            Self::DoDate { .. } => "do_date",
            Self::Deadline { .. } => "deadline",
        }
    }
    fn due(&self, task: &TaskRecord, zone: &str) -> Result<Option<i64>, EditError> {
        let (base, minutes) = match self {
            Self::Absolute {
                date,
                time,
                timezone,
            } => return instant(date, time, timezone).map(Some),
            Self::DoDate { minutes } => {
                let Some(date) = task.scheduled_local_date.as_deref() else {
                    return Ok(None);
                };
                let base = match (&task.scheduled_local_time, &task.schedule_timezone) {
                    (Some(time), Some(tz)) => instant(date, time, tz)?,
                    (None, None) => day_start(
                        NaiveDate::parse_from_str(date, "%Y-%m-%d")
                            .map_err(|_| EditError::InvalidScheduleDate)?,
                        zone,
                    )
                    .map_err(EditError::Scheduling)?
                    .as_millisecond(),
                    _ => return Err(EditError::InvalidAlert),
                };
                (base, *minutes)
            }
            Self::Deadline { minutes } => {
                let Some(at) =
                    deadline_instant(&task.deadline, zone).map_err(EditError::Scheduling)?
                else {
                    return Ok(None);
                };
                (at.as_millisecond(), *minutes)
            }
        };
        base.checked_sub(i64::from(minutes) * 60_000)
            .map(Some)
            .ok_or(EditError::InvalidAlert)
    }
}

pub(crate) fn rules(conn: &Connection, id: TaskId) -> Result<Vec<AlertRule>, EditError> {
    let mut stmt =
        conn.prepare("SELECT rule FROM task_alert_rules WHERE task_id=?1 ORDER BY position")?;
    let rows = stmt.query_map([id.to_string()], |r| r.get::<_, String>(0))?;
    rows.map(|row| serde_json::from_str(&row?).map_err(|_| EditError::InvalidAlert))
        .collect()
}

// The caller holds the schedule write transaction. Keep unchanged rules and their
// delivery state even when their order, a sibling rule or the other date changes.
pub(crate) fn replace(
    conn: &Connection,
    id: TaskId,
    expected: &[AlertRule],
    next: &[AlertRule],
) -> Result<(), EditError> {
    let old = rules(conn, id)?;
    if old != expected {
        return Err(EditError::ExpectedScheduleMismatch(id));
    }
    let key = |rule: &AlertRule| serde_json::to_string(rule).map_err(|_| EditError::InvalidAlert);
    let mut keep = HashSet::new();
    for (index, rule) in next.iter().enumerate() {
        if let AlertRule::Absolute {
            date,
            time,
            timezone,
        } = rule
        {
            instant(date, time, timezone)?;
        }
        let body = key(rule)?;
        if !keep.insert(body.clone()) {
            return Err(EditError::InvalidAlert);
        }
        conn.execute("INSERT INTO task_alert_rules(task_id,rule,basis,position) VALUES(?1,?2,?3,?4)
            ON CONFLICT(task_id,rule) DO UPDATE SET position=excluded.position WHERE position<>excluded.position",
            params![id.to_string(),body,rule.basis(),index as i64])?;
    }
    for rule in &old {
        let body = key(rule)?;
        if !keep.contains(&body) {
            conn.execute(
                "DELETE FROM task_alert_rules WHERE task_id=?1 AND rule=?2",
                params![id.to_string(), body],
            )?;
        }
    }
    Ok(())
}

pub(crate) fn enqueue(
    conn: &Connection,
    task: &str,
    due: i64,
    owner: &str,
    basis: &str,
) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT INTO task_alert_events(task_id,due_ms) VALUES(?1,?2)
        ON CONFLICT(task_id,due_ms) DO NOTHING",
        params![task, due],
    )?;
    conn.execute(
        "INSERT OR IGNORE INTO task_alert_owners(task_id,due_ms,owner,basis) VALUES(?1,?2,?3,?4)",
        params![task, due, owner, basis],
    )?;
    Ok(())
}

pub(crate) fn collect(conn: &Connection, now: i64, zone: &str) -> Result<(), Failure> {
    let mut stmt = conn.prepare(
        "SELECT r.task_id,r.rule,r.next_ms FROM task_alert_rules r
        JOIN tasks t ON t.id=r.task_id JOIN lists l ON l.id=t.list_id
        WHERE r.fired=0 AND t.completed_at IS NULL AND t.archived_at IS NULL
          AND t.recurrence_rule_id IS NULL AND l.archived_at IS NULL ORDER BY r.task_id,r.position",
    )?;
    let rows = stmt
        .query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, Option<i64>>(2)?,
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    let mut loaded: Option<TaskRecord> = None;
    for (task, body, previous) in rows {
        let id = TaskId::parse_str(&task).map_err(|_| "invalid alert task")?;
        if loaded.as_ref().map(|t| t.id) != Some(id) {
            loaded = Some(get_task(conn, id)?);
        }
        let rule: AlertRule = serde_json::from_str(&body)?;
        let at = rule.due(loaded.as_ref().ok_or("missing alert task")?, zone)?;
        let ready = at.is_some_and(|ms| ms <= now);
        if ready || previous != at {
            conn.execute(
                "UPDATE task_alert_rules SET next_ms=?3,fired=?4 WHERE task_id=?1 AND rule=?2",
                params![task, body, at, ready],
            )?;
        }
        if let Some(ms) = at.filter(|_| ready) {
            enqueue(conn, &task, ms, &body, rule.basis())?;
        }
    }
    let mut snoozes = conn.prepare(
        "SELECT e.task_id,e.due_ms,e.snooze_ms,o.owner,o.basis
        FROM task_alert_events e JOIN task_alert_owners o USING(task_id,due_ms)
        JOIN tasks t ON t.id=e.task_id JOIN lists l ON l.id=t.list_id
        WHERE e.snooze_ms<=?1 AND t.completed_at IS NULL AND t.archived_at IS NULL
        AND l.archived_at IS NULL AND t.recurrence_rule_id IS NULL",
    )?;
    let waiting = snoozes
        .query_map([now], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, i64>(1)?,
                r.get::<_, i64>(2)?,
                r.get::<_, String>(3)?,
                r.get::<_, String>(4)?,
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    for (task, old, due, owner, basis) in waiting {
        enqueue(conn, &task, due, &owner, &basis)?;
        conn.execute(
            "UPDATE task_alert_events SET snooze_ms=NULL WHERE task_id=?1 AND due_ms=?2",
            params![task, old],
        )?;
    }
    Ok(())
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct AlertNotice {
    pub token: String,
    pub title: String,
    pub due_ms: i64,
}

pub(crate) fn notices(conn: &Connection, retry_only: bool) -> rusqlite::Result<Vec<AlertNotice>> {
    let mut stmt=conn.prepare("SELECT e.token,t.title,e.due_ms FROM task_alert_events e
        JOIN tasks t ON t.id=e.task_id JOIN lists l ON l.id=t.list_id
        WHERE e.visible=1 AND (?1=0 OR e.retry=1) AND t.completed_at IS NULL AND t.archived_at IS NULL
          AND l.archived_at IS NULL AND t.recurrence_rule_id IS NULL ORDER BY e.due_ms,e.task_id")?;
    let rows = stmt.query_map([retry_only], |r| {
        Ok(AlertNotice {
            token: r.get(0)?,
            title: r.get(1)?,
            due_ms: r.get(2)?,
        })
    })?;
    rows.collect()
}

pub(crate) fn respond(
    conn: &Connection,
    token: &str,
    minutes: Option<u32>,
    now: i64,
) -> rusqlite::Result<bool> {
    if minutes == Some(0) {
        return Ok(false);
    }
    let due = minutes.map(|v| now.saturating_add(i64::from(v) * 60_000));
    let changed=conn.execute("UPDATE task_alert_events SET visible=0,retry=0,snooze_ms=?2,token=lower(hex(randomblob(16)))
        WHERE token=?1 AND visible=1 AND EXISTS(SELECT 1 FROM tasks t JOIN lists l ON l.id=t.list_id
        WHERE t.id=task_alert_events.task_id AND t.completed_at IS NULL AND t.archived_at IS NULL
        AND t.recurrence_rule_id IS NULL AND l.archived_at IS NULL)",params![token,due])?;
    Ok(changed == 1)
}

// The inbox is durable before invoking Windows. Reserve each toast in a separate
// commit. An ambiguous process exit leaves a readable alert without replay.
// Only an explicit failure enables another submission on the following poll.
pub(crate) fn submit_pending(
    conn: &mut Connection,
    mut send: impl FnMut(&str) -> bool,
) -> rusqlite::Result<usize> {
    let pending = notices(conn, true)?;
    let mut count = 0;
    for notice in pending {
        let changed = conn.execute(
            "UPDATE task_alert_events SET retry=0 WHERE token=?1 AND retry=1 AND visible=1",
            [&notice.token],
        )?;
        if changed == 0 {
            continue;
        }
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let title:Option<String>=rusqlite::OptionalExtension::optional(tx.query_row(
            "SELECT t.title FROM task_alert_events e JOIN tasks t ON t.id=e.task_id JOIN lists l ON l.id=t.list_id
               WHERE e.token=?1 AND e.visible=1 AND t.completed_at IS NULL AND t.archived_at IS NULL
               AND t.recurrence_rule_id IS NULL AND l.archived_at IS NULL",[&notice.token],|r|r.get(0)))?;
        match title {
            Some(title) if send(&title) => count += 1,
            _ => {
                tx.execute(
                    "UPDATE task_alert_events SET retry=1 WHERE token=?1 AND visible=1",
                    [&notice.token],
                )?;
            }
        }
        tx.commit()?;
    }
    Ok(count)
}
