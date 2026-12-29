use super::*;
use crate::persistence::recurrence_replace::remove_pristine_child;
use chrono::{Days, Local, Months};

#[derive(Clone, Copy, Deserialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum RoutineAction {
    Pause,
    Resume,
    Skip,
}

pub(super) fn within_end(rule: &RecurrenceRuleRecord, day: NaiveDate) -> bool {
    rule.limits
        .end_local_date
        .as_ref()
        .is_none_or(|end| day.to_string().as_str() <= end.as_str())
}

fn floor(conn: &Connection, rule: &RecurrenceRuleRecord) -> Result<NaiveDate, RecurrenceError> {
    let value: String = conn.query_row(
        "SELECT max(starts_local_date, coalesce(resume_local_date, starts_local_date))
         FROM recurrence_rules WHERE id=?1",
        [rule.id.to_string()],
        |row| row.get(0),
    )?;
    parse_date(&value, RecurrenceError::InvalidRuleStartDate)
}

// Limits count nominal slots, including an explicit skip. A pause consumes
// no slots. Moving or detaching a task leaves its reservation intact.
fn capacity(conn: &Connection, rule: &RecurrenceRuleRecord) -> Result<u64, RecurrenceError> {
    let Some(limit) = rule.limits.max_occurrences else {
        return Ok(u64::MAX);
    };
    let used: i64 = conn.query_row(
        "SELECT (SELECT count(*) FROM recurrence_occurrences WHERE recurrence_rule_id=?1)
              + (SELECT count(*) FROM recurrence_skips WHERE rule_id=?1)",
        [rule.id.to_string()],
        |row| row.get(0),
    )?;
    Ok(u64::from(limit).saturating_sub(used as u64))
}

fn skipped(
    conn: &Connection,
    rule: &RecurrenceRuleRecord,
    date: &str,
) -> Result<bool, RecurrenceError> {
    Ok(conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM recurrence_skips WHERE rule_id=?1 AND local_date=?2
             AND local_time=coalesce(?3,''))",
        params![rule.id.to_string(), date, rule.local_time],
        |row| row.get(0),
    )?)
}

fn advance(rule: &RecurrenceRuleRecord, date: NaiveDate) -> Result<NaiveDate, RecurrenceError> {
    let n = rule.interval_count;
    let next = match rule.unit {
        RecurrenceUnit::Day => date.checked_add_days(Days::new(u64::from(n))),
        RecurrenceUnit::Week => date.checked_add_days(Days::new(u64::from(n) * 7)),
        RecurrenceUnit::Month => date.checked_add_months(Months::new(n)),
        RecurrenceUnit::Year => n
            .checked_mul(12)
            .and_then(|m| date.checked_add_months(Months::new(m))),
    };
    next.filter(|d| d.year() <= 9999)
        .ok_or(RecurrenceError::DateArithmeticOverflow)
}

fn completion_day(rule: &RecurrenceRuleRecord, value: &str) -> Result<NaiveDate, RecurrenceError> {
    if let Some(zone) = &rule.timezone {
        let zone =
            jiff::tz::TimeZone::get(zone).map_err(|_| RecurrenceError::InvalidRuleTimezone)?;
        let instant = value
            .parse::<jiff::Timestamp>()
            .map_err(|_| RecurrenceError::InvalidTimestamp)?;
        parse_date(
            &zone.to_datetime(instant).date().to_string(),
            RecurrenceError::InvalidTimestamp,
        )
    } else {
        Ok(DateTime::parse_from_rfc3339(value)
            .map_err(|_| RecurrenceError::InvalidTimestamp)?
            .with_timezone(&Local)
            .date_naive())
    }
}

// Read the previous real Done, never a forecast or its planned time. A
// reopened or detached pending occurrence still owns its original slot.
fn completion_candidate(
    conn: &Connection,
    rule: &RecurrenceRuleRecord,
) -> Result<Option<(NaiveDate, String)>, RecurrenceError> {
    let id = rule.id.to_string();
    let pending: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM recurrence_occurrences o JOIN tasks t ON t.id=o.child_task_id
         WHERE o.recurrence_rule_id=?1 AND t.completed_at IS NULL AND t.archived_at IS NULL)",
        [&id],
        |row| row.get(0),
    )?;
    if pending || capacity(conn, rule)? == 0 {
        return Ok(None);
    }
    let previous: Option<(String, String)> = conn.query_row(
        "SELECT t.id,t.completed_at FROM recurrence_occurrences o JOIN tasks t ON t.id=o.child_task_id
         WHERE o.recurrence_rule_id=?1 AND t.completed_at IS NOT NULL
         ORDER BY julianday(t.completed_at) DESC, o.rowid DESC LIMIT 1",
        [&id], |row| Ok((row.get(0)?, row.get(1)?)),
    ).optional()?;
    let earliest = floor(conn, rule)?;
    let (mut day, source) = if let Some((source, done)) = previous {
        (
            advance(rule, completion_day(rule, &done)?)?.max(earliest),
            source,
        )
    } else {
        (earliest, "start".to_owned())
    };
    if conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM recurrence_occurrences WHERE recurrence_rule_id=?1
           AND completion_source=?2)",
        params![id, source],
        |row| row.get::<_, bool>(0),
    )? {
        return Ok(None);
    }
    while within_end(rule, day) {
        let reserved: bool = conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM recurrence_occurrences WHERE recurrence_rule_id=?1
             AND occurrence_local_date=?2 AND coalesce(occurrence_local_time,'')=coalesce(?3,''))",
            params![id, day.to_string(), rule.local_time],
            |row| row.get(0),
        )?;
        if !reserved && !skipped(conn, rule, &day.to_string())? {
            return Ok(Some((day, source)));
        }
        day = advance(rule, day)?;
    }
    Ok(None)
}

pub(super) fn due(
    tx: &Transaction<'_>,
    rule: &RecurrenceRuleRecord,
    current: NaiveDate,
) -> Result<(Vec<RecurrenceOccurrence>, Option<String>), RecurrenceError> {
    if !rule.is_active {
        return Ok((vec![], None));
    }
    if rule.limits.from_completion {
        let Some((date, source)) = completion_candidate(tx, rule)? else {
            return Ok((vec![], None));
        };
        let through = monday_of(current)?
            .checked_add_days(Days::new(6))
            .ok_or(RecurrenceError::DateArithmeticOverflow)?;
        if date > through {
            return Ok((vec![], None));
        }
        return Ok((
            vec![RecurrenceOccurrence {
                local_date: date.to_string(),
                local_time: rule.local_time.clone(),
            }],
            Some(source),
        ));
    }
    let earliest = floor(tx, rule)?.to_string();
    let mut remaining = capacity(tx, rule)?;
    let mut result = Vec::new();
    for occurrence in occurrences_for_materialization_week(rule, &current.to_string())? {
        if occurrence.local_date < earliest || skipped(tx, rule, &occurrence.local_date)? {
            continue;
        }
        if existing_occurrence_child(tx, rule.id, &occurrence)?.is_none() {
            if remaining == 0 {
                continue;
            }
            remaining -= 1;
        }
        result.push(occurrence);
    }
    Ok((result, None))
}

// Jump over off-cycle weeks/months/years. For a fifth weekday or leap
// day, an aligned period can still contain no valid calendar date.
fn align(rule: &RecurrenceRuleRecord, start: NaiveDate, day: NaiveDate) -> Option<NaiveDate> {
    let n = i64::from(rule.interval_count);
    let offset = |diff: i64| (-diff).rem_euclid(n);
    match rule.unit {
        RecurrenceUnit::Day => {
            day.checked_add_days(Days::new(offset((day - start).num_days()) as u64))
        }
        RecurrenceUnit::Week => {
            let monday = monday_of(day).ok()?;
            let weeks = offset((monday - monday_of(start).ok()?).num_days() / 7);
            if weeks == 0 {
                Some(day)
            } else {
                monday.checked_add_days(Days::new((weeks * 7) as u64))
            }
        }
        RecurrenceUnit::Month => {
            let months = offset(month_index(day) - month_index(start));
            if months == 0 {
                Some(day)
            } else {
                day.with_day(1)?
                    .checked_add_months(Months::new(months as u32))
            }
        }
        RecurrenceUnit::Year => {
            let mut year = i64::from(day.year()) + offset(i64::from(day.year() - start.year()));
            while year <= 9999 {
                if let Some(date) = NaiveDate::from_ymd_opt(year as i32, start.month(), start.day())
                {
                    if date >= day {
                        return Some(date);
                    }
                }
                year += n;
            }
            None
        }
    }
}

/// P4. Exclude every durable reservation, including rescheduled, detached
/// and completed children. A finite rule spends slots before the visible page.
pub(crate) fn projected_dates(
    conn: &Connection,
    rule: &RecurrenceRuleRecord,
    today: NaiveDate,
    first: NaiveDate,
    last: NaiveDate,
) -> Result<Vec<NaiveDate>, RecurrenceError> {
    let first = first.max(today);
    if !rule.is_active || first > last {
        return Ok(Vec::new());
    }
    if rule.limits.from_completion {
        return Ok(completion_candidate(conn, rule)?
            .map(|(date, _)| date)
            .filter(|date| (first..=last).contains(date))
            .into_iter()
            .collect());
    }
    let mut remaining = capacity(conn, rule)?;
    if remaining == 0 {
        return Ok(Vec::new());
    }
    let start = parse_date(
        &rule.starts_local_date,
        RecurrenceError::InvalidRuleStartDate,
    )?;
    let mut cursor = floor(conn, rule)?.max(if rule.limits.max_occurrences.is_some() {
        today
    } else {
        first
    });
    let mut stmt = conn.prepare(
        "SELECT occurrence_local_date FROM recurrence_occurrences
         WHERE recurrence_rule_id=?1 AND coalesce(occurrence_local_time,'')=coalesce(?2,'')
           AND occurrence_local_date BETWEEN ?3 AND ?4
         UNION ALL SELECT local_date FROM recurrence_skips WHERE rule_id=?1
           AND local_time=coalesce(?2,'') AND local_date BETWEEN ?3 AND ?4",
    )?;
    let reserved = stmt
        .query_map(
            params![
                rule.id.to_string(),
                rule.local_time,
                cursor.to_string(),
                last.to_string()
            ],
            |row| row.get::<_, String>(0),
        )?
        .collect::<Result<std::collections::HashSet<_>, _>>()?;
    let mut output = Vec::new();
    while let Some(day) = align(rule, start, cursor) {
        if day > last || remaining == 0 || !within_end(rule, day) {
            break;
        }
        if is_occurrence_date(rule, start, day)? && !reserved.contains(&day.to_string()) {
            remaining -= 1;
            if day >= first {
                output.push(day);
            }
        }
        cursor = day
            .succ_opt()
            .ok_or(RecurrenceError::DateArithmeticOverflow)?;
    }
    Ok(output)
}

/// Read-only. Existing tasks win over projections and no forecast has a task ID.
pub fn next_local_date(
    conn: &Connection,
    rule: &RecurrenceRuleRecord,
    today: &str,
) -> Result<Option<String>, RecurrenceError> {
    if !rule.is_active {
        return Ok(None);
    }
    let existing: Option<String> = conn.query_row(
        "SELECT min(o.occurrence_local_date) FROM recurrence_occurrences o
         JOIN tasks t ON t.id=o.child_task_id
         WHERE o.recurrence_rule_id=?1 AND t.completed_at IS NULL AND t.archived_at IS NULL
           AND (o.occurrence_local_date>=?2 OR ?3)
           AND coalesce(o.occurrence_local_time,'')=coalesce(?4,'')",
        params![
            rule.id.to_string(),
            today,
            rule.limits.from_completion,
            rule.local_time
        ],
        |row| row.get(0),
    )?;
    if rule.limits.from_completion {
        if existing.is_some() {
            return Ok(existing);
        }
        return Ok(completion_candidate(conn, rule)?.map(|(day, _)| day.to_string()));
    }
    if capacity(conn, rule)? == 0 {
        return Ok(existing);
    }
    let start = parse_date(
        &rule.starts_local_date,
        RecurrenceError::InvalidRuleStartDate,
    )?;
    let mut cursor =
        parse_date(today, RecurrenceError::InvalidCurrentLocalDate)?.max(floor(conn, rule)?);
    while let Some(day) = align(rule, start, cursor) {
        if day.year() > 9999 || !within_end(rule, day) {
            break;
        }
        let date = day.to_string();
        if existing.as_ref().is_some_and(|value| value <= &date) {
            break;
        }
        if is_occurrence_date(rule, start, day)? && !skipped(conn, rule, &date)? {
            let reserved: bool = conn.query_row(
                "SELECT EXISTS(SELECT 1 FROM recurrence_occurrences WHERE recurrence_rule_id=?1
                 AND occurrence_local_date=?2 AND coalesce(occurrence_local_time,'')=coalesce(?3,''))",
                params![rule.id.to_string(), date, rule.local_time], |row| row.get(0),
            )?;
            if !reserved {
                return Ok(Some(date));
            }
        }
        cursor = day
            .succ_opt()
            .ok_or(RecurrenceError::DateArithmeticOverflow)?;
    }
    Ok(existing)
}

pub fn control_routine(
    conn: &mut Connection,
    id: RecurrenceRuleId,
    expected_version: &str,
    action: RoutineAction,
    expected_next: Option<&str>,
    today: &str,
    now: &str,
) -> Result<RecurrenceRuleRecord, RecurrenceError> {
    validate_timestamp(now)?;
    parse_date(today, RecurrenceError::InvalidCurrentLocalDate)?;
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let rule = get_recurrence_rule(&tx, id)?;
    let parent = get_task(&tx, rule.parent_task_id)?;
    if rule.updated_at != expected_version
        || rule.is_active == (action == RoutineAction::Resume)
        || parent.recurrence_rule_id != Some(id)
        || parent.completed_at.is_some()
        || parent.archived_at.is_some()
        || get_list(&tx, parent.list_id)?.archived_at.is_some()
    {
        return Err(RecurrenceError::StaleRoutine);
    }
    match action {
        RoutineAction::Pause => {
            // The week is pre-created. Withdraw only pristine future rows.
            let mut stmt = tx.prepare(
                "SELECT child_task_id FROM recurrence_occurrences WHERE recurrence_rule_id=?1
                 AND occurrence_local_date>?2",
            )?;
            let ids = stmt
                .query_map(params![id.to_string(), today], |row| {
                    row.get::<_, String>(0)
                })?
                .collect::<Result<Vec<_>, _>>()?;
            drop(stmt);
            for raw in ids {
                let child = TaskId::parse_str(&raw)
                    .map_err(|_| RecurrenceError::InvalidStoredOccurrenceChild)?;
                remove_pristine_child(&tx, child, parent.id)
                    .map_err(RecurrenceError::Replacement)?;
            }
        }
        RoutineAction::Resume => {
            tx.execute(
                "UPDATE recurrence_rules SET resume_local_date=?2,last_materialized_local_date=NULL
                        WHERE id=?1",
                params![id.to_string(), today],
            )?;
        }
        RoutineAction::Skip => {
            let date = expected_next.ok_or(RecurrenceError::StaleRoutine)?;
            if next_local_date(&tx, &rule, today)?.as_deref() != Some(date) {
                return Err(RecurrenceError::StaleRoutine);
            }
            let occurrence = RecurrenceOccurrence {
                local_date: date.into(),
                local_time: rule.local_time.clone(),
            };
            if let Some(child) = existing_occurrence_child(&tx, id, &occurrence)? {
                if !remove_pristine_child(&tx, child, parent.id)
                    .map_err(RecurrenceError::Replacement)?
                {
                    return Err(RecurrenceError::ProtectedOccurrence);
                }
            }
            tx.execute("INSERT INTO recurrence_skips(rule_id,local_date,local_time) VALUES(?1,?2,coalesce(?3,''))",
                params![id.to_string(), date, rule.local_time])?;
        }
    }
    tx.execute(
        "UPDATE recurrence_rules SET is_active=?2,updated_at=?3 WHERE id=?1",
        params![id.to_string(), action != RoutineAction::Pause, now],
    )?;
    tx.execute(
        "UPDATE tasks SET updated_at=?2 WHERE id=?1",
        params![parent.id.to_string(), now],
    )?;
    let updated = get_recurrence_rule(&tx, id)?;
    tx.commit()?;
    Ok(updated)
}
