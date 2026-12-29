use crate::domain::ids::{ListId, RecurrenceRuleId, TaskId};
use crate::domain::model::{PlanningLane, RecurrenceUnit};
use crate::domain::recurrence::RecurrenceRuleRecord;
use crate::domain::tasks::{TaskRecord, TaskSchedule};
use crate::error::{CommandError, CommandResult};
use crate::persistence;
use crate::persistence::lists::{active_lists, ListStoreError};
use crate::persistence::preferences::{get_preferences, PreferenceStoreError};
use crate::persistence::recurrence::{
    get_recurrence_rule as read_recurrence_rule, RecurrenceStoreError,
};
use crate::persistence::task_metadata::{task_time_taken_seconds, TaskMetadataError};
use crate::persistence::tasks::{active_tasks_in_bucket, get_task, TaskStoreError};
use crate::scheduling::{self, FocusEligibility, SchedulingError};
use chrono::NaiveDate;
use jiff::Timestamp;
use rusqlite::{params, Connection};
use serde::Serialize;
use std::collections::HashSet;
use std::fmt::{Display, Formatter};
use std::path::PathBuf;
use tauri::Manager;

const ACTIVE_MANUAL_LANES: [PlanningLane; 3] = [
    PlanningLane::Backlog,
    PlanningLane::ThisWeek,
    PlanningLane::Today,
];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ListBoardTargetKind {
    List,
    AllLists,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ListBoardTarget {
    pub kind: ListBoardTargetKind,
    pub id: Option<ListId>,
    pub title: String,
    pub color: Option<String>,
}

// A read-only status derived from the current durable recurrence rule, never
// from a task ID or renderer-side guess. Custom includes weekly/monthly/yearly
// patterns beyond the two source-observed named cadence presets.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum RecurrenceCadence {
    Daily,
    Weekdays,
    Custom,
}

fn recurrence_cadence(rule: &RecurrenceRuleRecord) -> RecurrenceCadence {
    if rule.interval_count == 1
        && rule.unit == RecurrenceUnit::Day
        && rule.weekday_mask == 0
        && rule.month_day.is_none()
        && rule.month_weekday_ordinal.is_none()
    {
        RecurrenceCadence::Daily
    } else if rule.interval_count == 1
        && rule.unit == RecurrenceUnit::Week
        && rule.weekday_mask == 0b0011111
        && rule.month_day.is_none()
        && rule.month_weekday_ordinal.is_none()
    {
        RecurrenceCadence::Weekdays
    } else {
        RecurrenceCadence::Custom
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ListBoardTask {
    pub habit_period: bool,
    pub tags: Vec<crate::tags::Tag>,
    pub id: TaskId,
    pub list_id: ListId,
    pub list_title: String,
    pub list_color: Option<String>,
    pub title: String,
    pub est_seconds: Option<u32>,
    pub time_taken_seconds: String,
    pub subtask_total_count: u64,
    pub subtask_completed_count: u64,
    pub auto_move_do_date: bool,
    pub do_display_date: Option<String>,
    pub scheduled_local_date: Option<String>,
    pub scheduled_local_time: Option<String>,
    pub recurrence_rule_id: Option<RecurrenceRuleId>,
    pub recurrence_cadence: Option<RecurrenceCadence>,
    pub recurrence_parent_task_id: Option<TaskId>,
    pub deadline: TaskSchedule,
    /// Date in the board's display zone for local-calendar age labels.
    pub deadline_display_date: Option<String>,
    pub is_overdue: bool,
    pub do_date_late: bool,
    pub focus_eligibility: FocusEligibility,
    pub completed_at: Option<String>,
    pub updated_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ListBoardLane {
    pub tasks: Vec<ListBoardTask>,
    pub count: u64,
    pub aggregate_est_seconds: u64,
    pub aggregate_remaining_est_seconds: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ListBoardSnapshot {
    pub week_starts_on: u8,
    pub display_today: String,
    pub order_version: crate::persistence::task_identity::OrderVersion,
    pub target: ListBoardTarget,
    pub display_timezone: String,
    pub next_planning_transition_ms: i64,
    pub backlog: ListBoardLane,
    pub this_week: ListBoardLane,
    pub today: ListBoardLane,
    pub done: ListBoardLane,
    pub today_completion_count: u64,
    pub this_week_completion_count: u64,
    pub done_month_completion_count: u64,
}

#[derive(Debug)]
pub enum ListBoardError {
    Lists(ListStoreError),
    Tasks(TaskStoreError),
    TaskMetadata(TaskMetadataError),
    Preferences(PreferenceStoreError),
    Recurrence(RecurrenceStoreError),
    Scheduling(SchedulingError),
    Sqlite(rusqlite::Error),
    InvalidStoredTaskId,
    InvalidLinkedRecurrenceParent(TaskId),
    InvalidStoredCompletedTimestamp(TaskId),
    InvalidDisplayLocalDate(String),
    TargetListNotFound(ListId),
    DuplicateTaskProjection(TaskId),
    CountOverflow,
    EstimateOverflow,
    SubtaskCountOverflow,
}

impl Display for ListBoardError {
    fn fmt(&self, formatter: &mut Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Lists(error) => Display::fmt(error, formatter),
            Self::Tasks(error) => Display::fmt(error, formatter),
            Self::TaskMetadata(error) => Display::fmt(error, formatter),
            Self::Preferences(error) => Display::fmt(error, formatter),
            Self::Recurrence(error) => Display::fmt(error, formatter),
            Self::Scheduling(error) => Display::fmt(error, formatter),
            Self::Sqlite(error) => write!(formatter, "list-board read failed: {error}"),
            Self::InvalidStoredTaskId => {
                formatter.write_str("stored completed task identity is invalid")
            }
            Self::InvalidLinkedRecurrenceParent(id) => {
                write!(
                    formatter,
                    "task has a recurrence rule linked to a different parent: {id}"
                )
            }
            Self::InvalidStoredCompletedTimestamp(id) => {
                write!(
                    formatter,
                    "completed task has an invalid RFC 3339 timestamp: {id}"
                )
            }
            Self::InvalidDisplayLocalDate(date) => {
                write!(
                    formatter,
                    "list-board timezone produced an invalid local date: {date}"
                )
            }
            Self::TargetListNotFound(id) => {
                write!(formatter, "active list-board target not found: {id}")
            }
            Self::DuplicateTaskProjection(id) => {
                write!(
                    formatter,
                    "list-board projection contained duplicate task identity: {id}"
                )
            }
            Self::CountOverflow => {
                formatter.write_str("list-board task count exceeded the supported range")
            }
            Self::EstimateOverflow => {
                formatter.write_str("list-board aggregate estimate exceeded the supported range")
            }
            Self::SubtaskCountOverflow => {
                formatter.write_str("list-board subtask count exceeded the supported range")
            }
        }
    }
}

impl std::error::Error for ListBoardError {}

impl From<ListStoreError> for ListBoardError {
    fn from(value: ListStoreError) -> Self {
        Self::Lists(value)
    }
}

impl From<TaskStoreError> for ListBoardError {
    fn from(value: TaskStoreError) -> Self {
        Self::Tasks(value)
    }
}

impl From<TaskMetadataError> for ListBoardError {
    fn from(value: TaskMetadataError) -> Self {
        Self::TaskMetadata(value)
    }
}

impl From<PreferenceStoreError> for ListBoardError {
    fn from(value: PreferenceStoreError) -> Self {
        Self::Preferences(value)
    }
}

impl From<RecurrenceStoreError> for ListBoardError {
    fn from(value: RecurrenceStoreError) -> Self {
        Self::Recurrence(value)
    }
}

impl From<SchedulingError> for ListBoardError {
    fn from(value: SchedulingError) -> Self {
        Self::Scheduling(value)
    }
}

impl From<rusqlite::Error> for ListBoardError {
    fn from(value: rusqlite::Error) -> Self {
        Self::Sqlite(value)
    }
}

#[derive(Debug)]
struct ProjectedTask {
    habit_period: bool,
    tags: Vec<crate::tags::Tag>,
    list_rank: u32,
    task: TaskRecord,
    list_title: String,
    list_color: Option<String>,
    time_taken_seconds: u64,
    subtask_total_count: u64,
    subtask_completed_count: u64,
    recurrence_cadence: Option<RecurrenceCadence>,
    planning: scheduling::TaskPlanningProjection,
    deadline_display_date: Option<String>,
    deadline_overdue: bool,
    next_deadline_ms: Option<i64>,
}

#[derive(Default)]
struct LaneAccumulator {
    tasks: Vec<ProjectedTask>,
}

impl LaneAccumulator {
    fn push(&mut self, task: ProjectedTask) {
        self.tasks.push(task);
    }

    fn finish(self) -> Result<ListBoardLane, ListBoardError> {
        self.finish_ordered(&HashSet::new())
    }

    fn finish_ordered(mut self, prefix: &HashSet<TaskId>) -> Result<ListBoardLane, ListBoardError> {
        self.tasks.sort_by(|left, right| {
            left.list_rank
                .cmp(&right.list_rank)
                .then_with(|| {
                    prefix
                        .contains(&right.task.id)
                        .cmp(&prefix.contains(&left.task.id))
                })
                .then_with(|| left.task.sort_rank.cmp(&right.task.sort_rank))
                .then_with(|| left.task.id.to_string().cmp(&right.task.id.to_string()))
        });

        // Linked recurrence parents remain visible/manageable in Backlog, but they are
        // rule templates rather than actionable pending tasks (B71).
        let inventory_count =
            u64::try_from(self.tasks.len()).map_err(|_| ListBoardError::CountOverflow)?;
        let mut excluded_parent_count = 0_u64;
        let mut aggregate_est_seconds = 0_u64;
        let mut aggregate_remaining_est_seconds = 0_u64;
        let mut tasks = Vec::with_capacity(self.tasks.len());
        for projected in self.tasks {
            let linked_parent = projected.task.recurrence_rule_id.is_some()
                && projected.task.completed_at.is_none();
            if linked_parent {
                excluded_parent_count = excluded_parent_count
                    .checked_add(1)
                    .ok_or(ListBoardError::CountOverflow)?;
            } else if let Some(seconds) = projected.task.est_seconds {
                aggregate_est_seconds = aggregate_est_seconds
                    .checked_add(u64::from(seconds))
                    .ok_or(ListBoardError::EstimateOverflow)?;
                let remaining_seconds =
                    u64::from(seconds).saturating_sub(projected.time_taken_seconds);
                aggregate_remaining_est_seconds = aggregate_remaining_est_seconds
                    .checked_add(remaining_seconds)
                    .ok_or(ListBoardError::EstimateOverflow)?;
            }
            tasks.push(ListBoardTask {
                habit_period: projected.habit_period,
                tags: projected.tags,
                id: projected.task.id,
                list_id: projected.task.list_id,
                list_title: projected.list_title,
                list_color: projected.list_color,
                title: projected.task.title,
                est_seconds: projected.task.est_seconds,
                time_taken_seconds: projected.time_taken_seconds.to_string(),
                subtask_total_count: projected.subtask_total_count,
                subtask_completed_count: projected.subtask_completed_count,
                auto_move_do_date: projected.task.auto_move_do_date,
                do_display_date: projected
                    .planning
                    .do_display_date
                    .map(|date| date.to_string()),
                scheduled_local_date: projected.task.scheduled_local_date,
                scheduled_local_time: projected.task.scheduled_local_time,
                recurrence_rule_id: projected.task.recurrence_rule_id,
                recurrence_cadence: projected.recurrence_cadence,
                recurrence_parent_task_id: projected.task.recurrence_parent_task_id,
                deadline: projected.task.deadline,
                deadline_display_date: projected.deadline_display_date,
                is_overdue: projected.deadline_overdue,
                do_date_late: projected.planning.do_date_late,
                focus_eligibility: projected.planning.focus_eligibility,
                completed_at: projected.task.completed_at,
                updated_at: projected.task.updated_at,
            });
        }

        let count = inventory_count
            .checked_sub(excluded_parent_count)
            .ok_or(ListBoardError::CountOverflow)?;
        Ok(ListBoardLane {
            tasks,
            count,
            aggregate_est_seconds,
            aggregate_remaining_est_seconds,
        })
    }
}

fn completed_tasks_for_list(
    conn: &Connection,
    list_id: ListId,
) -> Result<Vec<TaskRecord>, ListBoardError> {
    let mut statement = conn.prepare(
        "SELECT id
         FROM tasks
         WHERE list_id = ?1 AND NOT EXISTS (SELECT 1 FROM habit_periods hp WHERE hp.task_id = tasks.id)
           AND completed_at IS NOT NULL
           AND archived_at IS NULL
         ORDER BY completed_at DESC, id",
    )?;
    let rows = statement.query_map(params![list_id.to_string()], |row| row.get::<_, String>(0))?;
    let mut tasks = Vec::new();
    for row in rows {
        let raw_id = row?;
        let id = TaskId::parse_str(&raw_id).map_err(|_| ListBoardError::InvalidStoredTaskId)?;
        tasks.push(get_task(conn, id)?);
    }
    Ok(tasks)
}

fn selected_timezone(conn: &Connection, fallback: &str) -> Result<String, ListBoardError> {
    let persisted = get_preferences(conn)?
        .and_then(|record| record.payload.general.timezone)
        .filter(|value| !value.trim().is_empty());
    let candidate = persisted.as_deref().unwrap_or(fallback);
    Ok(scheduling::validate_timezone_identifier(candidate)?)
}

fn display_local_date(now: Timestamp, display_timezone: &str) -> Result<String, ListBoardError> {
    Ok(scheduling::local_date_at(now, display_timezone)?
        .format("%Y-%m-%d")
        .to_string())
}

fn display_local_month_key(
    timestamp: Timestamp,
    display_timezone: &str,
) -> Result<String, ListBoardError> {
    Ok(display_local_date(timestamp, display_timezone)?
        .chars()
        .take(7)
        .collect())
}

fn task_completed_in_display_month(
    task: &TaskRecord,
    current_month: &str,
    display_timezone: &str,
) -> Result<bool, ListBoardError> {
    let Some(completed_at) = task.completed_at.as_deref() else {
        return Ok(false);
    };
    let completed_timestamp = completed_at
        .parse::<Timestamp>()
        .map_err(|_| ListBoardError::InvalidStoredCompletedTimestamp(task.id))?;
    Ok(display_local_month_key(completed_timestamp, display_timezone)? == current_month)
}

fn task_completed_in_display_today(
    task: &TaskRecord,
    current_date: &str,
    display_timezone: &str,
) -> Result<bool, ListBoardError> {
    let Some(completed_at) = task.completed_at.as_deref() else {
        return Ok(false);
    };
    let completed_timestamp = completed_at
        .parse::<Timestamp>()
        .map_err(|_| ListBoardError::InvalidStoredCompletedTimestamp(task.id))?;
    if display_local_date(completed_timestamp, display_timezone)? != current_date {
        return Ok(false);
    }
    Ok(
        scheduling::effective_planning_lane_at(task, completed_timestamp, display_timezone)?
            == PlanningLane::Today,
    )
}

// This Week is an independent planning lane, not an implicit superset of Today.
// Count only tasks completed in the current display-local ISO (Monday-start)
// week whose effective lane *at completion* was This Week. The underlying
// task identity, completion timestamp, and manual lane are never changed.
fn task_completed_in_display_week(
    starts_on: u8,
    task: &TaskRecord,
    current_date: &str,
    display_timezone: &str,
) -> Result<bool, ListBoardError> {
    let Some(completed_at) = task.completed_at.as_deref() else {
        return Ok(false);
    };
    let completed_timestamp = completed_at
        .parse::<Timestamp>()
        .map_err(|_| ListBoardError::InvalidStoredCompletedTimestamp(task.id))?;
    let completed_local_date = display_local_date(completed_timestamp, display_timezone)?;
    let completed_date = NaiveDate::parse_from_str(&completed_local_date, "%Y-%m-%d")
        .map_err(|_| ListBoardError::InvalidDisplayLocalDate(completed_local_date))?;
    let today = NaiveDate::parse_from_str(current_date, "%Y-%m-%d")
        .map_err(|_| ListBoardError::InvalidDisplayLocalDate(current_date.to_owned()))?;
    if scheduling::week_start(completed_date, starts_on)?
        != scheduling::week_start(today, starts_on)?
    {
        return Ok(false);
    }
    Ok(
        scheduling::task_planning_in_week(task, completed_timestamp, display_timezone, starts_on)?
            .lane
            == PlanningLane::ThisWeek,
    )
}

fn subtask_counts(conn: &Connection, task_id: TaskId) -> Result<(u64, u64), ListBoardError> {
    let (total, completed): (i64, i64) = conn.query_row(
        "SELECT COUNT(*),
                COALESCE(SUM(CASE WHEN completed_at IS NOT NULL THEN 1 ELSE 0 END), 0)
         FROM subtasks
         WHERE task_id = ?1",
        [task_id.to_string()],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )?;
    let total = u64::try_from(total).map_err(|_| ListBoardError::SubtaskCountOverflow)?;
    let completed = u64::try_from(completed).map_err(|_| ListBoardError::SubtaskCountOverflow)?;
    if completed > total {
        return Err(ListBoardError::SubtaskCountOverflow);
    }
    Ok((total, completed))
}

// Keep the projection inputs explicit, including local week and timezone context.
#[allow(clippy::too_many_arguments)]
fn project_task(
    starts_on: u8,
    conn: &Connection,
    list_rank: u32,
    task: TaskRecord,
    list_title: String,
    list_color: Option<String>,
    now: Timestamp,
    display_timezone: &str,
) -> Result<ProjectedTask, ListBoardError> {
    let time_taken_seconds = task_time_taken_seconds(conn, task.id)?;
    let (subtask_total_count, subtask_completed_count) = subtask_counts(conn, task.id)?;
    let planning = scheduling::task_planning_in_week(&task, now, display_timezone, starts_on)?;
    let recurrence_cadence = if let Some(rule_id) = task.recurrence_rule_id {
        let rule = read_recurrence_rule(conn, rule_id)?;
        if rule.parent_task_id != task.id {
            return Err(ListBoardError::InvalidLinkedRecurrenceParent(task.id));
        }
        Some(recurrence_cadence(&rule))
    } else {
        None
    };
    let due = scheduling::deadline_instant(&task.deadline, display_timezone)?;
    let deadline_display_date = match (&task.deadline, due) {
        (TaskSchedule::DateOnly { local_date }, _) => Some(local_date.clone()),
        (_, Some(at)) => Some(display_local_date(at, display_timezone)?),
        _ => None,
    };
    let active = task.completed_at.is_none()
        && task.archived_at.is_none()
        && task.recurrence_rule_id.is_none();
    let deadline_overdue = active && due.is_some_and(|at| now >= at);
    let next_deadline_ms = due
        .filter(|at| active && *at > now)
        .map(|at| at.as_millisecond());
    Ok(ProjectedTask {
        habit_period: false,
        tags: crate::tags::for_task(conn, &task.id.to_string())?,
        deadline_display_date,
        deadline_overdue,
        next_deadline_ms,
        list_rank,
        task,
        list_title,
        list_color,
        time_taken_seconds,
        subtask_total_count,
        subtask_completed_count,
        recurrence_cadence,
        planning,
    })
}

pub fn load_at(
    conn: &Connection,
    list_id: Option<ListId>,
    now: Timestamp,
    fallback_display_timezone: &str,
) -> Result<ListBoardSnapshot, ListBoardError> {
    load_projection(conn, list_id, now, fallback_display_timezone, false)
}

fn load_projection(
    conn: &Connection,
    list_id: Option<ListId>,
    now: Timestamp,
    fallback_display_timezone: &str,
    focus: bool,
) -> Result<ListBoardSnapshot, ListBoardError> {
    let lists = active_lists(conn)?;
    let selected_lists = match list_id {
        Some(id) => vec![lists
            .iter()
            .find(|list| list.id == id)
            .cloned()
            .ok_or(ListBoardError::TargetListNotFound(id))?],
        None => lists,
    };

    let target = match list_id {
        Some(id) => {
            let list = selected_lists
                .first()
                .ok_or(ListBoardError::TargetListNotFound(id))?;
            ListBoardTarget {
                kind: ListBoardTargetKind::List,
                id: Some(list.id),
                title: list.title.clone(),
                color: list.color.clone(),
            }
        }
        None => ListBoardTarget {
            kind: ListBoardTargetKind::AllLists,
            id: None,
            title: "All Lists".to_owned(),
            color: None,
        },
    };

    let week_starts_on: u8 =
        conn.query_row("SELECT starts_on FROM calendar_week WHERE id=1", [], |r| {
            r.get(0)
        })?;
    let display_timezone = selected_timezone(conn, fallback_display_timezone)?;
    let current_display_date = display_local_date(now, &display_timezone)?;
    let current_display_month = display_local_month_key(now, &display_timezone)?;
    let mut order_version = Vec::new();
    let mut seen = HashSet::new();
    let mut backlog = LaneAccumulator::default();
    let mut this_week = LaneAccumulator::default();
    let mut today = LaneAccumulator::default();
    let mut done = LaneAccumulator::default();
    let mut today_completion_count = 0_u64;
    let mut this_week_completion_count = 0_u64;
    let mut done_month_completion_count = 0_u64;
    let mut next_planning_transition_ms =
        scheduling::next_day_boundary(now, &display_timezone)?.as_millisecond();

    // Keep an explicitly started task addressable by both Focus surfaces,
    // without reclassifying the task on the planning Board.
    let live: Option<String> = if focus {
        conn.query_row(
            "SELECT (SELECT task_id FROM sessions WHERE ended_at IS NULL LIMIT 1)",
            [],
            |r| r.get(0),
        )?
    } else {
        None
    };
    for list in selected_lists {
        if focus {
            for id in crate::habit_focus::queue(conn, list.id, &current_display_date, true)? {
                let mut projected = project_task(
                    week_starts_on,
                    conn,
                    list.sort_rank,
                    get_task(conn, id)?,
                    list.title.clone(),
                    list.color.clone(),
                    now,
                    &display_timezone,
                )?;
                projected.habit_period = true;
                if let Some(at) = projected.planning.next_do_transition_ms {
                    next_planning_transition_ms = next_planning_transition_ms.min(at);
                }
                today.push(projected);
            }
        }
        for manual_lane in ACTIVE_MANUAL_LANES {
            for task in active_tasks_in_bucket(conn, list.id, manual_lane)? {
                if list_id.is_some() {
                    order_version.push((
                        task.id,
                        manual_lane.as_str().to_string(),
                        task.sort_rank,
                        task.updated_at.clone(),
                    ));
                }
                if !seen.insert(task.id) {
                    return Err(ListBoardError::DuplicateTaskProjection(task.id));
                }
                let projected = project_task(
                    week_starts_on,
                    conn,
                    list.sort_rank,
                    task,
                    list.title.clone(),
                    list.color.clone(),
                    now,
                    &display_timezone,
                )?;
                if let Some(at) = projected.next_deadline_ms {
                    next_planning_transition_ms = next_planning_transition_ms.min(at);
                }
                if let Some(at) = projected.planning.next_do_transition_ms {
                    next_planning_transition_ms = next_planning_transition_ms.min(at);
                }
                if live
                    .as_ref()
                    .is_some_and(|id| *id == projected.task.id.to_string())
                {
                    today.push(projected);
                    continue;
                }
                match projected.planning.lane {
                    PlanningLane::Backlog => backlog.push(projected),
                    PlanningLane::ThisWeek => this_week.push(projected),
                    PlanningLane::Today => today.push(projected),
                }
            }
        }

        for task in completed_tasks_for_list(conn, list.id)? {
            if task_completed_in_display_today(&task, &current_display_date, &display_timezone)? {
                today_completion_count = today_completion_count
                    .checked_add(1)
                    .ok_or(ListBoardError::CountOverflow)?;
            }
            if task_completed_in_display_week(
                week_starts_on,
                &task,
                &current_display_date,
                &display_timezone,
            )? {
                this_week_completion_count = this_week_completion_count
                    .checked_add(1)
                    .ok_or(ListBoardError::CountOverflow)?;
            }
            if task_completed_in_display_month(&task, &current_display_month, &display_timezone)? {
                done_month_completion_count = done_month_completion_count
                    .checked_add(1)
                    .ok_or(ListBoardError::CountOverflow)?;
            }
            if !seen.insert(task.id) {
                return Err(ListBoardError::DuplicateTaskProjection(task.id));
            }
            done.push(project_task(
                week_starts_on,
                conn,
                list.sort_rank,
                task,
                list.title.clone(),
                list.color.clone(),
                now,
                &display_timezone,
            )?);
        }
    }

    Ok(ListBoardSnapshot {
        week_starts_on,
        display_today: current_display_date,
        order_version,
        target,
        display_timezone,
        next_planning_transition_ms,
        backlog: backlog.finish()?,
        this_week: this_week.finish()?,
        today: today.finish_ordered(&crate::matrix::today_prefix(conn)?)?,
        done: done.finish()?,
        today_completion_count,
        this_week_completion_count,
        done_month_completion_count,
    })
}

fn change_week(conn: &Connection, expected: u8, starts_on: u8) -> CommandResult<()> {
    if starts_on > 6 {
        return Err(CommandError::invalid_argument(
            "startsOn",
            "choose a weekday",
        ));
    }
    let changed = conn
        .execute(
            "UPDATE calendar_week SET starts_on=?1 WHERE id=1 AND starts_on=?2",
            params![starts_on, expected],
        )
        .map_err(|e| CommandError::new("CALENDAR_WEEK", e.to_string()))?;
    if changed != 1 {
        return Err(CommandError::new(
            "CALENDAR_WEEK",
            "Week start changed. Refresh Calendar.",
        ));
    }
    Ok(())
}

#[tauri::command]
pub fn set_calendar_week(
    app_handle: tauri::AppHandle,
    expected: u8,
    starts_on: u8,
) -> CommandResult<()> {
    change_week(&app_database(&app_handle)?, expected, starts_on)
}

fn app_database(app_handle: &tauri::AppHandle) -> CommandResult<Connection> {
    let app_dir: PathBuf = app_handle.path().app_data_dir().map_err(|error| {
        CommandError::new(
            "LIST_BOARD_FAILED",
            format!("failed to resolve Narro app-data directory for list board: {error}"),
        )
    })?;
    let connection = Connection::open(app_dir.join("narro.db")).map_err(|error| {
        CommandError::new(
            "LIST_BOARD_FAILED",
            format!("failed to open the Narro database for list board: {error}"),
        )
    })?;
    persistence::configure_connection(&connection).map_err(|error| {
        CommandError::new(
            "LIST_BOARD_FAILED",
            format!("failed to configure the Narro database for list board: {error}"),
        )
    })?;
    Ok(connection)
}

#[tauri::command(rename_all = "camelCase")]
pub async fn get_list_board_snapshot(
    app_handle: tauri::AppHandle,
    list_id: Option<String>,
    display_timezone: String,
    focus: Option<bool>,
) -> CommandResult<ListBoardSnapshot> {
    crate::blocking_read::read("LIST_BOARD_FAILED", move || {
        let parsed_list_id = list_id
            .as_deref()
            .map(ListId::parse_str)
            .transpose()
            .map_err(|_| CommandError::invalid_argument("listId", "must be a valid UUID"))?;
        let mut connection = app_database(&app_handle)?;
        let now = Timestamp::now();
        if focus.unwrap_or(false) {
            crate::habit_focus::rollover(&mut connection, now)?;
        }
        load_projection(
            &connection,
            parsed_list_id,
            now,
            &display_timezone,
            focus.unwrap_or(false),
        )
        .map_err(|error| CommandError::new("LIST_BOARD_FAILED", error.to_string()))
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::lists::NewListInput;
    use crate::domain::model::RecurrenceUnit;
    use crate::domain::recurrence::NewRecurrenceRuleInput;
    use crate::domain::subtasks::NewSubtaskInput;
    use crate::domain::tasks::{NewTaskInput, SetTaskTimeTakenInput};
    use crate::persistence::lists::{archive_list, create_list};
    use crate::persistence::recurrence::{create_recurrence_rule, get_recurrence_rule};
    use crate::persistence::recurrence_replace::remove_recurrence_if_expected;
    use crate::persistence::run_migrations;
    use crate::persistence::subtasks::{complete_subtask, create_subtask};
    use crate::persistence::task_metadata::set_task_time_taken;
    use crate::persistence::tasks::{complete_task, create_task};
    use crate::recurrence::materialize_recurrence_week;

    const T0: &str = "2026-09-08T08:00:00Z";
    const T1: &str = "2026-09-08T09:00:00Z";

    fn setup() -> Connection {
        let mut conn = Connection::open_in_memory().expect("open in-memory database");
        run_migrations(&mut conn).expect("run migrations");
        conn
    }

    fn create_named_list(conn: &mut Connection, title: &str, color: Option<&str>) -> ListId {
        create_list(
            conn,
            NewListInput {
                title: title.to_owned(),
                color: color.map(str::to_owned),
                icon_asset: None,
            },
            T0,
        )
        .expect("create list")
        .id
    }

    fn add_task(
        conn: &mut Connection,
        list_id: ListId,
        title: &str,
        lane: PlanningLane,
        est_seconds: Option<u32>,
    ) -> TaskId {
        create_task(
            conn,
            NewTaskInput {
                list_id,
                title: title.to_owned(),
                manual_lane: lane,
                est_seconds,
            },
            T0,
        )
        .expect("create task")
        .id
    }

    fn now() -> Timestamp {
        "2026-09-08T10:00:00Z"
            .parse()
            .expect("parse deterministic timestamp")
    }

    #[test]
    fn recurring_parent_is_visible_but_excluded_from_pending_and_rejoins_after_detach() {
        let mut conn = setup();
        let list_id = create_named_list(&mut conn, "Recurring counts", None);
        let parent = add_task(
            &mut conn,
            list_id,
            "Check email",
            PlanningLane::ThisWeek,
            Some(600),
        );
        for index in 0..8 {
            add_task(
                &mut conn,
                list_id,
                &format!("Other task {index}"),
                PlanningLane::ThisWeek,
                Some(120),
            );
        }
        let before = load_at(&conn, Some(list_id), now(), "Europe/Athens")
            .expect("load pre-recurrence board");
        assert_eq!(
            before.backlog.count + before.this_week.count + before.today.count,
            9
        );

        let rule = create_recurrence_rule(
            &mut conn,
            NewRecurrenceRuleInput {
                parent_task_id: parent,
                interval_count: 1,
                unit: RecurrenceUnit::Week,
                weekday_mask: 0b0011111,
                month_day: None,
                month_weekday_ordinal: None,
                starts_local_date: "2026-09-07".into(),
                local_time: None,
                timezone: None,
                limits: Default::default(),
                replace_existing: false,
            },
            T0,
        )
        .expect("create weekday recurring rule");
        let materialized = materialize_recurrence_week(&mut conn, rule.id, "2026-09-08", T0)
            .expect("materialize five weekday occurrences");
        assert_eq!(materialized.created_child_ids.len(), 5);

        let active = load_at(&conn, Some(list_id), now(), "Europe/Athens")
            .expect("load active recurring board");
        assert_eq!(
            active
                .backlog
                .tasks
                .iter()
                .filter(|task| task.id == parent)
                .count(),
            1
        );
        assert_eq!(
            active.backlog.count + active.this_week.count + active.today.count,
            13,
            "nine original tasks - one linked parent + five occurrence children"
        );
        assert_eq!(
            active.backlog.tasks.len() as u64,
            active.backlog.count + 1,
            "linked parent stays visible without entering actionable count"
        );
        assert_eq!(
            active
                .backlog
                .tasks
                .iter()
                .find(|task| task.id == parent)
                .and_then(|task| task.recurrence_cadence),
            Some(RecurrenceCadence::Weekdays)
        );
        assert!(active
            .backlog
            .tasks
            .iter()
            .filter(|task| task.recurrence_parent_task_id == Some(parent))
            .all(|task| task.recurrence_cadence.is_none()));
        let home = crate::home_snapshot::load(&conn).expect("load home with recurring parent");
        assert_eq!(home.pending_count, 13);
        assert!(!home.lists[0]
            .preview_tasks
            .iter()
            .any(|preview| preview.id == parent));

        let latest_rule = get_recurrence_rule(&conn, rule.id).expect("read rule version");
        let daily = RecurrenceRuleRecord {
            unit: RecurrenceUnit::Day,
            weekday_mask: 0,
            ..latest_rule.clone()
        };
        assert_eq!(recurrence_cadence(&daily), RecurrenceCadence::Daily);
        let custom_interval = RecurrenceRuleRecord {
            interval_count: 3,
            ..daily.clone()
        };
        assert_eq!(
            recurrence_cadence(&custom_interval),
            RecurrenceCadence::Custom
        );
        let custom_ordinal = RecurrenceRuleRecord {
            unit: RecurrenceUnit::Month,
            weekday_mask: 0b1000000,
            month_weekday_ordinal: Some(2),
            ..daily
        };
        assert_eq!(
            recurrence_cadence(&custom_ordinal),
            RecurrenceCadence::Custom
        );
        assert_eq!(
            serde_json::to_value(RecurrenceCadence::Weekdays).unwrap(),
            "weekdays"
        );
        let detached =
            remove_recurrence_if_expected(&mut conn, rule.id, &latest_rule.updated_at, false, T1)
                .expect("detach recurrence without deleting child tasks");
        assert_eq!(detached.detached_child_ids.len(), 5);
        let after =
            load_at(&conn, Some(list_id), now(), "Europe/Athens").expect("load detached board");
        assert_eq!(
            after.backlog.count + after.this_week.count + after.today.count,
            14
        );
        assert!(after
            .backlog
            .tasks
            .iter()
            .any(|task| { task.id == parent && task.recurrence_cadence.is_none() }));
        let final_home = crate::home_snapshot::load(&conn).expect("load home after detachment");
        assert_eq!(final_home.pending_count, 14);
        let all_ids: HashSet<TaskId> = after
            .backlog
            .tasks
            .iter()
            .chain(after.this_week.tasks.iter())
            .chain(after.today.tasks.iter())
            .map(|task| task.id)
            .collect();
        for child_id in materialized.created_child_ids {
            assert!(
                all_ids.contains(&child_id),
                "detached child identity must survive"
            );
        }
    }

    #[test]
    fn sunday_start_changes_this_week_without_changing_the_task() {
        let mut conn = setup();
        let list = create_named_list(&mut conn, "Calendar", None);
        let id = add_task(&mut conn, list, "Sunday", PlanningLane::Today, None);
        conn.execute(
            "UPDATE tasks SET schedule_kind='date_only',scheduled_local_date='2026-09-13'
            WHERE id=?1",
            [id.to_string()],
        )
        .unwrap();
        let day = "2026-09-12T12:00:00Z".parse::<Timestamp>().unwrap();
        let before = load_at(&conn, Some(list), day, "UTC").unwrap();
        assert_eq!(before.this_week.tasks[0].id, id);
        change_week(&conn, 1, 0).unwrap();
        assert!(change_week(&conn, 1, 2).is_err());
        assert!(change_week(&conn, 0, 7).is_err());
        let after = load_at(&conn, Some(list), day, "UTC").unwrap();
        assert_eq!(after.week_starts_on, 0);
        assert_eq!(after.backlog.tasks[0].id, id);
        assert_eq!(after.order_version, before.order_version);
    }

    #[test]
    fn empty_all_lists_board_has_four_empty_lanes() {
        let conn = setup();
        let board = load_at(&conn, None, now(), "Europe/Athens").expect("load board");
        assert_eq!(board.target.kind, ListBoardTargetKind::AllLists);
        assert_eq!(board.target.title, "All Lists");
        assert_eq!(board.backlog.count, 0);
        assert_eq!(board.this_week.count, 0);
        assert_eq!(board.today.count, 0);
        assert_eq!(board.done.count, 0);
    }

    #[test]
    fn individual_board_projects_active_and_completed_tasks_without_identity_duplication() {
        let mut conn = setup();
        let list_id = create_named_list(&mut conn, "Work", Some("#48d6c5"));
        let backlog = add_task(
            &mut conn,
            list_id,
            "Backlog",
            PlanningLane::Backlog,
            Some(600),
        );
        let week = add_task(
            &mut conn,
            list_id,
            "Week",
            PlanningLane::ThisWeek,
            Some(1200),
        );
        let today = add_task(&mut conn, list_id, "Today", PlanningLane::Today, Some(1800));
        let done = add_task(&mut conn, list_id, "Done", PlanningLane::Today, Some(2400));
        let first_subtask = create_subtask(
            &mut conn,
            NewSubtaskInput {
                task_id: today,
                title: "First".into(),
            },
            T0,
        )
        .expect("create first subtask");
        create_subtask(
            &mut conn,
            NewSubtaskInput {
                task_id: today,
                title: "Second".into(),
            },
            T0,
        )
        .expect("create second subtask");
        complete_subtask(&mut conn, first_subtask.id, T1).expect("complete first subtask");
        complete_task(&mut conn, done, T1).expect("complete task");

        let board = load_at(&conn, Some(list_id), now(), "Europe/Athens").expect("load board");
        assert_eq!(board.target.id, Some(list_id));
        assert_eq!(board.backlog.tasks[0].id, backlog);
        assert_eq!(board.this_week.tasks[0].id, week);
        assert_eq!(board.today.tasks[0].id, today);
        assert_eq!(board.done.tasks[0].id, done);
        assert_eq!(board.today_completion_count, 1);
        assert_eq!(board.today.aggregate_est_seconds, 1800);
        assert_eq!(board.today.aggregate_remaining_est_seconds, 1800);
        assert_eq!(board.done.aggregate_est_seconds, 2400);
        assert_eq!(board.done.aggregate_remaining_est_seconds, 2400);
        assert_eq!(board.today.tasks[0].time_taken_seconds, "0");
        assert_eq!(board.today.tasks[0].subtask_total_count, 2);
        assert_eq!(board.today.tasks[0].subtask_completed_count, 1);
        assert_eq!(board.done.tasks[0].subtask_total_count, 0);
        assert_eq!(board.done.tasks[0].subtask_completed_count, 0);
        assert!(board.today.tasks[0].recurrence_rule_id.is_none());
        assert!(board.today.tasks[0].recurrence_parent_task_id.is_none());
        assert!(!board.today.tasks[0].is_overdue);
        assert!(!board.done.tasks[0].is_overdue);

        let projected: HashSet<TaskId> = board
            .backlog
            .tasks
            .iter()
            .chain(board.this_week.tasks.iter())
            .chain(board.today.tasks.iter())
            .chain(board.done.tasks.iter())
            .map(|task| task.id)
            .collect();
        assert_eq!(projected.len(), 4);
    }

    #[test]
    fn today_completion_count_uses_completion_day_and_effective_lane_at_completion() {
        let mut conn = setup();
        let list_id = create_named_list(&mut conn, "Today progress", None);
        let manual_today = add_task(
            &mut conn,
            list_id,
            "Manual today",
            PlanningLane::Today,
            None,
        );
        let manual_week = add_task(
            &mut conn,
            list_id,
            "Manual week",
            PlanningLane::ThisWeek,
            None,
        );
        let scheduled_today = add_task(
            &mut conn,
            list_id,
            "Scheduled today",
            PlanningLane::Backlog,
            None,
        );
        conn.execute(
            "UPDATE tasks
             SET schedule_kind = 'date_only', scheduled_local_date = '2026-09-08'
             WHERE id = ?1",
            [scheduled_today.to_string()],
        )
        .expect("schedule task for today");

        complete_task(&mut conn, manual_today, T1).expect("complete manual Today task");
        complete_task(&mut conn, manual_week, T1).expect("complete This Week task");
        complete_task(&mut conn, scheduled_today, T1).expect("complete scheduled Today task");

        let board = load_at(&conn, Some(list_id), now(), "Europe/Athens")
            .expect("load Today progress board");
        assert_eq!(board.today.count, 0);
        assert_eq!(board.done.count, 3);
        assert_eq!(board.today_completion_count, 2);
    }

    #[test]
    fn this_week_completion_uses_local_iso_week_and_week_lane_at_completion() {
        let mut conn = setup();
        let list_id = create_named_list(&mut conn, "Week progress", None);
        let monday_local = add_task(
            &mut conn,
            list_id,
            "Monday local",
            PlanningLane::ThisWeek,
            None,
        );
        let previous_week = add_task(
            &mut conn,
            list_id,
            "Previous week",
            PlanningLane::ThisWeek,
            None,
        );
        let today_done = add_task(&mut conn, list_id, "Today lane", PlanningLane::Today, None);
        let backlog_done = add_task(
            &mut conn,
            list_id,
            "Backlog lane",
            PlanningLane::Backlog,
            None,
        );
        add_task(
            &mut conn,
            list_id,
            "Pending week",
            PlanningLane::ThisWeek,
            None,
        );

        // UTC Sunday is Monday in Athens: must count in the current ISO week.
        complete_task(&mut conn, monday_local, "2026-09-13T21:30:00Z")
            .expect("complete local Monday");
        complete_task(&mut conn, previous_week, "2026-09-11T09:00:00Z")
            .expect("complete previous-week task");
        complete_task(&mut conn, today_done, "2026-09-14T09:00:00Z").expect("complete Today lane");
        complete_task(&mut conn, backlog_done, "2026-09-14T09:00:00Z")
            .expect("complete Backlog lane");
        let current: Timestamp = "2026-09-15T10:00:00Z".parse().expect("parse Tuesday");
        let athens =
            load_at(&conn, Some(list_id), current, "Europe/Athens").expect("load Athens week");
        assert_eq!(athens.this_week_completion_count, 1);
        assert_eq!(athens.this_week.count, 1);
        assert_eq!(athens.today_completion_count, 0);
        assert_eq!(athens.done.count, 4);

        let utc = load_at(&conn, Some(list_id), current, "UTC").expect("load UTC week");
        assert_eq!(utc.this_week_completion_count, 0);
        assert_eq!(utc.this_week.count, 1);
    }

    #[test]
    fn this_week_completion_handles_iso_year_rollover_and_target_list_scope() {
        let mut conn = setup();
        let work = create_named_list(&mut conn, "Work", None);
        let personal = create_named_list(&mut conn, "Personal", None);
        let work_done = add_task(
            &mut conn,
            work,
            "December work",
            PlanningLane::ThisWeek,
            None,
        );
        let personal_done = add_task(
            &mut conn,
            personal,
            "January personal",
            PlanningLane::ThisWeek,
            None,
        );
        let old_done = add_task(
            &mut conn,
            work,
            "Prior ISO week",
            PlanningLane::ThisWeek,
            None,
        );
        complete_task(&mut conn, work_done, "2026-12-31T12:00:00Z")
            .expect("complete December work");
        complete_task(&mut conn, personal_done, "2027-01-01T12:00:00Z")
            .expect("complete January personal");
        complete_task(&mut conn, old_done, "2026-12-25T12:00:00Z")
            .expect("complete prior ISO week");
        let current = "2027-01-02T12:00:00Z"
            .parse()
            .expect("parse January Saturday");
        let work_view = load_at(&conn, Some(work), current, "UTC").expect("work board");
        let personal_view = load_at(&conn, Some(personal), current, "UTC").expect("personal board");
        let all_view = load_at(&conn, None, current, "UTC").expect("all lists board");
        assert_eq!(work_view.this_week_completion_count, 1);
        assert_eq!(personal_view.this_week_completion_count, 1);
        assert_eq!(all_view.this_week_completion_count, 2);
        assert_eq!(work_view.done.count, 2);
        assert_eq!(all_view.done.count, 3);
    }

    #[test]
    fn done_month_count_uses_display_timezone_local_month() {
        let mut conn = setup();
        let list_id = create_named_list(&mut conn, "Work", None);
        let local_september = add_task(
            &mut conn,
            list_id,
            "Local September",
            PlanningLane::Today,
            None,
        );
        let local_august = add_task(
            &mut conn,
            list_id,
            "Local August",
            PlanningLane::Today,
            None,
        );
        complete_task(&mut conn, local_september, "2026-08-31T21:30:00Z")
            .expect("complete local September task");
        complete_task(&mut conn, local_august, "2026-08-31T20:30:00Z")
            .expect("complete local August task");

        let board = load_at(&conn, Some(list_id), now(), "Europe/Athens")
            .expect("load board with local month");
        assert_eq!(board.done.count, 2);
        assert_eq!(board.done_month_completion_count, 1);
    }

    #[test]
    fn scheduled_task_uses_m4_effective_lane_without_mutating_manual_lane() {
        let mut conn = setup();
        let list_id = create_named_list(&mut conn, "Scheduled", None);
        let task_id = add_task(
            &mut conn,
            list_id,
            "Scheduled today",
            PlanningLane::Backlog,
            Some(900),
        );
        conn.execute(
            "UPDATE tasks
             SET schedule_kind = 'date_only', scheduled_local_date = '2026-09-08'
             WHERE id = ?1",
            [task_id.to_string()],
        )
        .expect("schedule task in deterministic fixture");

        let board = load_at(&conn, Some(list_id), now(), "Europe/Athens").expect("load board");
        assert!(board.backlog.tasks.is_empty());
        assert_eq!(board.today.tasks.len(), 1);
        assert_eq!(board.today.tasks[0].id, task_id);
        assert_eq!(
            board.today.tasks[0].scheduled_local_date.as_deref(),
            Some("2026-09-08")
        );
        assert!(board.today.tasks[0].scheduled_local_time.is_none());
        assert!(!board.today.tasks[0].is_overdue);
        assert_eq!(
            get_task(&conn, task_id).expect("reload task").manual_lane,
            PlanningLane::Backlog
        );
    }

    #[test]
    fn overdue_and_time_taken_are_authoritative_read_metadata() {
        let mut conn = setup();
        let list_id = create_named_list(&mut conn, "Work", None);
        let task_id = add_task(
            &mut conn,
            list_id,
            "Past due",
            PlanningLane::Backlog,
            Some(900),
        );
        conn.execute(
            "UPDATE tasks
             SET schedule_kind = 'date_only', scheduled_local_date = '2026-09-07'
             WHERE id = ?1",
            [task_id.to_string()],
        )
        .expect("schedule overdue task");
        set_task_time_taken(
            &mut conn,
            task_id,
            SetTaskTimeTakenInput { total_seconds: 375 },
            T1,
        )
        .expect("set durable Time Taken");

        let board = load_at(&conn, Some(list_id), now(), "Europe/Athens").expect("load board");
        assert_eq!(board.today.tasks.len(), 1);
        let projected = &board.today.tasks[0];
        assert_eq!(projected.id, task_id);
        assert_eq!(projected.time_taken_seconds, "375");
        assert_eq!(board.today.aggregate_est_seconds, 900);
        assert_eq!(board.today.aggregate_remaining_est_seconds, 525);
        assert_eq!(projected.subtask_total_count, 0);
        assert_eq!(projected.subtask_completed_count, 0);
        assert_eq!(
            projected.scheduled_local_date.as_deref(),
            Some("2026-09-07")
        );
        assert!(projected.do_date_late);
        assert!(
            !projected.is_overdue,
            "a late Do Date is not a missed deadline"
        );
    }

    #[test]
    fn independent_deadline_expires_at_local_day_end_without_changing_admission() {
        let mut conn = setup();
        let list = create_named_list(&mut conn, "Work", None);
        let task = add_task(
            &mut conn,
            list,
            "Deadline only",
            PlanningLane::Backlog,
            None,
        );
        conn.execute(
            "UPDATE tasks SET deadline_local_date='2026-03-29' WHERE id=?1",
            [task.to_string()],
        )
        .unwrap();
        let before = load_at(
            &conn,
            Some(list),
            "2026-03-29T20:59:59Z".parse().unwrap(),
            "Europe/Athens",
        )
        .unwrap();
        assert!(!before.backlog.tasks[0].is_overdue);
        let boundary: Timestamp = "2026-03-29T21:00:00Z".parse().unwrap();
        assert_eq!(
            before.next_planning_transition_ms,
            boundary.as_millisecond()
        );
        let after = load_at(&conn, Some(list), boundary, "Europe/Athens").unwrap();
        assert!(after.backlog.tasks[0].is_overdue);
        assert_eq!(
            after.backlog.tasks[0].focus_eligibility,
            FocusEligibility::NotToday
        );
        assert!(after.done.tasks.is_empty());
        conn.execute(
            "UPDATE tasks SET deadline_local_date='2026-03-30', deadline_local_time='01:30',
            deadline_timezone='Europe/Athens' WHERE id=?1",
            [task.to_string()],
        )
        .unwrap();
        let timed = load_at(&conn, None, boundary, "UTC").unwrap();
        let due: Timestamp = "2026-03-29T22:30:00Z".parse().unwrap();
        assert_eq!(timed.next_planning_transition_ms, due.as_millisecond());
        assert_eq!(
            timed.backlog.tasks[0].deadline_display_date.as_deref(),
            Some("2026-03-29")
        );
        assert!(load_at(&conn, None, due, "UTC").unwrap().backlog.tasks[0].is_overdue);
    }

    #[test]
    fn remaining_estimate_clamps_at_zero_when_time_taken_exceeds_estimate() {
        let mut conn = setup();
        let list_id = create_named_list(&mut conn, "Work", None);
        let task_id = add_task(
            &mut conn,
            list_id,
            "Over estimate",
            PlanningLane::Today,
            Some(300),
        );
        set_task_time_taken(
            &mut conn,
            task_id,
            SetTaskTimeTakenInput { total_seconds: 600 },
            T1,
        )
        .expect("set durable Time Taken");

        let board = load_at(&conn, Some(list_id), now(), "Europe/Athens").expect("load board");
        assert_eq!(board.today.aggregate_est_seconds, 300);
        assert_eq!(board.today.aggregate_remaining_est_seconds, 0);
        assert_eq!(board.today.tasks[0].time_taken_seconds, "600");
    }

    #[test]
    fn future_timed_today_is_scheduled_but_not_overdue() {
        let mut conn = setup();
        let list_id = create_named_list(&mut conn, "Work", None);
        let task_id = add_task(
            &mut conn,
            list_id,
            "Later today",
            PlanningLane::Backlog,
            None,
        );
        conn.execute(
            "UPDATE tasks
             SET schedule_kind = 'local_datetime',
                 scheduled_local_date = '2026-09-08',
                 scheduled_local_time = '15:00',
                 schedule_timezone = 'Europe/Athens'
             WHERE id = ?1",
            [task_id.to_string()],
        )
        .expect("schedule future timed task");

        let board = load_at(&conn, Some(list_id), now(), "Europe/Athens").expect("load board");
        let projected = &board.today.tasks[0];
        assert_eq!(projected.scheduled_local_time.as_deref(), Some("15:00"));
        assert!(!projected.is_overdue);
        assert!(!projected.do_date_late);
        assert_eq!(
            projected.focus_eligibility,
            FocusEligibility::FutureScheduledTime
        );
        let due: Timestamp = "2026-09-08T12:00:00Z".parse().unwrap();
        assert_eq!(board.next_planning_transition_ms, due.as_millisecond());
        let later: Timestamp = "2026-09-08T12:00:01Z".parse().unwrap();
        let after = load_at(&conn, None, later, "Europe/Athens").unwrap();
        assert_eq!(
            after.today.tasks[0].focus_eligibility,
            FocusEligibility::Eligible
        );
        assert!(after.today.tasks[0].do_date_late);
        let midnight: Timestamp = "2026-09-08T21:00:00Z".parse().unwrap();
        assert_eq!(after.next_planning_transition_ms, midnight.as_millisecond());
    }

    #[test]
    fn exact_due_time_is_eligible_without_late_marker_in_board_projection() {
        let mut conn = setup();
        let list_id = create_named_list(&mut conn, "Work", None);
        let task_id = add_task(&mut conn, list_id, "Due now", PlanningLane::Backlog, None);
        conn.execute(
            "UPDATE tasks SET schedule_kind='local_datetime', scheduled_local_date='2026-09-08',
            scheduled_local_time='12:00', schedule_timezone='Europe/Athens' WHERE id=?1",
            [task_id.to_string()],
        )
        .unwrap();
        let at: Timestamp = "2026-09-08T09:00:00Z".parse().unwrap();
        let board = load_at(&conn, Some(list_id), at, "Europe/Athens").unwrap();
        let task = &board.today.tasks[0];
        assert_eq!(task.id, task_id);
        assert_eq!(task.focus_eligibility, FocusEligibility::Eligible);
        assert_eq!(board.next_planning_transition_ms, at.as_millisecond() + 1);
        assert_eq!(board.display_today, "2026-09-08");
        assert_eq!(task.do_display_date.as_deref(), Some("2026-09-08"));
        assert_eq!(board.order_version[0].1, "backlog");
        assert!(!task.do_date_late);
        assert!(!task.is_overdue);
    }

    #[test]
    fn filters_follow_display_day_across_year_change_with_manual_placement() {
        let mut conn = setup();
        let list = create_named_list(&mut conn, "Work", None);
        let id = add_task(&mut conn, list, "Late UTC", PlanningLane::Backlog, None);
        conn.execute(
            "UPDATE tasks SET schedule_kind='local_datetime', scheduled_local_date='2026-12-31',
            scheduled_local_time='23:30', schedule_timezone='UTC', auto_move_do_date=0 WHERE id=?1",
            [id.to_string()],
        )
        .unwrap();
        let now = "2026-12-31T12:00:00Z".parse().unwrap();
        let board = load_at(&conn, Some(list), now, "Europe/Athens").unwrap();
        assert_eq!(board.display_today, "2026-12-31");
        let row = &board.backlog.tasks[0];
        assert_eq!(row.scheduled_local_date.as_deref(), Some("2026-12-31"));
        assert_eq!(row.do_display_date.as_deref(), Some("2027-01-01"));
    }

    #[test]
    fn all_lists_is_aggregate_view_over_active_lists_only() {
        let mut conn = setup();
        let work = create_named_list(&mut conn, "Work", Some("#48d6c5"));
        let personal = create_named_list(&mut conn, "Personal", Some("#b7d96d"));
        let archived = create_named_list(&mut conn, "Archived", None);
        archive_list(&mut conn, archived, T1).expect("archive list");

        let work_task = add_task(
            &mut conn,
            work,
            "Work today",
            PlanningLane::Today,
            Some(600),
        );
        let personal_task = add_task(
            &mut conn,
            personal,
            "Personal today",
            PlanningLane::Today,
            Some(1200),
        );

        let board = load_at(&conn, None, now(), "Europe/Athens").expect("load aggregate board");
        assert_eq!(board.today.count, 2);
        assert_eq!(board.today.aggregate_est_seconds, 1800);
        assert_eq!(board.today.tasks[0].id, work_task);
        assert_eq!(board.today.tasks[0].list_title, "Work");
        assert_eq!(board.today.tasks[1].id, personal_task);
        assert_eq!(board.today.tasks[1].list_title, "Personal");
    }

    #[test]
    fn inactive_target_and_invalid_timezone_fail_closed() {
        let mut conn = setup();
        let archived = create_named_list(&mut conn, "Archived", None);
        archive_list(&mut conn, archived, T1).expect("archive list");

        let missing = load_at(&conn, Some(archived), now(), "Europe/Athens")
            .expect_err("archived target must fail");
        assert!(matches!(missing, ListBoardError::TargetListNotFound(id) if id == archived));

        let timezone = load_at(&conn, None, now(), "not/a-zone")
            .expect_err("invalid display timezone must fail");
        assert!(matches!(
            timezone,
            ListBoardError::Scheduling(SchedulingError::InvalidTimezone(_))
        ));
    }
}
