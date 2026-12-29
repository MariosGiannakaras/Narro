//! Daily habit slots. A scan only fills the gap from the rule's watermark.
//! History retains the original target. Only real sessions contribute time.
use crate::error::{CommandError, CommandResult};
use crate::persistence::{lists::active_lists, preferences::get_preferences};
use crate::scheduling::{local_date_at, validate_timezone_identifier};
use chrono::{Datelike, NaiveDate, NaiveTime};
use jiff::Timestamp;
use rusqlite::{params, Connection, Transaction, TransactionBehavior};
use serde::{Deserialize, Serialize};
use std::fmt::Display;

fn failure(source: impl Display) -> CommandError {
    CommandError::new("HABIT_FAILED", source.to_string())
}

fn stale() -> CommandError {
    CommandError::new(
        "HABIT_STALE",
        "This habit or day changed. Reload before trying again.",
    )
}

#[derive(Debug, Deserialize, Serialize, Clone)]
pub(crate) struct Slot {
    weekday: u8,             // Monday = 0
    pub(crate) time: String, // empty for Anytime
    pub(crate) label: String,
}

#[derive(Debug, Deserialize, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Config {
    pub(crate) name: String,
    pub(crate) start: NaiveDate,
    slots: Vec<Slot>,
    pub(crate) unit: String,
    pub(crate) target: u32,
    timer: bool,
    in_focus: bool,
    pub(crate) on_calendar: bool,
}

impl Config {
    fn validate(&mut self) -> CommandResult<()> {
        self.name = self.name.trim().to_owned();
        if self.name.is_empty()
            || self.name.chars().count() > 200
            || self.name.chars().any(char::is_control)
        {
            return Err(failure("Enter a habit name of up to 200 characters."));
        }
        if self.start.year() < 1 || self.start.year() > 9998 {
            return Err(failure("Choose a valid start date."));
        }
        if !matches!(self.unit.as_str(), "count" | "seconds")
            || self.target == 0
            || (self.unit == "seconds" && self.target > 86400)
            || (self.in_focus && !self.timer)
        {
            return Err(failure(
                "Enter a positive goal, and enable Timer to join Focus.",
            ));
        }
        if self.slots.is_empty() {
            return Err(failure("Select at least one weekday."));
        }
        self.slots
            .sort_by(|a, b| (a.weekday, &a.time).cmp(&(b.weekday, &b.time)));
        let anytime = self.slots[0].time.is_empty();
        for slot in &mut self.slots {
            slot.label = slot.label.trim().to_owned();
            if slot.weekday > 6
                || slot.label.chars().count() > 80
                || slot.label.chars().any(char::is_control)
                || slot.time.is_empty() != anytime
                || (!anytime
                    && (slot.time.len() != 5
                        || NaiveTime::parse_from_str(&slot.time, "%H:%M").is_err()))
            {
                return Err(failure(
                    "Choose Anytime or valid times for every selected day.",
                ));
            }
        }
        if self
            .slots
            .windows(2)
            .any(|s| s[0].weekday == s[1].weekday && s[0].time == s[1].time)
        {
            return Err(failure("Each time on a given day must be unique."));
        }
        Ok(())
    }

    pub(crate) fn on(&self, day: NaiveDate) -> impl Iterator<Item = &Slot> {
        self.slots.iter().filter(move |s| {
            day >= self.start && day.weekday().num_days_from_monday() == u32::from(s.weekday)
        })
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct Habit {
    id: String,
    list_id: String,
    version: i64,
    paused: bool,
    config: Config,
    next_day: NaiveDate,
    next: Option<String>,
}

fn rules(tx: &Transaction<'_>, list_id: &str) -> CommandResult<Vec<Habit>> {
    let mut query = tx
        .prepare_cached(
            "SELECT id,version,paused,config,next_day FROM habits
         WHERE list_id=?1 AND deleted=0 ORDER BY name COLLATE NOCASE,id",
        )
        .map_err(failure)?;
    let mut rows = query.query([list_id]).map_err(failure)?;
    let mut items = Vec::new();
    while let Some(row) = rows.next().map_err(failure)? {
        let config: Config =
            serde_json::from_str(&row.get::<_, String>(3).map_err(failure)?).map_err(failure)?;
        let next_day: NaiveDate = row
            .get::<_, String>(4)
            .map_err(failure)?
            .parse()
            .map_err(failure)?;
        let paused = row.get(2).map_err(failure)?;
        // The next forecast is read-only. Today's concrete slots are shown separately.
        let next = if paused {
            None
        } else {
            (0..7).find_map(|offset| {
                let day = next_day
                    .max(config.start)
                    .checked_add_days(chrono::Days::new(offset))?;
                config
                    .on(day)
                    .next()
                    .map(|slot| format!("{day} {}", slot.time).trim_end().to_owned())
            })
        };
        items.push(Habit {
            id: row.get(0).map_err(failure)?,
            list_id: list_id.to_owned(),
            version: row.get(1).map_err(failure)?,
            paused,
            config,
            next_day,
            next,
        });
    }
    Ok(items)
}

fn materialize(
    tx: &Transaction<'_>,
    list_id: &str,
    timezone: &str,
    today: NaiveDate,
) -> CommandResult<()> {
    let mut insert = tx.prepare_cached(
        "INSERT INTO habit_periods(habit_id,day,slot,timezone,name,label,unit,target,timer,in_focus,on_calendar)
         VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)
         ON CONFLICT(habit_id,day,slot) DO NOTHING"
    ).map_err(failure)?;
    for habit in rules(tx, list_id)? {
        if habit.paused || habit.next_day > today {
            continue;
        }
        let rule = &habit.config;
        let mut day = habit.next_day.max(rule.start);
        while day <= today {
            for slot in rule.on(day) {
                insert
                    .execute(params![
                        habit.id,
                        day.to_string(),
                        slot.time,
                        timezone,
                        rule.name,
                        slot.label,
                        rule.unit,
                        rule.target,
                        rule.timer,
                        rule.in_focus,
                        rule.on_calendar
                    ])
                    .map_err(failure)?;
            }
            day = day.succ_opt().ok_or_else(stale)?;
        }
        tx.execute(
            "UPDATE habits SET next_day=?2 WHERE id=?1",
            params![habit.id, day.to_string()],
        )
        .map_err(failure)?;
    }
    Ok(())
}

pub(crate) fn ensure_today(
    tx: &Transaction<'_>,
    list_id: &str,
    timezone: &str,
    today: &str,
) -> CommandResult<()> {
    materialize(tx, list_id, timezone, today.parse().map_err(failure)?)?;
    crate::habit_focus::sync(tx, list_id, today)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct Period {
    habit_id: String,
    name: String,
    slot: String,
    label: String,
    unit: String,
    target: i64,
    checked: i64,
    revision: i64,
    timer: bool,
    task_id: Option<String>,
    seconds: i64,
}

fn periods(tx: &Transaction<'_>, list_id: &str, today: &str) -> CommandResult<Vec<Period>> {
    let mut query = tx.prepare_cached(
        "SELECT p.habit_id,p.name,p.slot,p.label,p.unit,p.target,p.checked,p.revision,p.timer,p.task_id
         FROM habit_periods p JOIN habits h ON h.id=p.habit_id
         WHERE h.list_id=?1 AND h.paused=0 AND h.deleted=0 AND p.day=?2
         ORDER BY p.slot,p.name COLLATE NOCASE,p.habit_id"
    ).map_err(failure)?;
    let rows = query
        .query_map(params![list_id, today], |row| {
            Ok(Period {
                habit_id: row.get(0)?,
                name: row.get(1)?,
                slot: row.get(2)?,
                label: row.get(3)?,
                unit: row.get(4)?,
                target: row.get(5)?,
                checked: row.get(6)?,
                revision: row.get(7)?,
                timer: row.get(8)?,
                task_id: row.get(9)?,
                seconds: 0,
            })
        })
        .map_err(failure)?;
    let mut output = Vec::new();
    for row in rows {
        let mut period = row.map_err(failure)?;
        if let Some(task) = &period.task_id {
            period.seconds = crate::habit_focus::seconds(tx, task)?;
        }
        output.push(period);
    }
    Ok(output)
}

#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
enum Action {
    Create { config: Config },
    Edit { config: Config },
    Pause,
    Resume,
    Delete,
    Check { slot: String, revision: i64 },
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Change {
    list_id: String,
    day: NaiveDate,
    id: String,
    version: i64,
    action: Action,
}

// Materialize the old rule first. Edits only affect unopened days. A delayed
// Resume starts from today, never from the beginning of the pause interval.
fn apply(tx: &Transaction<'_>, change: Change, today: NaiveDate) -> CommandResult<()> {
    if change.day != today {
        return Err(stale());
    }
    let Change {
        list_id,
        id,
        version,
        action,
        ..
    } = change;
    let day = today.to_string();
    let changed = match action {
        Action::Create { mut config } => {
            config.validate()?;
            if config.start < today { return Err(failure("Start today or choose a future date.")); }
            tx.execute("INSERT INTO habits(id,list_id,name,config,next_day) VALUES(?1,?2,?3,?4,?5)",
                params![uuid::Uuid::new_v4().to_string(), list_id, config.name, serde_json::to_string(&config).map_err(failure)?, config.start.to_string()])
        }
        Action::Edit { mut config } => {
            config.validate()?;
            let next = today.succ_opt().ok_or_else(stale)?.max(config.start);
            tx.execute("UPDATE habits SET name=?4,config=?5,next_day=?6,version=version+1
                WHERE id=?1 AND list_id=?2 AND version=?3 AND deleted=0",
                params![id,list_id,version,config.name,serde_json::to_string(&config).map_err(failure)?,next.to_string()])
        }
        Action::Pause => tx.execute("UPDATE habits SET paused=1,version=version+1
            WHERE id=?1 AND list_id=?2 AND version=?3 AND deleted=0 AND paused=0",params![id,list_id,version]),
        Action::Resume => tx.execute("UPDATE habits SET paused=0,version=version+1,next_day=MAX(next_day,?4)
            WHERE id=?1 AND list_id=?2 AND version=?3 AND deleted=0 AND paused=1",params![id,list_id,version,day]),
        Action::Delete => tx.execute("UPDATE habits SET deleted=1,version=version+1
            WHERE id=?1 AND list_id=?2 AND version=?3 AND deleted=0",params![id,list_id,version]),
        Action::Check { slot, revision } => tx.execute(
            "UPDATE habit_periods SET revision=revision+1,checked=CASE WHEN unit='count' THEN checked+1 ELSE target END
             WHERE habit_id=?1 AND day=?4 AND slot=?5 AND revision=?6 AND checked<target
             AND EXISTS (SELECT 1 FROM habits WHERE id=?1 AND list_id=?2 AND version=?3 AND deleted=0 AND paused=0)",
             params![id,list_id,version,day,slot,revision]),
    }.map_err(failure)?;
    if changed != 1 {
        return Err(stale());
    }
    Ok(())
}

#[derive(Debug, Serialize)]
struct List {
    id: String,
    title: String,
}

#[derive(Debug, Serialize)]
pub(crate) struct Snapshot {
    today: NaiveDate,
    lists: Vec<List>,
    habits: Vec<Habit>,
    periods: Vec<Period>,
}

fn snapshot(
    conn: &mut Connection,
    list_id: Option<String>,
    display_timezone: &str,
    change: Option<Change>,
) -> CommandResult<Snapshot> {
    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(failure)?;
    let zone = get_preferences(&tx)
        .map_err(failure)?
        .and_then(|r| r.payload.general.timezone)
        .filter(|s| !s.trim().is_empty());
    let timezone = validate_timezone_identifier(zone.as_deref().unwrap_or(display_timezone))
        .map_err(failure)?;
    let today = local_date_at(Timestamp::now(), &timezone).map_err(failure)?;
    let lists: Vec<List> = active_lists(&tx)
        .map_err(failure)?
        .into_iter()
        .map(|r| List {
            id: r.id.to_string(),
            title: r.title,
        })
        .filter(|list| list_id.as_ref().is_none_or(|id| id == &list.id))
        .collect();
    if list_id.is_some() && lists.is_empty() {
        return Err(stale());
    }
    if let Some(change) = change {
        if !lists.iter().any(|list| list.id == change.list_id) {
            return Err(stale());
        }
        materialize(&tx, &change.list_id, &timezone, today)?;
        apply(&tx, change, today)?;
    }
    let mut habits = Vec::new();
    let mut slots = Vec::new();
    let day = today.to_string();
    for list in &lists {
        ensure_today(&tx, &list.id, &timezone, &day)?;
        habits.extend(rules(&tx, &list.id)?);
        slots.extend(periods(&tx, &list.id, &day)?);
    }
    slots.sort_by(|a, b| a.slot.cmp(&b.slot));
    tx.commit().map_err(failure)?;
    Ok(Snapshot {
        today,
        lists,
        habits,
        periods: slots,
    })
}

#[tauri::command]
pub(crate) fn get_habits(
    app_handle: tauri::AppHandle,
    list_id: Option<String>,
    display_timezone: String,
) -> CommandResult<Snapshot> {
    snapshot(
        &mut crate::board_task_editor::app_database(&app_handle)?,
        list_id,
        &display_timezone,
        None,
    )
}

#[tauri::command]
pub(crate) fn change_habit(
    app_handle: tauri::AppHandle,
    list_id: Option<String>,
    display_timezone: String,
    change: Change,
) -> CommandResult<Snapshot> {
    snapshot(
        &mut crate::board_task_editor::app_database(&app_handle)?,
        list_id,
        &display_timezone,
        Some(change),
    )
}

#[cfg(test)]
#[path = "habit_tests.rs"]
mod tests;
