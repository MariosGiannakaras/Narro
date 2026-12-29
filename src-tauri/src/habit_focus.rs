//! A timer-enabled period owns one stable ledger identity. It is never a
//! planning task. Eligibility is derived on read, including after session edits.
use crate::domain::ids::{ListId, TaskId};
use crate::error::{CommandError, CommandResult};
use crate::persistence::preferences::get_preferences;
use crate::scheduling;
use jiff::{tz::TimeZone, Timestamp};
use rusqlite::{params, Connection, OptionalExtension, Transaction, TransactionBehavior};

fn failure(error: impl std::fmt::Display) -> CommandError {
    CommandError::new("HABIT_FOCUS", error.to_string())
}

pub(crate) fn seconds(tx: &Transaction<'_>, task_id: &str) -> CommandResult<i64> {
    tx.query_row(
        "SELECT COALESCE(SUM(duration_seconds),0) FROM sessions WHERE task_id=?1 AND kind='work'",
        [task_id],
        |r| r.get(0),
    )
    .map_err(failure)
}

pub(crate) fn sync(tx: &Transaction<'_>, list_id: &str, today: &str) -> CommandResult<()> {
    let mut query = tx
        .prepare(
            "SELECT p.habit_id,p.name,p.label,p.slot,p.timezone FROM habit_periods p
         JOIN habits h ON h.id=p.habit_id
         WHERE h.list_id=?1 AND h.paused=0 AND h.deleted=0 AND p.day=?2
           AND p.timer=1 AND p.task_id IS NULL AND p.checked<p.target",
        )
        .map_err(failure)?;
    let periods = query
        .query_map(params![list_id, today], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
                r.get::<_, String>(4)?,
            ))
        })
        .map_err(failure)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(failure)?;
    let now = Timestamp::now().to_string();
    for (habit, name, label, slot, zone) in periods {
        // Keep invalid DST slots available to manual check-in without poisoning
        // the entire queue or silently starting a timer at a different instant.
        if !slot.is_empty() {
            let time = chrono::NaiveTime::parse_from_str(&slot, "%H:%M").map_err(failure)?;
            if scheduling::resolve_local_datetime_strict(
                today.parse().map_err(failure)?,
                time,
                &zone,
            )
            .is_err()
            {
                continue;
            }
        }
        let id = TaskId::generate().to_string();
        let title = if label.is_empty() {
            name
        } else {
            format!("{name} · {label}")
        };
        tx.execute(
            "INSERT INTO tasks(id,list_id,title,manual_lane,sort_rank,created_at,updated_at,
                schedule_kind,scheduled_local_date,scheduled_local_time,schedule_timezone,auto_move_do_date)
             VALUES(?1,?2,?3,'today',4294967295,?4,?4,
                CASE WHEN ?5='' THEN 'date_only' ELSE 'local_datetime' END,?6,
                NULLIF(?5,''),CASE WHEN ?5<>'' THEN ?7 END,0)",
            params![id,list_id,title,now,slot,today,zone],
        ).map_err(failure)?;
        if tx.execute(
            "UPDATE habit_periods SET task_id=?1 WHERE habit_id=?2 AND day=?3 AND slot=?4 AND task_id IS NULL",
            params![id,habit,today,slot],
        ).map_err(failure)? != 1 {
            return Err(failure("Habit period changed. Refresh Today."));
        }
    }
    Ok(())
}

fn zone(conn: &Connection) -> CommandResult<String> {
    let system = TimeZone::system();
    let pref = get_preferences(conn)
        .map_err(failure)?
        .and_then(|r| r.payload.general.timezone);
    let name = pref
        .as_deref()
        .filter(|z| !z.trim().is_empty())
        .or_else(|| system.iana_name())
        .ok_or_else(|| failure("Display timezone unavailable"))?;
    scheduling::validate_timezone_identifier(name).map_err(failure)
}

pub(crate) fn rollover(conn: &mut Connection, now: Timestamp) -> CommandResult<bool> {
    if !conn
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM habits WHERE paused=0 AND deleted=0)",
            [],
            |r| r.get::<_, bool>(0),
        )
        .map_err(failure)?
    {
        return Ok(false);
    }
    let timezone = zone(conn)?;
    let day = scheduling::local_date_at(now, &timezone)
        .map_err(failure)?
        .to_string();
    let lists = {
        let mut query = conn
            .prepare(
                "SELECT DISTINCT h.list_id FROM habits h JOIN lists l ON l.id=h.list_id
             WHERE h.deleted=0 AND h.paused=0 AND l.archived_at IS NULL AND h.next_day<=?1",
            )
            .map_err(failure)?;
        let rows = query
            .query_map([&day], |r| r.get::<_, String>(0))
            .map_err(failure)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(failure)?
    };
    if lists.is_empty() {
        return Ok(false);
    }
    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(failure)?;
    for list in lists {
        crate::habits::ensure_today(&tx, &list, &timezone, &day)?;
    }
    tx.commit().map_err(failure)?;
    Ok(true)
}

pub(crate) fn queue(
    conn: &Connection,
    list: ListId,
    day: &str,
    include_live: bool,
) -> rusqlite::Result<Vec<TaskId>> {
    let mut query = conn.prepare(
        "SELECT f.task_id FROM habit_focus_state f JOIN tasks t ON t.id=f.task_id
         WHERE f.list_id=?1 AND t.completed_at IS NULL AND t.archived_at IS NULL
           AND ((f.day=?2 AND f.available AND f.in_focus)
                OR (?3 AND EXISTS(SELECT 1 FROM sessions s WHERE s.task_id=f.task_id AND s.ended_at IS NULL)))"
    )?;
    let rows = query.query_map(params![list.to_string(), day, include_live], |r| {
        TaskId::parse_str(&r.get::<_, String>(0)?).map_err(|e| {
            rusqlite::Error::FromSqlConversionFailure(0, rusqlite::types::Type::Text, Box::new(e))
        })
    })?;
    rows.collect()
}

// Called inside the timer's immediate write transaction, after selection.
pub(crate) fn admits(
    conn: &Connection,
    id: TaskId,
    automatic: bool,
    now: Timestamp,
) -> rusqlite::Result<bool> {
    let state = conn
        .query_row(
            "SELECT day,available,in_focus FROM habit_focus_state WHERE task_id=?1",
            [id.to_string()],
            |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, bool>(1)?,
                    r.get::<_, bool>(2)?,
                ))
            },
        )
        .optional()?;
    let Some((day, available, in_focus)) = state else {
        return Ok(true);
    };
    if !available || (automatic && !in_focus) {
        return Ok(false);
    }
    let Ok(timezone) = zone(conn) else {
        return Ok(false);
    };
    let Ok(task) = crate::persistence::tasks::get_task(conn, id) else {
        return Ok(false);
    };
    Ok(
        scheduling::local_date_at(now, &timezone).is_ok_and(|d| d.to_string() == day)
            && scheduling::focus_eligibility_at(&task, now, &timezone)
                == Ok(scheduling::FocusEligibility::Eligible),
    )
}
