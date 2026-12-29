//! Calendar-only projections. Never run the recurrence or Habit writers on
//! navigation. One read snapshot covers reservations, slots and work spans.
use crate::domain::ids::RecurrenceRuleId;
use crate::error::{CommandError, CommandResult};
use crate::habits::Config;
use crate::persistence::preferences::get_preferences;
use crate::persistence::recurrence::get_recurrence_rule;
use crate::recurrence::projected_dates;
use crate::scheduling::{
    day_start, local_date_at, next_day_boundary, resolve_local_datetime_strict,
    validate_timezone_identifier, SchedulingError,
};
use chrono::{Datelike, Days, NaiveDate, NaiveTime};
use jiff::{tz::TimeZone, Timestamp};
use rusqlite::{params, Transaction};
use serde::Serialize;

fn failure(error: impl std::fmt::Display) -> CommandError {
    CommandError::new("CALENDAR_OVERLAYS_FAILED", error.to_string())
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CalendarOverlay {
    id: String,
    kind: &'static str,
    list_id: String,
    title: String,
    day: String,
    start_ms: Option<i64>,
    minute: Option<u32>,
    duration_minutes: Option<u32>,
    task_id: Option<String>,
    parent_task_id: Option<String>,
    completed: bool,
    color: Option<String>,
}

struct Window {
    first: NaiveDate,
    last: NaiveDate,
    timezone: String,
    zone: TimeZone,
    start: Timestamp,
    end: Timestamp,
    now: Timestamp,
}

impl Window {
    fn new(first: NaiveDate, last: NaiveDate, zone: &str, now: Timestamp) -> CommandResult<Self> {
        if first.year() < 1 || last.year() > 9998 || !(0..62).contains(&(last - first).num_days()) {
            return Err(failure("Select between one and 62 calendar days."));
        }
        let timezone = validate_timezone_identifier(zone).map_err(failure)?;
        let zone = TimeZone::get(&timezone).map_err(failure)?;
        let start = day_start(first, &timezone).map_err(failure)?;
        let end = day_start(
            last.succ_opt().ok_or_else(|| failure("Invalid date"))?,
            &timezone,
        )
        .map_err(failure)?;
        Ok(Self {
            first,
            last,
            timezone,
            zone,
            start,
            end,
            now,
        })
    }

    fn minute(&self, stamp: Timestamp) -> u32 {
        let local = self.zone.to_datetime(stamp);
        local.hour() as u32 * 60 + local.minute() as u32
    }

    fn place(
        &self,
        mut item: CalendarOverlay,
        source_day: NaiveDate,
        time: &str,
        timezone: &str,
        output: &mut Vec<CalendarOverlay>,
    ) -> CommandResult<()> {
        let mut day = source_day;
        if !time.is_empty() {
            let at = NaiveTime::parse_from_str(time, "%H:%M").map_err(failure)?;
            match resolve_local_datetime_strict(day, at, timezone) {
                Ok(stamp) => {
                    day = local_date_at(stamp, &self.timezone).map_err(failure)?;
                    item.minute = Some(self.minute(stamp));
                    item.start_ms = Some(stamp.as_millisecond());
                }
                // Do not guess which side of a fold the user intended.
                Err(SchedulingError::AmbiguousLocalDateTime { .. }) => {
                    item.title
                        .push_str(&format!(" · {time} {timezone} (check time)"));
                }
                Err(error) => return Err(failure(error)),
            }
        }
        if (self.first..=self.last).contains(&day) {
            item.day = day.to_string();
            output.push(item);
        }
        Ok(())
    }
}

fn predictions(
    tx: &Transaction<'_>,
    window: &Window,
    output: &mut Vec<CalendarOverlay>,
) -> CommandResult<()> {
    let mut query = tx
        .prepare(
            "SELECT r.id,t.title,t.list_id,l.color,t.est_seconds FROM recurrence_rules r
         JOIN tasks t ON t.id=r.parent_task_id AND t.recurrence_rule_id=r.id
         JOIN lists l ON l.id=t.list_id
         WHERE r.is_active=1 AND t.archived_at IS NULL AND t.completed_at IS NULL
           AND l.archived_at IS NULL ORDER BY r.id",
        )
        .map_err(failure)?;
    let mut rows = query.query([]).map_err(failure)?;
    while let Some(row) = rows.next().map_err(failure)? {
        let id = row.get::<_, String>(0).map_err(failure)?;
        let rule = get_recurrence_rule(tx, RecurrenceRuleId::parse_str(&id).map_err(failure)?)
            .map_err(failure)?;
        let zone = rule.timezone.as_deref().unwrap_or(&window.timezone);
        let today = local_date_at(window.now, zone).map_err(failure)?;
        let first = local_date_at(window.start, zone).map_err(failure)?;
        let last = local_date_at(window.end, zone).map_err(failure)?;
        let dates = projected_dates(tx, &rule, today, first, last).map_err(failure)?;
        for date in dates {
            let item = CalendarOverlay {
                id: format!("prediction/{id}/{date}"),
                kind: "prediction",
                title: row.get(1).map_err(failure)?,
                list_id: row.get(2).map_err(failure)?,
                color: row.get(3).map_err(failure)?,
                duration_minutes: row
                    .get::<_, Option<u32>>(4)
                    .map_err(failure)?
                    .map(|seconds| seconds.div_ceil(60)),
                task_id: None,
                parent_task_id: Some(rule.parent_task_id.to_string()),
                completed: false,
                day: String::new(),
                minute: None,
                start_ms: None,
            };
            window.place(
                item,
                date,
                rule.local_time.as_deref().unwrap_or(""),
                zone,
                output,
            )?;
        }
    }
    Ok(())
}

fn habit_title(name: &str, label: &str) -> String {
    if label.is_empty() {
        name.to_owned()
    } else {
        format!("{name} · {label}")
    }
}

fn habits(
    tx: &Transaction<'_>,
    window: &Window,
    output: &mut Vec<CalendarOverlay>,
) -> CommandResult<()> {
    // A snapshot can retain a previous timezone. Include adjacent source days
    // before clipping to the selected display zone (UTC-12 through UTC+14).
    let low = window
        .first
        .checked_sub_days(Days::new(2))
        .unwrap_or(window.first);
    let high = window
        .last
        .checked_add_days(Days::new(2))
        .unwrap_or(window.last);
    let mut query = tx.prepare(
        "SELECT h.id,h.list_id,l.color,p.name,p.label,p.day,p.slot,p.timezone,p.unit,p.target,p.checked,p.task_id
         FROM habit_periods p JOIN habits h ON h.id=p.habit_id JOIN lists l ON l.id=h.list_id
         WHERE h.deleted=0 AND h.paused=0 AND l.archived_at IS NULL AND p.on_calendar=1
           AND p.day BETWEEN ?1 AND ?2 ORDER BY p.day,p.habit_id,p.slot",
    ).map_err(failure)?;
    let mut rows = query
        .query(params![low.to_string(), high.to_string()])
        .map_err(failure)?;
    while let Some(row) = rows.next().map_err(failure)? {
        let text = |index: usize| row.get::<_, String>(index).map_err(failure);
        let day: NaiveDate = text(5)?.parse().map_err(failure)?;
        let slot = text(6)?;
        let target: u32 = row.get(9).map_err(failure)?;
        let timed = text(8)? == "seconds";
        let task: Option<String> = row.get(11).map_err(failure)?;
        let seconds = match task.as_deref() {
            Some(id) if timed => crate::habit_focus::seconds(tx, id)?,
            _ => 0,
        };
        let item = CalendarOverlay {
            id: format!("habit/{}/{day}/{slot}", text(0)?),
            kind: "habit",
            title: habit_title(&text(3)?, &text(4)?),
            list_id: text(1)?,
            color: row.get(2).map_err(failure)?,
            duration_minutes: timed.then(|| target.div_ceil(60)),
            task_id: None,
            parent_task_id: None,
            completed: row.get::<_, u32>(10).map_err(failure)? >= target
                || seconds >= i64::from(target),
            day: String::new(),
            minute: None,
            start_ms: None,
        };
        window.place(item, day, &slot, &text(7)?, output)?;
    }

    let timezone = get_preferences(tx)
        .map_err(failure)?
        .and_then(|p| p.payload.general.timezone)
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| window.timezone.clone());
    let today = local_date_at(window.now, &timezone).map_err(failure)?;
    let mut query = tx.prepare(
        "SELECT h.id,h.list_id,l.color,h.config,h.next_day FROM habits h JOIN lists l ON l.id=h.list_id
         WHERE h.deleted=0 AND h.paused=0 AND l.archived_at IS NULL ORDER BY h.id",
    ).map_err(failure)?;
    let mut rows = query.query([]).map_err(failure)?;
    while let Some(row) = rows.next().map_err(failure)? {
        let id: String = row.get(0).map_err(failure)?;
        let rule: Config =
            serde_json::from_str(&row.get::<_, String>(3).map_err(failure)?).map_err(failure)?;
        if !rule.on_calendar {
            continue;
        }
        let next: NaiveDate = row
            .get::<_, String>(4)
            .map_err(failure)?
            .parse()
            .map_err(failure)?;
        let mut day = low.max(today).max(rule.start).max(next);
        while day <= high {
            for slot in rule.on(day) {
                let item = CalendarOverlay {
                    id: format!("habit/{id}/{day}/{}", slot.time),
                    kind: "habit",
                    title: habit_title(&rule.name, &slot.label),
                    list_id: row.get(1).map_err(failure)?,
                    color: row.get(2).map_err(failure)?,
                    duration_minutes: (rule.unit == "seconds").then(|| rule.target.div_ceil(60)),
                    task_id: None,
                    parent_task_id: None,
                    completed: false,
                    day: String::new(),
                    minute: None,
                    start_ms: None,
                };
                window.place(item, day, &slot.time, &timezone, output)?;
            }
            day = day
                .succ_opt()
                .ok_or_else(|| failure("Invalid habit date"))?;
        }
    }
    Ok(())
}

struct Span {
    id: String,
    session: String,
    start: Timestamp,
    end: Timestamp,
    title: String,
    list: String,
    color: Option<String>,
    task: String,
    completed: bool,
}

impl Span {
    fn append(self, window: &Window, output: &mut Vec<CalendarOverlay>) -> CommandResult<()> {
        let mut from = self.start.max(window.start);
        let end = self.end.min(window.end);
        while from < end {
            let day = local_date_at(from, &window.timezone).map_err(failure)?;
            let to = next_day_boundary(from, &window.timezone)
                .map_err(failure)?
                .min(end);
            if to <= from {
                return Err(failure("Invalid day boundary"));
            }
            let millis = (to.as_millisecond() - from.as_millisecond()).max(1) as u64;
            output.push(CalendarOverlay {
                id: format!("actual/{}/{day}", self.id),
                kind: "actual",
                title: self.title.clone(),
                list_id: self.list.clone(),
                color: self.color.clone(),
                day: day.to_string(),
                minute: Some(window.minute(from)),
                start_ms: Some(from.as_millisecond()),
                duration_minutes: Some(millis.div_ceil(60_000) as u32),
                task_id: Some(self.task.clone()),
                parent_task_id: None,
                completed: self.completed,
            });
            from = to;
        }
        Ok(())
    }
}

fn actuals(
    tx: &Transaction<'_>,
    window: &Window,
    output: &mut Vec<CalendarOverlay>,
) -> CommandResult<()> {
    let mut query = tx.prepare(
        "SELECT i.id,s.id,i.started_at,i.ended_at,t.title,t.list_id,l.color,t.id,t.completed_at IS NOT NULL
         FROM session_time_intervals i JOIN sessions s ON s.id=i.session_id
         JOIN tasks t ON t.id=s.task_id JOIN lists l ON l.id=t.list_id
         LEFT JOIN habit_periods hp ON hp.task_id=t.id
         WHERE i.placement='observed' AND s.kind='work' AND l.archived_at IS NULL
           AND t.archived_at IS NULL AND coalesce(hp.on_calendar,1)=1
           AND julianday(i.started_at)<julianday(?2) AND julianday(i.ended_at)>julianday(?1)
         ORDER BY s.id,julianday(i.started_at),i.id",
    ).map_err(failure)?;
    let mut rows = query
        .query(params![window.start.to_string(), window.end.to_string()])
        .map_err(failure)?;
    let mut pending: Option<Span> = None;
    while let Some(row) = rows.next().map_err(failure)? {
        let session: String = row.get(1).map_err(failure)?;
        let start: Timestamp = row
            .get::<_, String>(2)
            .map_err(failure)?
            .parse()
            .map_err(failure)?;
        let end: Timestamp = row
            .get::<_, String>(3)
            .map_err(failure)?
            .parse()
            .map_err(failure)?;
        if end <= start {
            return Err(failure("Invalid recorded work span"));
        }
        if let Some(span) = pending.as_mut() {
            // Coalesce checkpoint samples only when contiguous, never across a pause.
            if span.session == session && span.end == start {
                span.end = end;
                continue;
            }
        }
        if let Some(previous) = pending.take() {
            previous.append(window, output)?;
        }
        pending = Some(Span {
            id: row.get::<_, i64>(0).map_err(failure)?.to_string(),
            session,
            start,
            end,
            title: row.get(4).map_err(failure)?,
            list: row.get(5).map_err(failure)?,
            color: row.get(6).map_err(failure)?,
            task: row.get(7).map_err(failure)?,
            completed: row.get(8).map_err(failure)?,
        });
    }
    if let Some(previous) = pending {
        previous.append(window, output)?;
    }
    Ok(())
}

fn read_overlays(tx: &Transaction<'_>, window: &Window) -> CommandResult<Vec<CalendarOverlay>> {
    let mut result = Vec::new();
    predictions(tx, window, &mut result)?;
    habits(tx, window, &mut result)?;
    actuals(tx, window, &mut result)?;
    Ok(result)
}

#[tauri::command(rename_all = "camelCase")]
pub(crate) async fn list_calendar_overlays(
    app_handle: tauri::AppHandle,
    start: String,
    end: String,
    display_timezone: String,
) -> CommandResult<Vec<CalendarOverlay>> {
    tauri::async_runtime::spawn_blocking(move || {
        let window = Window::new(
            start.parse().map_err(failure)?,
            end.parse().map_err(failure)?,
            &display_timezone,
            Timestamp::now(),
        )?;
        let mut conn = crate::board_task_editor::app_database(&app_handle)?;
        let tx = conn.transaction().map_err(failure)?;
        read_overlays(&tx, &window)
    })
    .await
    .map_err(failure)?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::persistence::run_migrations;
    use rusqlite::Connection;

    fn fixture() -> Connection {
        let mut conn = Connection::open_in_memory().unwrap();
        run_migrations(&mut conn).unwrap();
        conn.execute_batch(
            "INSERT INTO lists(id,title,sort_rank,created_at,updated_at)
             VALUES('list','Inbox',0,'2026-09-07T00:00:00Z','2026-09-07T00:00:00Z');
             INSERT INTO tasks(id,list_id,title,manual_lane,sort_rank,created_at,updated_at)
             VALUES('11111111-1111-4111-8111-111111111111','list','Read','backlog',0,
                    '2026-09-07T00:00:00Z','2026-09-07T00:00:00Z');",
        )
        .unwrap();
        conn
    }

    fn week() -> Window {
        Window::new(
            "2026-09-07".parse().unwrap(),
            "2026-09-13".parse().unwrap(),
            "UTC",
            "2026-09-07T00:00:00Z".parse().unwrap(),
        )
        .unwrap()
    }

    #[test]
    fn forecast_never_reuses_a_skip_or_detached_slot_and_honors_count_across_pages() {
        let mut conn = fixture();
        conn.execute_batch(
            "INSERT INTO recurrence_rules(id,parent_task_id,unit,interval_count,starts_local_date,
                max_occurrences,created_at,updated_at)
             VALUES('22222222-2222-4222-8222-222222222222','11111111-1111-4111-8111-111111111111',
                 'day',1,'2026-09-07',4,'2026-09-07T00:00:00Z','2026-09-07T00:00:00Z');
             UPDATE tasks SET recurrence_rule_id='22222222-2222-4222-8222-222222222222';
             INSERT INTO recurrence_skips VALUES('22222222-2222-4222-8222-222222222222','2026-09-07','');
             INSERT INTO tasks(id,list_id,title,manual_lane,sort_rank,created_at,updated_at)
             VALUES('child','list','Detached','backlog',1,'2026-09-07T00:00:00Z','2026-09-07T00:00:00Z');
             INSERT INTO recurrence_occurrences(child_task_id,recurrence_rule_id,occurrence_local_date,created_at)
             VALUES('child','22222222-2222-4222-8222-222222222222','2026-09-08','2026-09-07T00:00:00Z');
             PRAGMA query_only=ON;",
        ).unwrap();
        let tx = conn.transaction().unwrap();
        let items = read_overlays(&tx, &week()).unwrap();
        assert_eq!(
            items.iter().map(|r| r.day.as_str()).collect::<Vec<_>>(),
            ["2026-09-09", "2026-09-10"]
        );
        assert!(items
            .iter()
            .all(|r| r.task_id.is_none() && r.kind == "prediction"));
        let next = Window::new(
            "2026-09-10".parse().unwrap(),
            week().last,
            "UTC",
            week().now,
        )
        .unwrap();
        assert_eq!(read_overlays(&tx, &next).unwrap().len(), 1);
    }

    #[test]
    fn observed_intervals_split_at_midnight_preserve_pause_and_ignore_unlocated_seconds() {
        let mut conn = fixture();
        conn.execute_batch(
            "INSERT INTO sessions(id,task_id,kind,started_at,ended_at,duration_seconds,source,created_at,updated_at)
             VALUES('session','11111111-1111-4111-8111-111111111111','work',
               '2026-09-07T23:50:00Z','2026-09-08T00:30:00Z',1900,'focus',
               '2026-09-07T23:50:00Z','2026-09-08T00:30:00Z');
             INSERT INTO session_time_intervals(session_id,started_at,ended_at,elapsed_ms,credited_seconds,placement)
             VALUES ('session','2026-09-07T23:50:00Z','2026-09-08T00:04:00Z',840000,840,'observed'),
                    ('session','2026-09-08T00:04:00Z','2026-09-08T00:10:00Z',360000,360,'observed'),
                    ('session','2026-09-08T00:20:00Z','2026-09-08T00:30:00Z',600000,600,'observed'),
                    ('session',NULL,NULL,NULL,100,'unallocated');",
        ).unwrap();
        let tx = conn.transaction().unwrap();
        let items = read_overlays(&tx, &week()).unwrap();
        assert_eq!(
            items.iter().map(|r| r.minute.unwrap()).collect::<Vec<_>>(),
            [1430, 0, 20]
        );
        assert!(items
            .iter()
            .all(|r| r.kind == "actual" && r.duration_minutes == Some(10)));
    }

    #[test]
    fn habit_forecast_begins_after_snapshot_and_never_creates_periods() {
        let mut conn = fixture();
        let config = serde_json::json!({
            "name":"Read", "start":"2026-09-07", "unit":"seconds", "target":600,
            "slots":[{"weekday":0,"time":"","label":""},{"weekday":1,"time":"","label":""}],
            "timer":false, "inFocus":false, "onCalendar":true
        });
        conn.execute(
            "INSERT INTO habits(id,list_id,name,config,next_day)
             VALUES('habit','list','Read',?1,'2026-09-08')",
            [config.to_string()],
        )
        .unwrap();
        conn.execute_batch(
            "INSERT INTO habit_periods(habit_id,day,slot,timezone,name,label,unit,target,timer,in_focus,on_calendar,checked)
             VALUES('habit','2026-09-07','','UTC','Earlier name','','count',1,0,0,1,1);
             PRAGMA query_only=ON;",
        ).unwrap();
        let tx = conn.transaction().unwrap();
        let items = read_overlays(&tx, &week()).unwrap();
        assert_eq!(items.len(), 2);
        assert!(items[0].completed);
        assert_eq!(items[0].title, "Earlier name");
        assert_eq!(items[1].day, "2026-09-08");
        assert_eq!(items[1].duration_minutes, Some(10));
    }
}
