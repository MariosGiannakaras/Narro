use crate::domain::ids::{ListId, RecurrenceRuleId, TaskId};
use crate::domain::model::RecurrenceUnit;
use crate::domain::recurrence::{
    NewRecurrenceRuleInput, RecurrenceLimits, RecurrenceRuleRecord, UpdateRecurrenceRuleInput,
};
use crate::domain::tasks::{TaskRecord, TaskSchedule};
use crate::error::{CommandError, CommandResult};
use crate::persistence;
use crate::persistence::lists::get_list;
use crate::persistence::recurrence::{
    create_recurrence_rule, get_recurrence_rule, update_recurrence_rule_if_expected,
    RecurrenceStoreError,
};
use crate::persistence::recurrence_replace::{
    recurrence_removal_preview, remove_recurrence_if_expected, replace_existing_tasks_if_expected,
    ReplaceExistingError,
};
use crate::persistence::task_schedule_edit::{
    quick_clear_task_schedule_if_expected, update_task_schedule_with_movement,
    QuickClearTaskScheduleRequest, ScheduleDetails, TaskScheduleEditError,
};
use crate::persistence::tasks::{get_task, TaskStoreError};
use crate::recurrence::materialize_recurrence_week;
use crate::scheduling::{
    resolve_schedule_shortcut, validate_timezone_identifier, ScheduleShortcut,
};
use crate::title_draft_registry::{
    ScheduleDraftRegistry, ScheduleField, TitleDraft, TitleDraftSlot,
};
use chrono::{Datelike, Local, NaiveDate, NaiveDateTime, NaiveTime, Utc};
use jiff::{tz::TimeZone, Timestamp};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::PathBuf;
use tauri::{Emitter, Manager};

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BoardRecurrenceRule {
    pub id: String,
    pub interval_count: u32,
    pub unit: RecurrenceUnit,
    pub weekday_mask: u8,
    pub month_day: Option<u8>,
    #[serde(default)]
    pub month_weekday_ordinal: Option<u8>,
    pub starts_local_date: String,
    pub local_time: Option<String>,
    pub timezone: Option<String>,
    #[serde(flatten)]
    pub limits: RecurrenceLimits,
    pub replace_existing: bool,
    pub is_active: bool,
    pub updated_at: String,
}

impl From<RecurrenceRuleRecord> for BoardRecurrenceRule {
    fn from(value: RecurrenceRuleRecord) -> Self {
        Self {
            id: value.id.to_string(),
            interval_count: value.interval_count,
            unit: value.unit,
            weekday_mask: value.weekday_mask,
            month_day: value.month_day,
            month_weekday_ordinal: value.month_weekday_ordinal,
            starts_local_date: value.starts_local_date,
            local_time: value.local_time,
            timezone: value.timezone,
            limits: value.limits,
            replace_existing: value.replace_existing,
            is_active: value.is_active,
            updated_at: value.updated_at,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BoardTaskScheduleEditorSnapshot {
    pub task_id: String,
    pub list_id: String,
    pub schedule: TaskSchedule,
    pub auto_move_do_date: bool,
    pub deadline: TaskSchedule,
    pub reminders: Vec<crate::task_alerts::AlertRule>,
    pub updated_at: String,
    pub recurrence_parent_task_id: Option<String>,
    pub recurrence: Option<BoardRecurrenceRule>,
    pub delete_existing_eligible_count: usize,
    pub protected_existing_count: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BoardRecurrenceDraft {
    pub interval_count: u32,
    pub unit: RecurrenceUnit,
    pub weekday_mask: u8,
    pub month_day: Option<u8>,
    #[serde(default)]
    pub month_weekday_ordinal: Option<u8>,
    pub starts_local_date: String,
    pub local_time: Option<String>,
    pub timezone: Option<String>,
    #[serde(flatten)]
    pub limits: RecurrenceLimits,
    pub replace_existing: bool,
}

impl BoardRecurrenceDraft {
    fn create_input(self, parent_task_id: TaskId) -> NewRecurrenceRuleInput {
        NewRecurrenceRuleInput {
            parent_task_id,
            interval_count: self.interval_count,
            unit: self.unit,
            weekday_mask: self.weekday_mask,
            month_day: self.month_day,
            month_weekday_ordinal: self.month_weekday_ordinal,
            starts_local_date: self.starts_local_date,
            local_time: self.local_time,
            timezone: self.timezone,
            limits: self.limits,
            replace_existing: self.replace_existing,
        }
    }

    fn update_input(self) -> UpdateRecurrenceRuleInput {
        UpdateRecurrenceRuleInput {
            interval_count: self.interval_count,
            unit: self.unit,
            weekday_mask: self.weekday_mask,
            month_day: self.month_day,
            month_weekday_ordinal: self.month_weekday_ordinal,
            starts_local_date: self.starts_local_date,
            local_time: self.local_time,
            timezone: self.timezone,
            limits: self.limits,
            replace_existing: self.replace_existing,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BoardRecurrenceMutationResult {
    pub materialization_warning: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BoardRecurrenceRemovalResult {
    pub removed_existing_count: usize,
    pub preserved_existing_count: usize,
}

fn app_database(app_handle: &tauri::AppHandle) -> CommandResult<Connection> {
    let app_dir: PathBuf = app_handle.path().app_data_dir().map_err(|error| {
        CommandError::new(
            "TASK_SCHEDULE_FAILED",
            format!("failed to resolve Narro app-data directory for task scheduling: {error}"),
        )
    })?;
    let connection = Connection::open(app_dir.join("narro.db")).map_err(|error| {
        CommandError::new(
            "TASK_SCHEDULE_FAILED",
            format!("failed to open the Narro database for task scheduling: {error}"),
        )
    })?;
    persistence::configure_connection(&connection).map_err(|error| {
        CommandError::new(
            "TASK_SCHEDULE_FAILED",
            format!("failed to configure the Narro database for task scheduling: {error}"),
        )
    })?;
    Ok(connection)
}

fn parse_task_id(argument: &str, raw: &str) -> CommandResult<TaskId> {
    TaskId::parse_str(raw)
        .map_err(|_| CommandError::invalid_argument(argument, "must be a valid UUID"))
}

fn parse_list_id(argument: &str, raw: &str) -> CommandResult<ListId> {
    ListId::parse_str(raw)
        .map_err(|_| CommandError::invalid_argument(argument, "must be a valid UUID"))
}

fn parse_rule_id(argument: &str, raw: &str) -> CommandResult<RecurrenceRuleId> {
    RecurrenceRuleId::parse_str(raw)
        .map_err(|_| CommandError::invalid_argument(argument, "must be a valid UUID"))
}

fn task_schedule(task: &TaskRecord) -> CommandResult<TaskSchedule> {
    match task.schedule_kind.as_str() {
        "none"
            if task.scheduled_local_date.is_none()
                && task.scheduled_local_time.is_none()
                && task.schedule_timezone.is_none() =>
        {
            Ok(TaskSchedule::None)
        }
        "date_only" if task.scheduled_local_time.is_none() && task.schedule_timezone.is_none() => {
            let local_date = task.scheduled_local_date.clone().ok_or_else(|| {
                CommandError::new(
                    "TASK_SCHEDULE_CORRUPT",
                    "stored date-only schedule has no local date",
                )
            })?;
            Ok(TaskSchedule::DateOnly { local_date })
        }
        "local_datetime" => {
            let local_date = task.scheduled_local_date.clone().ok_or_else(|| {
                CommandError::new(
                    "TASK_SCHEDULE_CORRUPT",
                    "stored local schedule has no local date",
                )
            })?;
            let local_time = task.scheduled_local_time.clone().ok_or_else(|| {
                CommandError::new(
                    "TASK_SCHEDULE_CORRUPT",
                    "stored local schedule has no local time",
                )
            })?;
            let timezone = task.schedule_timezone.clone().ok_or_else(|| {
                CommandError::new(
                    "TASK_SCHEDULE_CORRUPT",
                    "stored local schedule has no timezone",
                )
            })?;
            Ok(TaskSchedule::LocalDateTime {
                local_date,
                local_time,
                timezone,
            })
        }
        _ => Err(CommandError::new(
            "TASK_SCHEDULE_CORRUPT",
            "stored task schedule fields are inconsistent",
        )),
    }
}

fn validate_task_binding(
    connection: &Connection,
    task_id: TaskId,
    expected_list_id: ListId,
) -> CommandResult<TaskRecord> {
    let task = get_task(connection, task_id)
        .map_err(|error| CommandError::new("TASK_SCHEDULE_STALE", error.to_string()))?;
    if task.list_id != expected_list_id {
        return Err(CommandError::new(
            "TASK_SCHEDULE_STALE",
            format!(
                "task list changed before scheduling: expected {expected_list_id}, actual {}",
                task.list_id
            ),
        ));
    }
    if task.archived_at.is_some() || task.completed_at.is_some() {
        return Err(CommandError::new(
            "TASK_SCHEDULE_NOT_ALLOWED",
            "completed or archived tasks cannot be scheduled",
        ));
    }
    let list = get_list(connection, task.list_id)
        .map_err(|error| CommandError::new("TASK_SCHEDULE_STALE", error.to_string()))?;
    if list.archived_at.is_some() {
        return Err(CommandError::new(
            "TASK_SCHEDULE_NOT_ALLOWED",
            "tasks in archived lists cannot be scheduled",
        ));
    }
    Ok(task)
}

fn map_schedule_error(error: TaskScheduleEditError) -> CommandError {
    match error {
        TaskScheduleEditError::ExpectedListMismatch { .. }
        | TaskScheduleEditError::ExpectedScheduleMismatch(_)
        | TaskScheduleEditError::ExpectedTaskVersionMismatch(_)
        | TaskScheduleEditError::ExpectedRecurrenceMismatch(_)
        | TaskScheduleEditError::Task(TaskStoreError::NotFound(_)) => {
            CommandError::new("TASK_SCHEDULE_STALE", error.to_string())
        }
        TaskScheduleEditError::InvalidScheduleDate => {
            CommandError::invalid_argument("schedule.localDate", error.to_string())
        }
        TaskScheduleEditError::InvalidScheduleTime => {
            CommandError::invalid_argument("schedule.localTime", error.to_string())
        }
        TaskScheduleEditError::InvalidScheduleTimezone
        | TaskScheduleEditError::AmbiguousScheduleLocalDateTime
        | TaskScheduleEditError::ScheduleResolutionFailed => {
            CommandError::invalid_argument("schedule.timezone", error.to_string())
        }
        TaskScheduleEditError::ArchivedTask(_)
        | TaskScheduleEditError::CompletedTask(_)
        | TaskScheduleEditError::ArchivedList(_)
        | TaskScheduleEditError::RecurrenceParent(_)
        | TaskScheduleEditError::Task(TaskStoreError::ActiveSession(_)) => {
            CommandError::new("TASK_SCHEDULE_NOT_ALLOWED", error.to_string())
        }
        _ => CommandError::new("TASK_SCHEDULE_FAILED", error.to_string()),
    }
}

fn validate_recurrence_timezone(draft: &BoardRecurrenceDraft) -> CommandResult<()> {
    match (draft.local_time.as_deref(), draft.timezone.as_deref()) {
        (None, None) => Ok(()),
        (Some(_), Some(timezone)) => {
            validate_timezone_identifier(timezone)
                .map(|_| ())
                .map_err(|error| {
                    CommandError::invalid_argument("recurrence.timezone", error.to_string())
                })
        }
        _ => Err(CommandError::invalid_argument(
            "recurrence.timezone",
            "recurrence local time and timezone must both be provided or both be omitted",
        )),
    }
}

fn map_recurrence_error(error: RecurrenceStoreError) -> CommandError {
    match error {
        RecurrenceStoreError::InvalidInterval
        | RecurrenceStoreError::InvalidWeekdayMask
        | RecurrenceStoreError::InvalidMonthDay
        | RecurrenceStoreError::InvalidPattern
        | RecurrenceStoreError::InvalidStartDate
        | RecurrenceStoreError::InvalidLocalTime
        | RecurrenceStoreError::InvalidTimezone
        | RecurrenceStoreError::InvalidTimeTimezoneShape => {
            CommandError::invalid_argument("recurrence", error.to_string())
        }
        RecurrenceStoreError::NotFound(_)
        | RecurrenceStoreError::ExpectedVersionMismatch(_)
        | RecurrenceStoreError::ParentLinkMismatch(_)
        | RecurrenceStoreError::Task(TaskStoreError::NotFound(_)) => {
            CommandError::new("TASK_RECURRENCE_STALE", error.to_string())
        }
        RecurrenceStoreError::ParentArchived(_)
        | RecurrenceStoreError::ParentCompleted(_)
        | RecurrenceStoreError::ParentListArchived(_) => {
            CommandError::new("TASK_RECURRENCE_NOT_ALLOWED", error.to_string())
        }
        RecurrenceStoreError::AlreadyExists(_) => {
            CommandError::new("TASK_RECURRENCE_STALE", error.to_string())
        }
        _ => CommandError::new("TASK_RECURRENCE_FAILED", error.to_string()),
    }
}

fn map_replace_existing_error(error: ReplaceExistingError) -> CommandError {
    match error {
        ReplaceExistingError::Store(error) => map_recurrence_error(error),
        other => CommandError::new("TASK_RECURRENCE_FAILED", other.to_string()),
    }
}

fn current_local_date_for_rule(rule: &RecurrenceRuleRecord) -> Result<String, String> {
    match (rule.local_time.as_deref(), rule.timezone.as_deref()) {
        (None, None) => Ok(Local::now().date_naive().format("%Y-%m-%d").to_string()),
        (Some(_), Some(timezone)) => {
            let zone = TimeZone::get(timezone).map_err(|error| error.to_string())?;
            Ok(zone.to_datetime(Timestamp::now()).date().to_string())
        }
        _ => Err("recurrence local time/timezone shape is inconsistent".to_owned()),
    }
}

fn materialize_after_commit(
    connection: &mut Connection,
    rule: &RecurrenceRuleRecord,
) -> Option<String> {
    let current_local_date = match current_local_date_for_rule(rule) {
        Ok(value) => value,
        Err(error) => return Some(error),
    };
    let now = Utc::now().to_rfc3339();
    materialize_recurrence_week(connection, rule.id, &current_local_date, &now)
        .err()
        .map(|error| error.to_string())
}

fn local_now(timezone: &str) -> CommandResult<NaiveDateTime> {
    let timezone = validate_timezone_identifier(timezone)
        .map_err(|error| CommandError::invalid_argument("timezone", error.to_string()))?;
    let zone = TimeZone::get(&timezone)
        .map_err(|error| CommandError::invalid_argument("timezone", error.to_string()))?;
    let local = zone.to_datetime(Timestamp::now());
    let date_text = local.date().to_string();
    let time_text = local.time().to_string();
    let date = NaiveDate::parse_from_str(&date_text, "%Y-%m-%d").map_err(|_| {
        CommandError::new(
            "TASK_SCHEDULE_FAILED",
            "could not resolve local schedule date",
        )
    })?;
    let minute_text = time_text.get(0..5).ok_or_else(|| {
        CommandError::new(
            "TASK_SCHEDULE_FAILED",
            "could not resolve local schedule time",
        )
    })?;
    let time = NaiveTime::parse_from_str(minute_text, "%H:%M").map_err(|_| {
        CommandError::new(
            "TASK_SCHEDULE_FAILED",
            "could not resolve local schedule time",
        )
    })?;
    Ok(date.and_time(time))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScheduleDraftSnapshot {
    task_id: String,
    list_id: String,
    schedule_field: ScheduleField,
    saved_title: String,
    slot: TitleDraftSlot,
}

fn saved_schedule_base(
    connection: &Connection,
    task_id: TaskId,
    list_id: ListId,
    field: ScheduleField,
) -> CommandResult<String> {
    let task = validate_task_binding(connection, task_id, list_id)?;
    let parent = task.recurrence_parent_task_id.map(|id| id.to_string());
    let base = match field {
        ScheduleField::Schedule => {
            json!({ "schedule": task_schedule(&task)?, "parentTaskId": parent,
            "autoMoveDoDate": task.auto_move_do_date, "deadline": &task.deadline,
            "reminders": crate::task_alerts::rules(connection,task_id).map_err(map_schedule_error)? })
        }
        ScheduleField::Recurrence => {
            if parent.is_some() {
                return Err(CommandError::new(
                    "TASK_RECURRENCE_NOT_ALLOWED",
                    "Generated occurrences cannot own repeat rules.",
                ));
            }
            let rule = task
                .recurrence_rule_id
                .map(|id| get_recurrence_rule(connection, id))
                .transpose()
                .map_err(map_recurrence_error)?;
            json!({ "ruleId": rule.as_ref().map(|r| r.id.to_string()),
                "updatedAt": rule.as_ref().map(|r| &r.updated_at) })
        }
    };
    Ok(base.to_string())
}

#[tauri::command(rename_all = "camelCase")]
pub fn get_schedule_draft(
    app_handle: tauri::AppHandle,
    drafts: tauri::State<'_, ScheduleDraftRegistry>,
    task_id: String,
    list_id: String,
    schedule_field: ScheduleField,
) -> CommandResult<ScheduleDraftSnapshot> {
    let task_id = parse_task_id("taskId", &task_id)?;
    let list_id = parse_list_id("listId", &list_id)?;
    let connection = app_database(&app_handle)?;
    drafts.read_with((task_id, schedule_field), |slot| {
        let saved_title = saved_schedule_base(&connection, task_id, list_id, schedule_field)?;
        Ok(ScheduleDraftSnapshot {
            task_id: task_id.to_string(),
            list_id: list_id.to_string(),
            schedule_field,
            saved_title,
            slot,
        })
    })
}

#[tauri::command(rename_all = "camelCase")]
pub fn replace_schedule_draft(
    app_handle: tauri::AppHandle,
    drafts: tauri::State<'_, ScheduleDraftRegistry>,
    task_id: String,
    list_id: String,
    schedule_field: ScheduleField,
    expected_revision: Option<String>,
    draft: Option<TitleDraft>,
) -> CommandResult<TitleDraftSlot> {
    let task_id = parse_task_id("taskId", &task_id)?;
    let list_id = parse_list_id("listId", &list_id)?;
    let connection = app_database(&app_handle)?;
    saved_schedule_base(&connection, task_id, list_id, schedule_field)?;
    if let Some(value) = draft.as_ref() {
        let valid = serde_json::from_str::<Value>(&value.text)
            .ok()
            .is_some_and(|v| v.get("form").is_some_and(Value::is_object));
        if !valid {
            return Err(CommandError::invalid_argument(
                "draft",
                "must contain a schedule form",
            ));
        }
    }
    drafts.replace(
        (task_id, schedule_field),
        expected_revision.as_deref(),
        draft,
    )
}

// The exact field revision and submitted intent must agree. Legacy quick
// actions may operate only when no editor owns an unsaved draft.
fn commit_schedule_draft<T>(
    drafts: &ScheduleDraftRegistry,
    task_id: TaskId,
    field: ScheduleField,
    revision: Option<&str>,
    base: &str,
    intent: &Value,
    operation: impl FnOnce() -> CommandResult<T>,
) -> CommandResult<T> {
    if revision.is_none() {
        return drafts.delete_saved((task_id, field), operation);
    }
    drafts.commit_matching(
        (task_id, field),
        revision,
        |draft| {
            draft.base == base
                && serde_json::from_str::<Value>(&draft.text)
                    .ok()
                    .and_then(|value| value.get("intent").cloned())
                    .as_ref()
                    == Some(intent)
        },
        operation,
    )
}

#[tauri::command(rename_all = "camelCase")]
pub fn get_list_board_task_schedule_editor(
    app_handle: tauri::AppHandle,
    task_id: String,
    list_id: String,
) -> CommandResult<BoardTaskScheduleEditorSnapshot> {
    let task_id = parse_task_id("taskId", &task_id)?;
    let list_id = parse_list_id("listId", &list_id)?;
    let connection = app_database(&app_handle)?;
    let task = validate_task_binding(&connection, task_id, list_id)?;
    let (recurrence, delete_existing_eligible_count, protected_existing_count) = match task
        .recurrence_rule_id
    {
        Some(rule_id) => {
            let rule = get_recurrence_rule(&connection, rule_id).map_err(map_recurrence_error)?;
            let preview = recurrence_removal_preview(&connection, rule_id)
                .map_err(map_replace_existing_error)?;
            (
                Some(rule.into()),
                preview.deletable_child_count,
                preview.protected_child_count,
            )
        }
        None => (None, 0, 0),
    };
    Ok(BoardTaskScheduleEditorSnapshot {
        task_id: task.id.to_string(),
        list_id: task.list_id.to_string(),
        schedule: task_schedule(&task)?,
        auto_move_do_date: task.auto_move_do_date,
        deadline: task.deadline.clone(),
        reminders: crate::task_alerts::rules(&connection, task.id).map_err(map_schedule_error)?,
        updated_at: task.updated_at.clone(),
        recurrence_parent_task_id: task.recurrence_parent_task_id.map(|id| id.to_string()),
        recurrence,
        delete_existing_eligible_count,
        protected_existing_count,
    })
}

#[tauri::command(rename_all = "camelCase")]
pub fn resolve_list_board_schedule_shortcut(
    shortcut: ScheduleShortcut,
    timezone: String,
) -> CommandResult<TaskSchedule> {
    let now_local = local_now(&timezone)?;
    resolve_schedule_shortcut(shortcut, now_local, &timezone)
        .map_err(|error| CommandError::invalid_argument("shortcut", error.to_string()))
}

#[tauri::command(rename_all = "camelCase")]
pub fn get_task_alerts(
    app_handle: tauri::AppHandle,
) -> CommandResult<Vec<crate::task_alerts::AlertNotice>> {
    crate::task_alerts::notices(&app_database(&app_handle)?, false)
        .map_err(|error| CommandError::new("TASK_ALERT_READ", error.to_string()))
}

#[tauri::command(rename_all = "camelCase")]
pub fn respond_task_alert(
    app_handle: tauri::AppHandle,
    token: String,
    minutes: Option<u32>,
) -> CommandResult<bool> {
    let changed = crate::task_alerts::respond(
        &app_database(&app_handle)?,
        &token,
        minutes,
        Utc::now().timestamp_millis(),
    )
    .map_err(|error| CommandError::new("TASK_ALERT_SAVE", error.to_string()))?;
    if changed {
        let _ = app_handle.emit("task-alerts-changed", ());
    }
    Ok(changed)
}

#[tauri::command(rename_all = "camelCase")]
pub fn preview_board_task_dates(
    schedule: TaskSchedule,
    deadline: TaskSchedule,
    display_timezone: String,
) -> CommandResult<bool> {
    crate::scheduling::do_date_after_deadline(&schedule, &deadline, &display_timezone)
        .map_err(|error| CommandError::invalid_argument("deadline", error.to_string()))
}

// Tauri IPC contract preserves independent expected schedule and shared draft revision.
#[allow(clippy::too_many_arguments)]
#[tauri::command(rename_all = "camelCase")]
pub fn update_list_board_task_schedule(
    app_handle: tauri::AppHandle,
    drafts: tauri::State<'_, ScheduleDraftRegistry>,
    task_id: String,
    list_id: String,
    expected_schedule: TaskSchedule,
    schedule: TaskSchedule,
    details: Option<ScheduleDetails>,
    draft_revision: Option<String>,
) -> CommandResult<()> {
    let task_id = parse_task_id("taskId", &task_id)?;
    let list_id = parse_list_id("listId", &list_id)?;
    let mut connection = app_database(&app_handle)?;
    let base = saved_schedule_base(&connection, task_id, list_id, ScheduleField::Schedule)?;
    let intent = json!({ "kind": "schedule", "schedule": &schedule, "details": &details });
    commit_schedule_draft(
        &drafts,
        task_id,
        ScheduleField::Schedule,
        draft_revision.as_deref(),
        &base,
        &intent,
        || {
            update_task_schedule_with_movement(
                &mut connection,
                task_id,
                list_id,
                expected_schedule,
                schedule,
                details,
                &Utc::now().to_rfc3339(),
            )
            .map(|_| ())
            .map_err(map_schedule_error)
        },
    )
}

#[tauri::command(rename_all = "camelCase")]
pub async fn quick_clear_list_board_task_schedule(
    app_handle: tauri::AppHandle,
    request: QuickClearTaskScheduleRequest,
) -> CommandResult<()> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut connection = app_database(&app_handle)?;
        let drafts = app_handle.state::<ScheduleDraftRegistry>();
        drafts.delete_saved((request.task_id, ScheduleField::Schedule), || {
            quick_clear_task_schedule_if_expected(
                &mut connection,
                request,
                &Utc::now().to_rfc3339(),
            )
            .map(|_| ())
            .map_err(map_schedule_error)
        })
    })
    .await
    .map_err(|error| {
        CommandError::new(
            "TASK_SCHEDULE_FAILED",
            format!("schedule worker failed: {error}"),
        )
    })?
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskRoutine {
    list_title: String,
    task_id: String,
    list_id: String,
    title: String,
    recurrence: BoardRecurrenceRule,
    next_local_date: Option<String>,
}

fn routine_error(error: impl std::fmt::Display) -> CommandError {
    CommandError::new("TASK_RECURRENCE_FAILED", error.to_string())
}

#[tauri::command]
pub fn list_task_routines(app_handle: tauri::AppHandle) -> CommandResult<Vec<TaskRoutine>> {
    let mut conn = app_database(&app_handle)?;
    let tx = conn.transaction().map_err(routine_error)?;
    let mut stmt = tx
        .prepare(
            "SELECT r.id,t.list_id,t.title,l.title FROM recurrence_rules r
         JOIN tasks t ON t.id=r.parent_task_id AND t.recurrence_rule_id=r.id
         JOIN lists l ON l.id=t.list_id
         WHERE t.archived_at IS NULL AND t.completed_at IS NULL AND l.archived_at IS NULL
         ORDER BY t.title COLLATE NOCASE,r.id",
        )
        .map_err(routine_error)?;
    let rows = stmt
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, String>(3)?,
            ))
        })
        .map_err(routine_error)?;
    let mut result = Vec::new();
    for row in rows {
        let (raw, list_id, title, list_title) = row.map_err(routine_error)?;
        let rule = get_recurrence_rule(&tx, parse_rule_id("ruleId", &raw)?)
            .map_err(map_recurrence_error)?;
        let today = current_local_date_for_rule(&rule).map_err(routine_error)?;
        let next_local_date =
            crate::recurrence::next_local_date(&tx, &rule, &today).map_err(routine_error)?;
        result.push(TaskRoutine {
            task_id: rule.parent_task_id.to_string(),
            list_id,
            title,
            list_title,
            recurrence: rule.into(),
            next_local_date,
        });
    }
    Ok(result)
}

#[tauri::command(rename_all = "camelCase")]
pub fn control_task_routine(
    app_handle: tauri::AppHandle,
    drafts: tauri::State<'_, ScheduleDraftRegistry>,
    rule_id: String,
    expected_rule_updated_at: String,
    action: crate::recurrence::RoutineAction,
    expected_next_local_date: Option<String>,
) -> CommandResult<()> {
    let id = parse_rule_id("ruleId", &rule_id)?;
    let mut connection = app_database(&app_handle)?;
    let rule = get_recurrence_rule(&connection, id).map_err(map_recurrence_error)?;
    drafts.delete_saved((rule.parent_task_id, ScheduleField::Recurrence), || {
        let today = current_local_date_for_rule(&rule).map_err(routine_error)?;
        let updated = crate::recurrence::control_routine(
            &mut connection,
            id,
            &expected_rule_updated_at,
            action,
            expected_next_local_date.as_deref(),
            &today,
            &Utc::now().to_rfc3339(),
        )
        .map_err(routine_error)?;
        if updated.is_active {
            if let Some(warning) = materialize_after_commit(&mut connection, &updated) {
                // The change committed. The background scanner will retry creation.
                eprintln!("Recurrence {} will retry: {warning}", id);
            }
        }
        let _ = app_handle.emit("task-alerts-changed", ());
        Ok(())
    })
}

// Tauri IPC contract preserves expected recurrence identity, version and draft revision.
#[allow(clippy::too_many_arguments)]
#[tauri::command(rename_all = "camelCase")]
pub fn save_list_board_task_recurrence(
    app_handle: tauri::AppHandle,
    drafts: tauri::State<'_, ScheduleDraftRegistry>,
    task_id: String,
    list_id: String,
    expected_rule_id: Option<String>,
    expected_rule_updated_at: Option<String>,
    recurrence: BoardRecurrenceDraft,
    draft_revision: Option<String>,
) -> CommandResult<BoardRecurrenceMutationResult> {
    let task_id = parse_task_id("taskId", &task_id)?;
    let list_id = parse_list_id("listId", &list_id)?;
    validate_recurrence_timezone(&recurrence)?;
    let mut connection = app_database(&app_handle)?;
    let base = saved_schedule_base(&connection, task_id, list_id, ScheduleField::Recurrence)?;
    let intent = json!({ "kind": "recurrence", "recurrence": &recurrence });
    commit_schedule_draft(
        &drafts,
        task_id,
        ScheduleField::Recurrence,
        draft_revision.as_deref(),
        &base,
        &intent,
        || {
            let task = validate_task_binding(&connection, task_id, list_id)?;
            let mut recurrence = recurrence;
            if recurrence.limits.from_completion {
                let start = NaiveDate::parse_from_str(&recurrence.starts_local_date, "%Y-%m-%d")
                    .map_err(|_| map_recurrence_error(RecurrenceStoreError::InvalidStartDate))?;
                recurrence.weekday_mask = if recurrence.unit == RecurrenceUnit::Week {
                    1 << start.weekday().num_days_from_monday()
                } else {
                    0
                };
                recurrence.month_day =
                    (recurrence.unit == RecurrenceUnit::Month).then_some(start.day() as u8);
                recurrence.month_weekday_ordinal = None;
            }

            if task.recurrence_parent_task_id.is_some() {
                return Err(CommandError::new(
                    "TASK_RECURRENCE_NOT_ALLOWED",
                    "generated recurrence occurrences cannot become nested recurrence parents",
                ));
            }

            let current_rule_id = task.recurrence_rule_id;
            let expected_rule_id = expected_rule_id
                .as_deref()
                .map(|raw| parse_rule_id("expectedRuleId", raw))
                .transpose()?;
            if current_rule_id != expected_rule_id {
                return Err(CommandError::new(
                    "TASK_RECURRENCE_STALE",
                    "task recurrence changed before the edit committed",
                ));
            }

            let rule = match expected_rule_id {
                None => {
                    if expected_rule_updated_at.is_some() {
                        return Err(CommandError::invalid_argument(
                            "expectedRuleUpdatedAt",
                            "must be null when creating recurrence",
                        ));
                    }
                    create_recurrence_rule(
                        &mut connection,
                        recurrence.create_input(task_id),
                        &Utc::now().to_rfc3339(),
                    )
                    .map_err(map_recurrence_error)?
                }
                Some(rule_id) => {
                    let expected_updated_at =
                        expected_rule_updated_at.as_deref().ok_or_else(|| {
                            CommandError::invalid_argument(
                                "expectedRuleUpdatedAt",
                                "must be provided when updating recurrence",
                            )
                        })?;
                    let current =
                        get_recurrence_rule(&connection, rule_id).map_err(map_recurrence_error)?;
                    if current.parent_task_id != task_id
                        || current.updated_at != expected_updated_at
                    {
                        return Err(CommandError::new(
                            "TASK_RECURRENCE_STALE",
                            "recurrence rule changed before the edit committed",
                        ));
                    }
                    let input = recurrence.update_input();
                    if input.replace_existing {
                        replace_existing_tasks_if_expected(
                            &mut connection,
                            rule_id,
                            expected_updated_at,
                            input,
                            &Utc::now().to_rfc3339(),
                        )
                        .map(|report| report.updated_rule)
                        .map_err(map_replace_existing_error)?
                    } else {
                        update_recurrence_rule_if_expected(
                            &mut connection,
                            rule_id,
                            expected_updated_at,
                            input,
                            &Utc::now().to_rfc3339(),
                        )
                        .map_err(map_recurrence_error)?
                    }
                }
            };

            let warning = materialize_after_commit(&mut connection, &rule);
            Ok(BoardRecurrenceMutationResult {
                materialization_warning: warning,
            })
        },
    )
}

// Tauri IPC contract preserves recurrence identity, version and explicit deletion choice.
#[allow(clippy::too_many_arguments)]
#[tauri::command(rename_all = "camelCase")]
pub fn remove_list_board_task_recurrence(
    app_handle: tauri::AppHandle,
    drafts: tauri::State<'_, ScheduleDraftRegistry>,
    task_id: String,
    list_id: String,
    expected_rule_id: String,
    expected_rule_updated_at: String,
    delete_existing_tasks: bool,
    draft_revision: Option<String>,
) -> CommandResult<BoardRecurrenceRemovalResult> {
    let task_id = parse_task_id("taskId", &task_id)?;
    let list_id = parse_list_id("listId", &list_id)?;
    let rule_id = parse_rule_id("expectedRuleId", &expected_rule_id)?;
    let mut connection = app_database(&app_handle)?;
    let base = saved_schedule_base(&connection, task_id, list_id, ScheduleField::Recurrence)?;
    let intent = json!({ "kind": "remove", "deleteExistingTasks": delete_existing_tasks });
    commit_schedule_draft(
        &drafts,
        task_id,
        ScheduleField::Recurrence,
        draft_revision.as_deref(),
        &base,
        &intent,
        || {
            let task = validate_task_binding(&connection, task_id, list_id)?;
            if task.recurrence_rule_id != Some(rule_id) {
                return Err(CommandError::new(
                    "TASK_RECURRENCE_STALE",
                    "task recurrence changed before removal",
                ));
            }
            let rule = get_recurrence_rule(&connection, rule_id).map_err(map_recurrence_error)?;
            if rule.parent_task_id != task_id || rule.updated_at != expected_rule_updated_at {
                return Err(CommandError::new(
                    "TASK_RECURRENCE_STALE",
                    "recurrence rule changed before removal",
                ));
            }

            remove_recurrence_if_expected(
                &mut connection,
                rule_id,
                &expected_rule_updated_at,
                delete_existing_tasks,
                &Utc::now().to_rfc3339(),
            )
            .map(|report| BoardRecurrenceRemovalResult {
                removed_existing_count: report.removed_child_ids.len(),
                preserved_existing_count: report.detached_child_ids.len(),
            })
            .map_err(map_replace_existing_error)
        },
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::lists::NewListInput;
    use crate::domain::model::PlanningLane;
    use crate::domain::tasks::NewTaskInput;
    use crate::persistence::lists::create_list;
    use crate::persistence::run_migrations;
    use crate::persistence::tasks::create_task;

    const T0: &str = "2026-09-09T16:00:00Z";

    fn fixture() -> (Connection, ListId, TaskId) {
        let mut conn = Connection::open_in_memory().unwrap();
        run_migrations(&mut conn).unwrap();
        let list = create_list(
            &mut conn,
            NewListInput {
                title: "Work".into(),
                color: None,
                icon_asset: None,
            },
            T0,
        )
        .unwrap();
        let task = create_task(
            &mut conn,
            NewTaskInput {
                list_id: list.id,
                title: "Schedule me".into(),
                manual_lane: PlanningLane::Today,
                est_seconds: None,
            },
            T0,
        )
        .unwrap();
        (conn, list.id, task.id)
    }

    #[test]
    fn schedule_and_recurrence_drafts_are_independent_and_guard_intent() {
        let drafts = ScheduleDraftRegistry::default();
        let task = TaskId::generate();
        let base = "{}";
        let intent = json!({"kind":"schedule","schedule":{"kind":"none"}});
        let staged = drafts
            .replace(
                (task, ScheduleField::Schedule),
                None,
                Some(TitleDraft {
                    base: base.into(),
                    text: json!({"form":{},"intent":intent}).to_string(),
                }),
            )
            .unwrap();
        let repeat = drafts
            .replace(
                (task, ScheduleField::Recurrence),
                None,
                Some(TitleDraft {
                    base: base.into(),
                    text: json!({"form":{"preset":"weekly"}}).to_string(),
                }),
            )
            .unwrap();
        assert!(commit_schedule_draft(
            &drafts,
            task,
            ScheduleField::Schedule,
            None,
            base,
            &intent,
            || -> CommandResult<()> { panic!("quick clear must not bypass draft") }
        )
        .is_err());
        assert!(commit_schedule_draft(
            &drafts,
            task,
            ScheduleField::Schedule,
            staged.revision.as_deref(),
            "new base",
            &intent,
            || -> CommandResult<()> { panic!("stale base") }
        )
        .is_err());
        assert!(commit_schedule_draft(
            &drafts,
            task,
            ScheduleField::Schedule,
            staged.revision.as_deref(),
            base,
            &json!({"kind":"remove","deleteExistingTasks":true}),
            || -> CommandResult<()> { panic!("wrong intent") }
        )
        .is_err());
        commit_schedule_draft(
            &drafts,
            task,
            ScheduleField::Schedule,
            staged.revision.as_deref(),
            base,
            &intent,
            || Ok(()),
        )
        .unwrap();
        assert!(drafts
            .read((task, ScheduleField::Schedule))
            .unwrap()
            .draft
            .is_none());
        assert_eq!(
            drafts.read((task, ScheduleField::Recurrence)).unwrap(),
            repeat
        );
    }

    #[test]
    fn editor_snapshot_rejects_stale_list_binding() {
        let (conn, _list_id, task_id) = fixture();
        let stale = validate_task_binding(&conn, task_id, ListId::generate()).unwrap_err();
        assert_eq!(stale.code, "TASK_SCHEDULE_STALE");
    }

    #[test]
    fn recurrence_timezone_validation_reuses_known_iana_boundary() {
        let valid = BoardRecurrenceDraft {
            interval_count: 1,
            unit: RecurrenceUnit::Week,
            weekday_mask: 1,
            month_day: None,
            month_weekday_ordinal: None,
            starts_local_date: "2026-09-14".into(),
            local_time: Some("09:00".into()),
            timezone: Some("Europe/Athens".into()),
            limits: Default::default(),
            replace_existing: false,
        };
        validate_recurrence_timezone(&valid).unwrap();

        let invalid = BoardRecurrenceDraft {
            timezone: Some("Not/AZone".into()),
            ..valid
        };
        assert!(validate_recurrence_timezone(&invalid).is_err());
    }
}
