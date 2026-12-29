//! Independent, half-open reservations. The same SQLite transaction checks
//! the displayed revision, admits the change and records the inverse.
use crate::domain::{ids::ListId, model::PlanningLane, tasks::NewTaskInput};
use crate::error::{CommandError, CommandResult};
use crate::persistence::{
    lists::active_lists, preferences::get_preferences, tasks::create_task_in_transaction,
};
use crate::scheduling::validate_timezone_identifier;
use jiff::{
    civil::DateTime,
    tz::{AmbiguousOffset, Offset, TimeZone},
    Timestamp,
};
use rusqlite::{params, Connection, OptionalExtension, Transaction, TransactionBehavior};
use serde::{Deserialize, Serialize};
use std::fmt::Display;
use uuid::Uuid;

fn failure(source: impl Display) -> CommandError {
    CommandError::new("CALENDAR_FAILED", source.to_string())
}

fn stale() -> CommandError {
    CommandError::new(
        "CALENDAR_STALE",
        "The calendar or task changed. Refresh before trying again.",
    )
}

fn offset_label(offset: Offset) -> String {
    let seconds = offset.seconds();
    let sign = if seconds < 0 { '-' } else { '+' };
    format!(
        "{sign}{:02}:{:02}",
        seconds.abs() / 3600,
        seconds.abs() % 3600 / 60
    )
}

#[derive(Debug, Deserialize)]
pub(crate) struct Placement {
    day: String,
    time: String,
    minutes: u32,
    offset: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Interval {
    start: i64,
    end: i64,
}

impl Placement {
    fn resolve(&self, zone: &TimeZone) -> CommandResult<Interval> {
        if !(1..=1440).contains(&self.minutes) || self.day.len() != 10 || self.time.len() != 5 {
            return Err(failure(
                "Choose a date, time and a duration between 1 and 1440 minutes.",
            ));
        }
        let civil: DateTime = format!("{}T{}:00", self.day, self.time)
            .parse()
            .map_err(failure)?;
        let instant = zone.to_ambiguous_timestamp(civil);
        let start = match instant.offset() {
            AmbiguousOffset::Gap { .. } => {
                return Err(failure(
                    "This local time does not exist. Choose a different time.",
                ))
            }
            AmbiguousOffset::Fold { before, after } => {
                let first = offset_label(before);
                let second = offset_label(after);
                match self.offset.as_deref() {
                    Some(value) if value == first => instant.earlier(),
                    Some(value) if value == second => instant.later(),
                    _ => {
                        return Err(CommandError::new(
                            "CALENDAR_AMBIGUOUS",
                            format!("Choose an offset for this local time ({first} or {second})."),
                        ))
                    }
                }
            }
            _ => instant.unambiguous(),
        }
        .map_err(failure)?
        .as_millisecond();
        // Duration means elapsed time, including on 23/25-hour local days.
        let end = start + i64::from(self.minutes) * 60_000;
        Timestamp::from_millisecond(end).map_err(failure)?;
        Ok(Interval { start, end })
    }
}

#[derive(Debug, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub(crate) enum Action {
    Create {
        list_id: String,
        title: String,
        #[serde(flatten)]
        placement: Placement,
    },
    Add {
        task_id: String,
        updated_at: String,
        #[serde(flatten)]
        placement: Placement,
    },
    Move {
        id: String,
        #[serde(flatten)]
        placement: Placement,
    },
    Remove {
        id: String,
    },
    Undo {
        token: String,
    },
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct Block {
    id: String,
    task_id: String,
    start_ms: i64,
    end_ms: i64,
    day: String,
    time: String,
    offset: String,
    minutes: i64,
}

#[derive(Debug, Serialize)]
struct List {
    id: String,
    title: String,
}

#[derive(Debug, Serialize)]
pub(crate) struct Snapshot {
    blocks: Vec<Block>,
    lists: Vec<List>,
    version: String,
}

#[derive(Debug, Serialize)]
pub(crate) struct Outcome {
    snapshot: Snapshot,
    overlap: bool,
    undo: Option<String>,
}

struct Calendar {
    timezone: String,
    zone: TimeZone,
}

impl Calendar {
    fn load(tx: &Transaction<'_>, fallback: &str) -> CommandResult<Self> {
        let saved = get_preferences(tx)
            .map_err(failure)?
            .and_then(|r| r.payload.general.timezone)
            .filter(|s| !s.trim().is_empty());
        let timezone =
            validate_timezone_identifier(saved.as_deref().unwrap_or(fallback)).map_err(failure)?;
        let zone = TimeZone::get(&timezone).map_err(failure)?;
        Ok(Self { timezone, zone })
    }

    fn revision(&self, tx: &Transaction<'_>) -> CommandResult<String> {
        let revision: i64 = tx
            .query_row(
                "SELECT version FROM calendar_revision WHERE id=1",
                [],
                |row| row.get(0),
            )
            .map_err(failure)?;
        Ok(format!("{}:{revision}", self.timezone))
    }

    fn snapshot(&self, tx: &Transaction<'_>) -> CommandResult<Snapshot> {
        let lists = active_lists(tx)
            .map_err(failure)?
            .into_iter()
            .map(|r| List {
                id: r.id.to_string(),
                title: r.title,
            })
            .collect();
        let mut query = tx
            .prepare(
                "SELECT b.id,b.task_id,b.start_ms,b.end_ms FROM calendar_blocks b
             JOIN tasks t ON t.id=b.task_id JOIN lists l ON l.id=t.list_id
             WHERE t.archived_at IS NULL AND l.archived_at IS NULL
             ORDER BY b.start_ms,b.id",
            )
            .map_err(failure)?;
        let mut rows = query.query([]).map_err(failure)?;
        let mut blocks = Vec::new();
        while let Some(row) = rows.next().map_err(failure)? {
            let start_ms = row.get(2).map_err(failure)?;
            let end_ms: i64 = row.get(3).map_err(failure)?;
            let instant = Timestamp::from_millisecond(start_ms).map_err(failure)?;
            let local = self.zone.to_datetime(instant);
            blocks.push(Block {
                id: row.get(0).map_err(failure)?,
                task_id: row.get(1).map_err(failure)?,
                start_ms,
                end_ms,
                day: local.date().to_string(),
                time: format!("{:02}:{:02}", local.hour(), local.minute()),
                offset: offset_label(self.zone.to_offset(instant)),
                minutes: (end_ms - start_ms) / 60_000,
            });
        }
        Ok(Snapshot {
            lists,
            blocks,
            version: self.revision(tx)?,
        })
    }
}

fn task_version(tx: &Transaction<'_>, task: &str) -> CommandResult<String> {
    tx.query_row(
        "SELECT t.updated_at FROM tasks t JOIN lists l ON l.id=t.list_id
         WHERE t.id=?1 AND l.archived_at IS NULL AND t.archived_at IS NULL
         AND t.completed_at IS NULL AND t.recurrence_rule_id IS NULL
         AND NOT EXISTS (SELECT 1 FROM habit_periods WHERE task_id=t.id)",
        [task],
        |r| r.get(0),
    )
    .optional()
    .map_err(failure)?
    .ok_or_else(stale)
}

fn overlaps(tx: &Transaction<'_>, except: &str, interval: Interval) -> CommandResult<bool> {
    tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM calendar_blocks b
         JOIN tasks t ON t.id=b.task_id JOIN lists l ON l.id=t.list_id
         WHERE t.archived_at IS NULL AND l.archived_at IS NULL AND b.id<>?1
         AND b.start_ms<?3 AND b.end_ms>?2)",
        params![except, interval.start, interval.end],
        |r| r.get(0),
    )
    .map_err(failure)
}

struct Reservation {
    id: String,
    task: String,
    interval: Option<Interval>,
}

impl Reservation {
    fn existing(tx: &Transaction<'_>, id: String) -> CommandResult<Self> {
        tx.query_row(
            "SELECT task_id,start_ms,end_ms FROM calendar_blocks WHERE id=?1",
            [&id],
            |r| {
                Ok(Self {
                    id: id.clone(),
                    task: r.get(0)?,
                    interval: Some(Interval {
                        start: r.get(1)?,
                        end: r.get(2)?,
                    }),
                })
            },
        )
        .optional()
        .map_err(failure)?
        .ok_or_else(stale)
    }

    fn write(&self, tx: &Transaction<'_>, interval: Option<Interval>) -> CommandResult<()> {
        let changed = if let Some(span) = interval {
            tx.execute(
                "INSERT INTO calendar_blocks(id,task_id,start_ms,end_ms) VALUES(?1,?2,?3,?4)
                 ON CONFLICT(id) DO UPDATE SET start_ms=excluded.start_ms,end_ms=excluded.end_ms
                 WHERE task_id=excluded.task_id",
                params![self.id, self.task, span.start, span.end],
            )
        } else {
            tx.execute(
                "DELETE FROM calendar_blocks WHERE id=?1 AND task_id=?2",
                params![self.id, self.task],
            )
        }
        .map_err(failure)?;
        if changed != 1 {
            return Err(stale());
        }
        Ok(())
    }

    fn remember(
        &self,
        tx: &Transaction<'_>,
        version: &str,
        updated_at: &str,
    ) -> CommandResult<String> {
        let token = Uuid::new_v4().to_string();
        tx.execute(
            "INSERT INTO calendar_undo(id,token,version,task_id,task_updated_at,block_id,previous_start_ms,previous_end_ms)
             VALUES(1,?1,?2,?3,?4,?5,?6,?7)",
            params![token,version,self.task,updated_at,self.id,self.interval.map(|i|i.start),self.interval.map(|i|i.end)]
        ).map_err(failure)?;
        Ok(token)
    }
}

fn undo(tx: &Transaction<'_>, token: &str, version: &str) -> CommandResult<()> {
    let (reservation,updated_at) = tx.query_row(
        "SELECT block_id,task_id,task_updated_at,previous_start_ms,previous_end_ms FROM calendar_undo
         WHERE id=1 AND token=?1 AND version=?2",params![token,version],|row| {
            let start:Option<i64> = row.get(3)?;
            let end:Option<i64> = row.get(4)?;
            let interval = start.zip(end).map(|(start,end)| Interval { start,end });
            Ok((Reservation { id:row.get(0)?,task:row.get(1)?,interval },row.get::<_,String>(2)?))
        }
    ).optional().map_err(failure)?.ok_or_else(stale)?;
    if task_version(tx, &reservation.task)? != updated_at {
        return Err(stale());
    }
    reservation.write(tx, reservation.interval)?;
    tx.execute("DELETE FROM calendar_undo", [])
        .map_err(failure)?;
    Ok(())
}

fn read(conn: &mut Connection, fallback: &str) -> CommandResult<Snapshot> {
    let tx = conn.transaction().map_err(failure)?;
    let snapshot = Calendar::load(&tx, fallback)?.snapshot(&tx)?;
    tx.commit().map_err(failure)?;
    Ok(snapshot)
}

fn mutate(
    conn: &mut Connection,
    fallback: &str,
    version: &str,
    action: Action,
    allow_overlap: bool,
) -> CommandResult<Outcome> {
    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(failure)?;
    let calendar = Calendar::load(&tx, fallback)?;
    if calendar.revision(&tx)? != version {
        return Err(stale());
    }
    let mut receipt = None;
    if let Action::Undo { token } = action {
        undo(&tx, &token, version)?;
    } else {
        let interval = match &action {
            Action::Create { placement, .. }
            | Action::Add { placement, .. }
            | Action::Move { placement, .. } => Some(placement.resolve(&calendar.zone)?),
            _ => None,
        };
        let except = match &action {
            Action::Move { id, .. } => id.as_str(),
            _ => "",
        };
        if let Some(span) = interval {
            if !allow_overlap && overlaps(&tx, except, span)? {
                // No mutation (including no task creation) until confirmation.
                return Ok(Outcome {
                    snapshot: calendar.snapshot(&tx)?,
                    overlap: true,
                    undo: None,
                });
            }
        }
        let created = matches!(action, Action::Create { .. });
        let reservation = match action {
            Action::Create { list_id, title, .. } => {
                let task = create_task_in_transaction(
                    &tx,
                    NewTaskInput {
                        list_id: ListId::parse_str(&list_id).map_err(failure)?,
                        title,
                        manual_lane: PlanningLane::Backlog,
                        est_seconds: None,
                    },
                    &Timestamp::now().to_string(),
                    &[],
                )
                .map_err(failure)?;
                Reservation {
                    id: Uuid::new_v4().to_string(),
                    task: task.id.to_string(),
                    interval: None,
                }
            }
            Action::Add {
                task_id,
                updated_at,
                ..
            } => {
                if task_version(&tx, &task_id)? != updated_at {
                    return Err(stale());
                }
                Reservation {
                    id: Uuid::new_v4().to_string(),
                    task: task_id,
                    interval: None,
                }
            }
            Action::Move { id, .. } | Action::Remove { id } => Reservation::existing(&tx, id)?,
            Action::Undo { .. } => unreachable!(),
        };
        let updated_at = task_version(&tx, &reservation.task)?;
        reservation.write(&tx, interval)?;
        tx.execute("DELETE FROM calendar_undo", [])
            .map_err(failure)?;
        if !created {
            receipt = Some(reservation.remember(&tx, &calendar.revision(&tx)?, &updated_at)?);
        }
    }
    let snapshot = calendar.snapshot(&tx)?;
    tx.commit().map_err(failure)?;
    Ok(Outcome {
        snapshot,
        overlap: false,
        undo: receipt,
    })
}

#[tauri::command]
pub(crate) fn get_calendar(
    app_handle: tauri::AppHandle,
    display_timezone: String,
) -> CommandResult<Snapshot> {
    read(
        &mut crate::board_task_editor::app_database(&app_handle)?,
        &display_timezone,
    )
}

#[tauri::command]
pub(crate) fn change_calendar(
    app_handle: tauri::AppHandle,
    display_timezone: String,
    version: String,
    action: Action,
    allow_overlap: bool,
) -> CommandResult<Outcome> {
    mutate(
        &mut crate::board_task_editor::app_database(&app_handle)?,
        &display_timezone,
        &version,
        action,
        allow_overlap,
    )
}

#[cfg(test)]
#[path = "calendar_tests.rs"]
mod tests;
