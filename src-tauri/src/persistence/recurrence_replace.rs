use crate::domain::ids::{RecurrenceRuleId, TaskId};
use crate::domain::model::RecurrenceUnit;
use crate::domain::recurrence::{RecurrenceRuleRecord, UpdateRecurrenceRuleInput};
use crate::persistence::lists::{get_list, ListStoreError};
use crate::persistence::recurrence::{get_recurrence_rule, RecurrenceStoreError};
use crate::persistence::tasks::{get_task, TaskStoreError};
use crate::scheduling::{validate_timezone_identifier, SchedulingError};
use chrono::{DateTime, NaiveDate, NaiveTime};
use rusqlite::{params, Connection, TransactionBehavior};
use std::fmt::{Display, Formatter};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReplaceExistingReport {
    pub updated_rule: RecurrenceRuleRecord,
    pub removed_child_ids: Vec<TaskId>,
    pub detached_modified_child_ids: Vec<TaskId>,
}

#[derive(Debug)]
pub enum ReplaceExistingError {
    Sqlite(rusqlite::Error),
    Store(RecurrenceStoreError),
    Task(TaskStoreError),
    List(ListStoreError),
    Scheduling(SchedulingError),
    ReplaceFlagRequired,
    InvalidTimestamp,
    InvalidInterval,
    InvalidPattern,
    InvalidStartDate,
    InvalidLocalTime,
    InvalidTimeTimezoneShape,
    ParentArchived(TaskId),
    ParentCompleted(TaskId),
    ParentListArchived,
    ParentRuleLinkMismatch(TaskId),
    InvalidStoredChildIdentity,
}

impl Display for ReplaceExistingError {
    fn fmt(&self, formatter: &mut Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Sqlite(error) => write!(formatter, "replace-existing recurrence failed: {error}"),
            Self::Store(error) => Display::fmt(error, formatter),
            Self::Task(error) => Display::fmt(error, formatter),
            Self::List(error) => Display::fmt(error, formatter),
            Self::Scheduling(error) => Display::fmt(error, formatter),
            Self::ReplaceFlagRequired => formatter.write_str(
                "replace-existing recurrence requires replace_existing to be explicitly enabled",
            ),
            Self::InvalidTimestamp => {
                formatter.write_str("replace-existing timestamp must be RFC 3339")
            }
            Self::InvalidInterval => {
                formatter.write_str("recurrence interval must be greater than zero")
            }
            Self::InvalidPattern => {
                formatter.write_str("recurrence selector shape is invalid for the selected unit")
            }
            Self::InvalidStartDate => {
                formatter.write_str("recurrence start date must use YYYY-MM-DD")
            }
            Self::InvalidLocalTime => {
                formatter.write_str("recurrence local time must use 24-hour HH:MM")
            }
            Self::InvalidTimeTimezoneShape => formatter.write_str(
                "recurrence local time and timezone must either both be present or both be absent",
            ),
            Self::ParentArchived(id) => write!(formatter, "recurrence parent is archived: {id}"),
            Self::ParentCompleted(id) => write!(formatter, "recurrence parent is completed: {id}"),
            Self::ParentListArchived => formatter.write_str("recurrence parent list is archived"),
            Self::ParentRuleLinkMismatch(id) => write!(
                formatter,
                "recurrence parent task does not link to the replaced recurrence rule: {id}"
            ),
            Self::InvalidStoredChildIdentity => {
                formatter.write_str("stored recurrence child identity is invalid")
            }
        }
    }
}

impl std::error::Error for ReplaceExistingError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Sqlite(error) => Some(error),
            Self::Store(error) => Some(error),
            Self::Task(error) => Some(error),
            Self::List(error) => Some(error),
            Self::Scheduling(error) => Some(error),
            _ => None,
        }
    }
}

impl From<rusqlite::Error> for ReplaceExistingError {
    fn from(value: rusqlite::Error) -> Self {
        Self::Sqlite(value)
    }
}

impl From<RecurrenceStoreError> for ReplaceExistingError {
    fn from(value: RecurrenceStoreError) -> Self {
        Self::Store(value)
    }
}

impl From<TaskStoreError> for ReplaceExistingError {
    fn from(value: TaskStoreError) -> Self {
        Self::Task(value)
    }
}

impl From<ListStoreError> for ReplaceExistingError {
    fn from(value: ListStoreError) -> Self {
        Self::List(value)
    }
}

impl From<SchedulingError> for ReplaceExistingError {
    fn from(value: SchedulingError) -> Self {
        Self::Scheduling(value)
    }
}

#[derive(Debug)]
struct NormalizedReplacement {
    interval_count: i64,
    unit: RecurrenceUnit,
    weekday_mask: u8,
    month_day: Option<u8>,
    month_weekday_ordinal: Option<u8>,
    starts_local_date: String,
    local_time: Option<String>,
    timezone: Option<String>,
}

fn normalize_replacement(
    input: &UpdateRecurrenceRuleInput,
) -> Result<NormalizedReplacement, ReplaceExistingError> {
    if !input.replace_existing {
        return Err(ReplaceExistingError::ReplaceFlagRequired);
    }
    if input.interval_count == 0 {
        return Err(ReplaceExistingError::InvalidInterval);
    }
    if input.weekday_mask > 127
        || input.month_day.is_some_and(|day| !(1..=31).contains(&day))
        || input
            .month_weekday_ordinal
            .is_some_and(|value| !(1..=5).contains(&value))
    {
        return Err(ReplaceExistingError::InvalidPattern);
    }

    let valid_pattern = match input.unit {
        RecurrenceUnit::Day | RecurrenceUnit::Year => {
            input.weekday_mask == 0
                && input.month_day.is_none()
                && input.month_weekday_ordinal.is_none()
        }
        RecurrenceUnit::Week => {
            input.weekday_mask != 0
                && input.month_day.is_none()
                && input.month_weekday_ordinal.is_none()
        }
        RecurrenceUnit::Month => {
            ((input.weekday_mask != 0) ^ input.month_day.is_some())
                && input.month_weekday_ordinal.is_none_or(|_| {
                    input.month_day.is_none() && input.weekday_mask.count_ones() == 1
                })
        }
    };
    if !valid_pattern {
        return Err(ReplaceExistingError::InvalidPattern);
    }

    let starts_local_date = NaiveDate::parse_from_str(input.starts_local_date.trim(), "%Y-%m-%d")
        .map_err(|_| ReplaceExistingError::InvalidStartDate)?
        .format("%Y-%m-%d")
        .to_string();

    let (local_time, timezone) = match (input.local_time.as_deref(), input.timezone.as_deref()) {
        (None, None) => (None, None),
        (Some(local_time), Some(timezone)) => {
            let local_time = NaiveTime::parse_from_str(local_time.trim(), "%H:%M")
                .map_err(|_| ReplaceExistingError::InvalidLocalTime)?
                .format("%H:%M")
                .to_string();
            let timezone = validate_timezone_identifier(timezone)?;
            (Some(local_time), Some(timezone))
        }
        _ => return Err(ReplaceExistingError::InvalidTimeTimezoneShape),
    };

    Ok(NormalizedReplacement {
        interval_count: i64::from(input.interval_count),
        unit: input.unit,
        weekday_mask: input.weekday_mask,
        month_day: input.month_day,
        month_weekday_ordinal: input.month_weekday_ordinal,
        starts_local_date,
        local_time,
        timezone,
    })
}

fn parse_child_id(value: String) -> Result<TaskId, ReplaceExistingError> {
    TaskId::parse_str(&value).map_err(|_| ReplaceExistingError::InvalidStoredChildIdentity)
}

fn has_owned_history(conn: &Connection, child_id: TaskId) -> Result<bool, ReplaceExistingError> {
    let child_id = child_id.to_string();
    let exists: i64 = conn.query_row(
        "SELECT EXISTS(
            SELECT 1 FROM recurrence_occurrences WHERE child_task_id = ?1 AND edited = 1
            UNION ALL SELECT 1 FROM subtasks WHERE task_id = ?1
            UNION ALL SELECT 1 FROM task_notes WHERE task_id = ?1
            UNION ALL SELECT 1 FROM reminders WHERE task_id = ?1
            UNION ALL SELECT 1 FROM task_alert_rules WHERE task_id = ?1
            UNION ALL SELECT 1 FROM task_alert_events WHERE task_id = ?1
            UNION ALL SELECT 1 FROM task_tags WHERE task_id = ?1
            UNION ALL SELECT 1 FROM calendar_blocks WHERE task_id = ?1
            UNION ALL SELECT 1 FROM calendar_undo WHERE task_id = ?1
            UNION ALL SELECT 1 FROM task_time_adjustments WHERE task_id = ?1
            UNION ALL SELECT 1 FROM sessions WHERE task_id = ?1
            UNION ALL SELECT 1 FROM task_timer_preferences WHERE task_id = ?1
         )",
        [child_id],
        |row| row.get(0),
    )?;
    Ok(exists == 1)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RecurrenceRemovalPreview {
    pub deletable_child_count: usize,
    pub protected_child_count: usize,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RecurrenceRemovalReport {
    pub removed_child_ids: Vec<TaskId>,
    pub detached_child_ids: Vec<TaskId>,
}

#[derive(Debug)]
struct LinkedChildCandidate {
    id: TaskId,
    completed_at: Option<String>,
    archived_at: Option<String>,
    created_at: String,
    updated_at: String,
    manual_adjustment: i64,
}

fn linked_child_candidates(
    conn: &Connection,
    rule_id: RecurrenceRuleId,
    parent_id: TaskId,
) -> Result<Vec<LinkedChildCandidate>, ReplaceExistingError> {
    let mut statement = conn.prepare(
        "SELECT t.id, t.completed_at, t.archived_at, t.created_at, t.updated_at,
                t.manual_time_adjustment_seconds
         FROM recurrence_occurrences ro
         JOIN tasks t ON t.id = ro.child_task_id
         WHERE ro.recurrence_rule_id = ?1
           AND t.recurrence_parent_task_id = ?2
         ORDER BY ro.occurrence_local_date, COALESCE(ro.occurrence_local_time, ''), t.id",
    )?;
    let rows = statement.query_map(params![rule_id.to_string(), parent_id.to_string()], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, Option<String>>(1)?,
            row.get::<_, Option<String>>(2)?,
            row.get::<_, String>(3)?,
            row.get::<_, String>(4)?,
            row.get::<_, i64>(5)?,
        ))
    })?;
    let raw: Vec<_> = rows.collect::<Result<_, _>>()?;
    drop(statement);

    raw.into_iter()
        .map(
            |(raw_id, completed_at, archived_at, created_at, updated_at, manual_adjustment)| {
                Ok(LinkedChildCandidate {
                    id: parse_child_id(raw_id)?,
                    completed_at,
                    archived_at,
                    created_at,
                    updated_at,
                    manual_adjustment,
                })
            },
        )
        .collect()
}

fn child_is_safely_deletable(
    conn: &Connection,
    child: &LinkedChildCandidate,
) -> Result<bool, ReplaceExistingError> {
    if child.completed_at.is_some() || child.archived_at.is_some() {
        return Ok(false);
    }
    Ok(child.created_at == child.updated_at
        && child.manual_adjustment == 0
        && !has_owned_history(conn, child.id)?)
}

// Called only inside the same immediate transaction that checked the rule
// and its nominal date. Never discard edits, detached tasks or timer history.
pub(crate) fn remove_pristine_child(
    conn: &Connection,
    child_id: TaskId,
    parent_id: TaskId,
) -> Result<bool, ReplaceExistingError> {
    let child = get_task(conn, child_id)?;
    if child.recurrence_parent_task_id != Some(parent_id)
        || child.completed_at.is_some()
        || child.archived_at.is_some()
        || child.manual_time_adjustment_seconds != 0
        || conn.query_row(
            "SELECT edited FROM recurrence_occurrences WHERE child_task_id=?1",
            [child.id.to_string()],
            |row| row.get::<_, bool>(0),
        )?
        || has_owned_history(conn, child.id)?
    {
        return Ok(false);
    }
    Ok(conn.execute("DELETE FROM tasks WHERE id=?1", [child.id.to_string()])? == 1)
}

pub fn recurrence_removal_preview(
    conn: &Connection,
    rule_id: RecurrenceRuleId,
) -> Result<RecurrenceRemovalPreview, ReplaceExistingError> {
    let current = get_recurrence_rule(conn, rule_id)?;
    let parent = get_task(conn, current.parent_task_id)?;
    if parent.recurrence_rule_id != Some(rule_id) {
        return Err(ReplaceExistingError::ParentRuleLinkMismatch(parent.id));
    }
    let candidates = linked_child_candidates(conn, rule_id, parent.id)?;
    let mut deletable_child_count = 0;
    let mut protected_child_count = 0;
    for child in candidates {
        if child_is_safely_deletable(conn, &child)? {
            deletable_child_count += 1;
        } else {
            protected_child_count += 1;
        }
    }

    let linked_child_count: usize = conn
        .query_row(
            "SELECT COUNT(*) FROM tasks WHERE recurrence_parent_task_id = ?1",
            [parent.id.to_string()],
            |row| row.get::<_, i64>(0),
        )?
        .try_into()
        .map_err(|_| ReplaceExistingError::InvalidStoredChildIdentity)?;
    let classified_child_count = deletable_child_count + protected_child_count;
    protected_child_count += linked_child_count.saturating_sub(classified_child_count);

    Ok(RecurrenceRemovalPreview {
        deletable_child_count,
        protected_child_count,
    })
}

pub fn remove_recurrence_if_expected(
    conn: &mut Connection,
    rule_id: RecurrenceRuleId,
    expected_updated_at: &str,
    delete_existing_tasks: bool,
    now: &str,
) -> Result<RecurrenceRemovalReport, ReplaceExistingError> {
    DateTime::parse_from_rfc3339(now).map_err(|_| ReplaceExistingError::InvalidTimestamp)?;
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let current = get_recurrence_rule(&tx, rule_id)?;
    if current.updated_at != expected_updated_at {
        return Err(ReplaceExistingError::Store(
            RecurrenceStoreError::ExpectedVersionMismatch(rule_id),
        ));
    }

    let parent = get_task(&tx, current.parent_task_id)?;
    if parent.archived_at.is_some() {
        return Err(ReplaceExistingError::ParentArchived(parent.id));
    }
    let list = get_list(&tx, parent.list_id)?;
    if list.archived_at.is_some() {
        return Err(ReplaceExistingError::ParentListArchived);
    }
    if parent.recurrence_rule_id != Some(rule_id) {
        return Err(ReplaceExistingError::ParentRuleLinkMismatch(parent.id));
    }

    let candidates = linked_child_candidates(&tx, rule_id, parent.id)?;
    let mut removed_child_ids = Vec::new();
    let mut detached_child_ids = Vec::new();

    for child in candidates {
        if delete_existing_tasks && child_is_safely_deletable(&tx, &child)? {
            let deleted = tx.execute(
                "DELETE FROM tasks
                 WHERE id = ?1
                   AND recurrence_parent_task_id = ?2
                   AND completed_at IS NULL
                   AND archived_at IS NULL",
                params![child.id.to_string(), parent.id.to_string()],
            )?;
            if deleted != 1 {
                return Err(ReplaceExistingError::ParentRuleLinkMismatch(parent.id));
            }
            removed_child_ids.push(child.id);
            continue;
        }

        let detached = tx.execute(
            "UPDATE tasks
             SET recurrence_parent_task_id = NULL, updated_at = ?1
             WHERE id = ?2
               AND recurrence_parent_task_id = ?3",
            params![now, child.id.to_string(), parent.id.to_string()],
        )?;
        if detached != 1 {
            return Err(ReplaceExistingError::ParentRuleLinkMismatch(parent.id));
        }
        detached_child_ids.push(child.id);
    }

    // Fail safe for legacy/corrupt linkage: if a task still points at the recurrence
    // parent but lacks a recurrence_occurrences row, never leave that relationship
    // dangling after the rule is deleted. Such tasks are preserved and detached.
    let mut remaining_statement = tx.prepare(
        "SELECT id
         FROM tasks
         WHERE recurrence_parent_task_id = ?1
         ORDER BY id",
    )?;
    let remaining_rows =
        remaining_statement.query_map([parent.id.to_string()], |row| row.get::<_, String>(0))?;
    let remaining_raw_ids: Vec<_> = remaining_rows.collect::<Result<_, _>>()?;
    drop(remaining_statement);

    for raw_id in remaining_raw_ids {
        let child_id = parse_child_id(raw_id)?;
        let detached = tx.execute(
            "UPDATE tasks
             SET recurrence_parent_task_id = NULL, updated_at = ?1
             WHERE id = ?2
               AND recurrence_parent_task_id = ?3",
            params![now, child_id.to_string(), parent.id.to_string()],
        )?;
        if detached != 1 {
            return Err(ReplaceExistingError::ParentRuleLinkMismatch(parent.id));
        }
        if !detached_child_ids.contains(&child_id) {
            detached_child_ids.push(child_id);
        }
    }

    let deleted_rule = tx.execute(
        "DELETE FROM recurrence_rules WHERE id = ?1",
        [rule_id.to_string()],
    )?;
    if deleted_rule != 1 {
        return Err(ReplaceExistingError::Store(RecurrenceStoreError::NotFound(
            rule_id,
        )));
    }
    tx.execute(
        "UPDATE tasks SET updated_at = ?1 WHERE id = ?2",
        params![now, parent.id.to_string()],
    )?;

    let parent_after = get_task(&tx, parent.id)?;
    if parent_after.recurrence_rule_id.is_some() {
        return Err(ReplaceExistingError::ParentRuleLinkMismatch(parent.id));
    }

    tx.commit()?;
    Ok(RecurrenceRemovalReport {
        removed_child_ids,
        detached_child_ids,
    })
}

fn replace_existing_tasks_inner(
    conn: &mut Connection,
    rule_id: RecurrenceRuleId,
    expected_updated_at: Option<&str>,
    input: UpdateRecurrenceRuleInput,
    now: &str,
) -> Result<ReplaceExistingReport, ReplaceExistingError> {
    DateTime::parse_from_rfc3339(now).map_err(|_| ReplaceExistingError::InvalidTimestamp)?;
    let normalized = normalize_replacement(&input)?;

    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let current = get_recurrence_rule(&tx, rule_id)?;
    if expected_updated_at.is_some_and(|expected| expected != current.updated_at) {
        return Err(ReplaceExistingError::Store(
            RecurrenceStoreError::ExpectedVersionMismatch(rule_id),
        ));
    }
    let parent = get_task(&tx, current.parent_task_id)?;
    if parent.archived_at.is_some() {
        return Err(ReplaceExistingError::ParentArchived(parent.id));
    }
    if parent.completed_at.is_some() {
        return Err(ReplaceExistingError::ParentCompleted(parent.id));
    }
    let list = get_list(&tx, parent.list_id)?;
    if list.archived_at.is_some() {
        return Err(ReplaceExistingError::ParentListArchived);
    }
    if parent.recurrence_rule_id != Some(rule_id) {
        return Err(ReplaceExistingError::ParentRuleLinkMismatch(parent.id));
    }

    let mut statement = tx.prepare(
        "SELECT t.id, t.completed_at, t.archived_at, t.created_at, t.updated_at,
                t.manual_time_adjustment_seconds
         FROM recurrence_occurrences ro
         JOIN tasks t ON t.id = ro.child_task_id
         WHERE ro.recurrence_rule_id = ?1
           AND t.recurrence_parent_task_id = ?2
         ORDER BY ro.occurrence_local_date, COALESCE(ro.occurrence_local_time, ''), t.id",
    )?;
    let rows = statement.query_map(params![rule_id.to_string(), parent.id.to_string()], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, Option<String>>(1)?,
            row.get::<_, Option<String>>(2)?,
            row.get::<_, String>(3)?,
            row.get::<_, String>(4)?,
            row.get::<_, i64>(5)?,
        ))
    })?;
    let candidates: Vec<_> = rows.collect::<Result<_, _>>()?;
    drop(statement);

    let mut removed_child_ids = Vec::new();
    let mut detached_modified_child_ids = Vec::new();

    for (raw_id, completed_at, archived_at, created_at, updated_at, manual_adjustment) in candidates
    {
        let child_id = parse_child_id(raw_id)?;
        if completed_at.is_some() || archived_at.is_some() {
            continue;
        }

        let pristine = created_at == updated_at
            && manual_adjustment == 0
            && !has_owned_history(&tx, child_id)?;
        if pristine {
            let deleted = tx.execute(
                "DELETE FROM tasks
                 WHERE id = ?1
                   AND recurrence_parent_task_id = ?2
                   AND completed_at IS NULL
                   AND archived_at IS NULL",
                params![child_id.to_string(), parent.id.to_string()],
            )?;
            if deleted == 1 {
                removed_child_ids.push(child_id);
            } else {
                return Err(ReplaceExistingError::ParentRuleLinkMismatch(parent.id));
            }
        } else {
            let detached = tx.execute(
                "UPDATE tasks
                 SET recurrence_parent_task_id = NULL, updated_at = ?1
                 WHERE id = ?2
                   AND recurrence_parent_task_id = ?3
                   AND completed_at IS NULL
                   AND archived_at IS NULL",
                params![now, child_id.to_string(), parent.id.to_string()],
            )?;
            if detached != 1 {
                return Err(ReplaceExistingError::ParentRuleLinkMismatch(parent.id));
            }
            // Keep the occurrence row as the durable idempotency reservation for this
            // preserved child. The task is user-independent, but this rule must not
            // regenerate the same occurrence and create a duplicate beside it.
            detached_modified_child_ids.push(child_id);
        }
    }

    let changed = tx.execute(
        "UPDATE recurrence_rules
         SET interval_count = ?1,
             unit = ?2,
             weekday_mask = ?3,
             month_day = ?4,
             starts_local_date = ?5,
             local_time = ?6,
             timezone = ?7,
             replace_existing = 1,
             last_materialized_local_date = NULL,
             updated_at = ?8,
             month_weekday_ordinal = ?10
         WHERE id = ?9",
        params![
            normalized.interval_count,
            normalized.unit.as_str(),
            i64::from(normalized.weekday_mask),
            normalized.month_day.map(i64::from),
            normalized.starts_local_date,
            normalized.local_time,
            normalized.timezone,
            now,
            rule_id.to_string(),
            normalized.month_weekday_ordinal.map(i64::from)
        ],
    )?;
    if changed != 1 {
        return Err(ReplaceExistingError::Store(RecurrenceStoreError::NotFound(
            rule_id,
        )));
    }
    tx.execute(
        "UPDATE tasks SET updated_at = ?1 WHERE id = ?2",
        params![now, parent.id.to_string()],
    )?;

    super::recurrence::write_limits(&tx, rule_id, &normalized.starts_local_date, &input.limits)?;
    let updated_rule = get_recurrence_rule(&tx, rule_id)?;
    tx.commit()?;

    Ok(ReplaceExistingReport {
        updated_rule,
        removed_child_ids,
        detached_modified_child_ids,
    })
}

pub fn replace_existing_tasks(
    conn: &mut Connection,
    rule_id: RecurrenceRuleId,
    input: UpdateRecurrenceRuleInput,
    now: &str,
) -> Result<ReplaceExistingReport, ReplaceExistingError> {
    replace_existing_tasks_inner(conn, rule_id, None, input, now)
}

pub fn replace_existing_tasks_if_expected(
    conn: &mut Connection,
    rule_id: RecurrenceRuleId,
    expected_updated_at: &str,
    input: UpdateRecurrenceRuleInput,
    now: &str,
) -> Result<ReplaceExistingReport, ReplaceExistingError> {
    replace_existing_tasks_inner(conn, rule_id, Some(expected_updated_at), input, now)
}
