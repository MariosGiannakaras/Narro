use crate::domain::ids::{ListId, TaskId};
use crate::domain::model::PlanningLane;
#[cfg(test)]
use crate::domain::model::ScheduleKind;
use crate::domain::tasks::{TaskDestination, TaskRecord};
use crate::error::{CommandError, CommandResult};
use crate::persistence;
use crate::persistence::task_identity::{
    duplicate_task, reorder_active_bucket_in_transaction, verify_board_order, OrderVersion,
    TaskIdentityError,
};
use crate::persistence::tasks::{
    active_tasks_in_bucket, complete_task, get_task, move_task, permanently_delete_task_confirmed,
    TaskStoreError,
};
use rusqlite::{params, Connection, OptionalExtension};
use std::fmt::{Display, Formatter};
use std::path::PathBuf;
use tauri::Manager;

#[derive(Debug)]
enum BoardTaskMutationError {
    Task(TaskStoreError),
    Identity(TaskIdentityError),
    ExpectedListMismatch {
        expected: ListId,
        actual: ListId,
    },
    ExpectedLaneMismatch {
        expected: PlanningLane,
        actual: PlanningLane,
    },
    ScheduledTask(TaskId),
    InvalidAnchor(TaskId),
    ScheduledAnchor(TaskId),
}

impl Display for BoardTaskMutationError {
    fn fmt(&self, formatter: &mut Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Task(error) => Display::fmt(error, formatter),
            Self::Identity(error) => Display::fmt(error, formatter),
            Self::ExpectedListMismatch { expected, actual } => write!(
                formatter,
                "task list changed before the board mutation committed: expected {expected}, actual {actual}"
            ),
            Self::ExpectedLaneMismatch { expected, actual } => write!(
                formatter,
                "task lane changed before the board mutation committed: expected {}, actual {}",
                expected.as_str(),
                actual.as_str()
            ),
            Self::ScheduledTask(id) => write!(
                formatter,
                "scheduled task {id} cannot be manually reordered or moved while its schedule is active"
            ),
            Self::InvalidAnchor(id) => write!(
                formatter,
                "task reorder anchor {id} is not an active task in the same persisted bucket"
            ),
            Self::ScheduledAnchor(id) => write!(
                formatter,
                "scheduled task {id} cannot be used as a manual reorder anchor"
            ),
        }
    }
}

impl std::error::Error for BoardTaskMutationError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Task(error) => Some(error),
            Self::Identity(error) => Some(error),
            _ => None,
        }
    }
}

impl From<TaskStoreError> for BoardTaskMutationError {
    fn from(value: TaskStoreError) -> Self {
        Self::Task(value)
    }
}

impl From<TaskIdentityError> for BoardTaskMutationError {
    fn from(value: TaskIdentityError) -> Self {
        Self::Identity(value)
    }
}

fn validate_expected_source(
    task: &TaskRecord,
    expected_list_id: ListId,
    expected_lane: PlanningLane,
) -> Result<(), BoardTaskMutationError> {
    if task.list_id != expected_list_id {
        return Err(BoardTaskMutationError::ExpectedListMismatch {
            expected: expected_list_id,
            actual: task.list_id,
        });
    }
    if task.manual_lane != expected_lane {
        return Err(BoardTaskMutationError::ExpectedLaneMismatch {
            expected: expected_lane,
            actual: task.manual_lane,
        });
    }
    if task.completed_at.is_some() {
        return Err(TaskStoreError::CompletedTask(task.id).into());
    }
    if task.archived_at.is_some() {
        return Err(TaskStoreError::ArchivedTask(task.id).into());
    }
    if task.schedule_controls_lane() || task.recurrence_rule_id.is_some() {
        return Err(BoardTaskMutationError::ScheduledTask(task.id));
    }
    Ok(())
}

fn insertion_index_after_last_unscheduled(tasks: &[TaskRecord]) -> usize {
    tasks
        .iter()
        .rposition(|task| !task.schedule_controls_lane() && task.recurrence_rule_id.is_none())
        .map_or(0, |index| index + 1)
}

fn reorder_unscheduled_task_before(
    conn: &mut Connection,
    id: TaskId,
    expected_list_id: ListId,
    expected_lane: PlanningLane,
    before_id: Option<TaskId>,
    expected_order: &OrderVersion,
    now: &str,
) -> Result<Vec<TaskRecord>, BoardTaskMutationError> {
    let tx = conn
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(TaskStoreError::from)?;
    verify_board_order(&tx, expected_list_id, expected_order)?;
    let current = get_task(&tx, id)?;
    validate_expected_source(&current, expected_list_id, expected_lane)?;

    let bucket = active_tasks_in_bucket(&tx, expected_list_id, expected_lane)?;
    let original_ids: Vec<TaskId> = bucket.iter().map(|task| task.id).collect();
    let Some(current_index) = original_ids.iter().position(|candidate| *candidate == id) else {
        return Err(BoardTaskMutationError::InvalidAnchor(id));
    };

    if before_id == Some(id) {
        return Ok(bucket);
    }

    let mut remaining = bucket;
    remaining.remove(current_index);

    let insertion_index = match before_id {
        Some(anchor_id) => {
            let Some(index) = remaining.iter().position(|task| task.id == anchor_id) else {
                return Err(BoardTaskMutationError::InvalidAnchor(anchor_id));
            };
            if remaining[index].schedule_controls_lane()
                || remaining[index].recurrence_rule_id.is_some()
            {
                return Err(BoardTaskMutationError::ScheduledAnchor(anchor_id));
            }
            index
        }
        None => insertion_index_after_last_unscheduled(&remaining),
    };

    let mut ordered_ids: Vec<TaskId> = remaining.iter().map(|task| task.id).collect();
    ordered_ids.insert(insertion_index, id);
    if ordered_ids == original_ids {
        return active_tasks_in_bucket(&tx, expected_list_id, expected_lane)
            .map_err(BoardTaskMutationError::from);
    }

    let rows = reorder_active_bucket_in_transaction(
        &tx,
        expected_list_id,
        expected_lane,
        &ordered_ids,
        now,
    )?;
    tx.execute(
        "DELETE FROM matrix_priority WHERE task_id=?1",
        [id.to_string()],
    )
    .map_err(TaskStoreError::from)?;
    tx.commit().map_err(TaskStoreError::from)?;
    Ok(rows)
}

// Preserve expected owner, source lane and order version as explicit CAS inputs.
#[allow(clippy::too_many_arguments)]
fn move_unscheduled_task_to_lane(
    conn: &mut Connection,
    id: TaskId,
    expected_list_id: ListId,
    expected_source_lane: PlanningLane,
    target_lane: PlanningLane,
    before_id: Option<TaskId>,
    expected_order: &OrderVersion,
    now: &str,
) -> Result<TaskRecord, BoardTaskMutationError> {
    if expected_source_lane == target_lane {
        let reordered = reorder_unscheduled_task_before(
            conn,
            id,
            expected_list_id,
            expected_source_lane,
            before_id,
            expected_order,
            now,
        )?;
        return reordered
            .into_iter()
            .find(|task| task.id == id)
            .ok_or(BoardTaskMutationError::InvalidAnchor(id));
    }

    let tx = conn
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(TaskStoreError::from)?;
    verify_board_order(&tx, expected_list_id, expected_order)?;
    let current = get_task(&tx, id)?;
    validate_expected_source(&current, expected_list_id, expected_source_lane)?;

    let archived_at: Option<Option<String>> = tx
        .query_row(
            "SELECT archived_at FROM lists WHERE id = ?1",
            [expected_list_id.to_string()],
            |row| row.get(0),
        )
        .optional()
        .map_err(TaskStoreError::from)?;
    match archived_at {
        None => return Err(TaskIdentityError::ListNotFound(expected_list_id).into()),
        Some(Some(_)) => return Err(TaskIdentityError::ListArchived(expected_list_id).into()),
        Some(None) => {}
    }

    let has_open_session = tx
        .query_row(
            "SELECT 1
             FROM sessions
             WHERE task_id = ?1
               AND ended_at IS NULL
             LIMIT 1",
            [id.to_string()],
            |_| Ok(()),
        )
        .optional()
        .map_err(TaskStoreError::from)?
        .is_some();
    if has_open_session {
        return Err(TaskStoreError::ActiveSession(id).into());
    }

    let mut source_bucket = active_tasks_in_bucket(&tx, expected_list_id, expected_source_lane)?;
    let Some(source_index) = source_bucket.iter().position(|task| task.id == id) else {
        return Err(BoardTaskMutationError::InvalidAnchor(id));
    };
    source_bucket.remove(source_index);

    let target_bucket = active_tasks_in_bucket(&tx, expected_list_id, target_lane)?;
    let insertion_index = match before_id {
        Some(anchor_id) => {
            let Some(index) = target_bucket.iter().position(|task| task.id == anchor_id) else {
                return Err(BoardTaskMutationError::InvalidAnchor(anchor_id));
            };
            if target_bucket[index].schedule_controls_lane()
                || target_bucket[index].recurrence_rule_id.is_some()
            {
                return Err(BoardTaskMutationError::ScheduledAnchor(anchor_id));
            }
            index
        }
        None => insertion_index_after_last_unscheduled(&target_bucket),
    };

    let mut target_ids: Vec<TaskId> = target_bucket.iter().map(|task| task.id).collect();
    target_ids.insert(insertion_index, id);

    let changed = tx
        .execute(
            "UPDATE tasks
             SET manual_lane = ?1, sort_rank = ?2, updated_at = ?3
             WHERE id = ?4
               AND list_id = ?5
               AND completed_at IS NULL
               AND archived_at IS NULL",
            params![
                target_lane.as_str(),
                i64::from(u32::MAX),
                now,
                id.to_string(),
                expected_list_id.to_string()
            ],
        )
        .map_err(TaskStoreError::from)?;
    if changed != 1 {
        return Err(TaskStoreError::NotFound(id).into());
    }

    for (index, task) in source_bucket.iter().enumerate() {
        let rank = u32::try_from(index).map_err(|_| TaskIdentityError::RankOverflow)?;
        let changed = tx
            .execute(
                "UPDATE tasks
                 SET sort_rank = ?1, updated_at = ?2
                 WHERE id = ?3
                   AND list_id = ?4
                   AND manual_lane = ?5
                   AND completed_at IS NULL
                   AND archived_at IS NULL",
                params![
                    i64::from(rank),
                    now,
                    task.id.to_string(),
                    expected_list_id.to_string(),
                    expected_source_lane.as_str()
                ],
            )
            .map_err(TaskStoreError::from)?;
        if changed != 1 {
            return Err(TaskIdentityError::ReorderSetMismatch.into());
        }
    }

    for (index, task_id) in target_ids.iter().enumerate() {
        let rank = u32::try_from(index).map_err(|_| TaskIdentityError::RankOverflow)?;
        let changed = tx
            .execute(
                "UPDATE tasks
                 SET sort_rank = ?1, updated_at = ?2
                 WHERE id = ?3
                   AND list_id = ?4
                   AND manual_lane = ?5
                   AND completed_at IS NULL
                   AND archived_at IS NULL",
                params![
                    i64::from(rank),
                    now,
                    task_id.to_string(),
                    expected_list_id.to_string(),
                    target_lane.as_str()
                ],
            )
            .map_err(TaskStoreError::from)?;
        if changed != 1 {
            return Err(TaskIdentityError::ReorderSetMismatch.into());
        }
    }

    tx.commit().map_err(TaskStoreError::from)?;
    get_task(conn, id).map_err(BoardTaskMutationError::from)
}

fn validate_expected_list(
    task: &TaskRecord,
    expected_list_id: ListId,
) -> Result<(), BoardTaskMutationError> {
    if task.list_id != expected_list_id {
        return Err(BoardTaskMutationError::ExpectedListMismatch {
            expected: expected_list_id,
            actual: task.list_id,
        });
    }
    Ok(())
}

fn ensure_no_open_session(
    conn: &Connection,
    task_id: TaskId,
) -> Result<(), BoardTaskMutationError> {
    let has_open_session = conn
        .query_row(
            "SELECT 1
             FROM sessions
             WHERE task_id = ?1
               AND ended_at IS NULL
             LIMIT 1",
            [task_id.to_string()],
            |_| Ok(()),
        )
        .optional()
        .map_err(TaskStoreError::from)?
        .is_some();
    if has_open_session {
        return Err(TaskStoreError::ActiveSession(task_id).into());
    }
    Ok(())
}

fn change_board_task_list(
    conn: &mut Connection,
    id: TaskId,
    expected_list_id: ListId,
    target_list_id: ListId,
    now: &str,
) -> Result<TaskRecord, BoardTaskMutationError> {
    let current = get_task(conn, id)?;
    if current.list_id != expected_list_id {
        return Err(BoardTaskMutationError::ExpectedListMismatch {
            expected: expected_list_id,
            actual: current.list_id,
        });
    }
    if current.completed_at.is_some() {
        return Err(TaskStoreError::CompletedTask(id).into());
    }
    if current.archived_at.is_some() {
        return Err(TaskStoreError::ArchivedTask(id).into());
    }
    ensure_no_open_session(conn, id)?;

    move_task(
        conn,
        id,
        TaskDestination {
            list_id: target_list_id,
            manual_lane: current.manual_lane,
        },
        now,
    )
    .map_err(BoardTaskMutationError::from)
}

fn duplicate_board_task(
    conn: &mut Connection,
    id: TaskId,
    expected_list_id: ListId,
    now: &str,
) -> Result<TaskRecord, BoardTaskMutationError> {
    let current = get_task(conn, id)?;
    validate_expected_list(&current, expected_list_id)?;
    ensure_no_open_session(conn, id)?;
    duplicate_task(conn, id, now).map_err(BoardTaskMutationError::from)
}

fn complete_board_task(
    conn: &mut Connection,
    id: TaskId,
    expected_list_id: ListId,
    now: &str,
) -> Result<TaskRecord, BoardTaskMutationError> {
    let current = get_task(conn, id)?;
    validate_expected_list(&current, expected_list_id)?;
    if current.archived_at.is_some() {
        return Err(TaskStoreError::ArchivedTask(id).into());
    }
    complete_task(conn, id, now).map_err(BoardTaskMutationError::from)
}

fn permanently_delete_board_task(
    conn: &mut Connection,
    id: TaskId,
    expected_list_id: ListId,
    now: &str,
) -> Result<(), BoardTaskMutationError> {
    let current = get_task(conn, id)?;
    validate_expected_list(&current, expected_list_id)?;
    permanently_delete_task_confirmed(conn, id, expected_list_id, now)
        .map_err(BoardTaskMutationError::from)
}

fn app_database(app_handle: &tauri::AppHandle) -> CommandResult<Connection> {
    let app_dir: PathBuf = app_handle.path().app_data_dir().map_err(|error| {
        CommandError::new(
            "TASK_BOARD_MUTATION_FAILED",
            format!("failed to resolve Narro app-data directory for task board mutation: {error}"),
        )
    })?;
    let connection = Connection::open(app_dir.join("narro.db")).map_err(|error| {
        CommandError::new(
            "TASK_BOARD_MUTATION_FAILED",
            format!("failed to open the Narro database for task board mutation: {error}"),
        )
    })?;
    persistence::configure_connection(&connection).map_err(|error| {
        CommandError::new(
            "TASK_BOARD_MUTATION_FAILED",
            format!("failed to configure the Narro database for task board mutation: {error}"),
        )
    })?;
    Ok(connection)
}

fn parse_id(argument: &str, raw: &str) -> CommandResult<TaskId> {
    TaskId::parse_str(raw)
        .map_err(|_| CommandError::invalid_argument(argument, "must be a valid UUID"))
}

fn parse_list_id(argument: &str, raw: &str) -> CommandResult<ListId> {
    ListId::parse_str(raw)
        .map_err(|_| CommandError::invalid_argument(argument, "must be a valid UUID"))
}

fn parse_lane(argument: &str, raw: &str) -> CommandResult<PlanningLane> {
    PlanningLane::try_from(raw).map_err(|_| {
        CommandError::invalid_argument(argument, "must be backlog, this_week, or today")
    })
}

fn map_reorder_error(error: BoardTaskMutationError) -> CommandError {
    match error {
        BoardTaskMutationError::ScheduledTask(_) | BoardTaskMutationError::ScheduledAnchor(_) => {
            CommandError::new("TASK_REORDER_NOT_ALLOWED", error.to_string())
        }
        BoardTaskMutationError::ExpectedListMismatch { .. }
        | BoardTaskMutationError::ExpectedLaneMismatch { .. }
        | BoardTaskMutationError::InvalidAnchor(_)
        | BoardTaskMutationError::Identity(TaskIdentityError::ReorderSetMismatch)
        | BoardTaskMutationError::Identity(TaskIdentityError::DuplicateReorderId) => {
            CommandError::new("TASK_REORDER_STALE", error.to_string())
        }
        _ => CommandError::new("TASK_REORDER_FAILED", error.to_string()),
    }
}

fn map_move_error(error: BoardTaskMutationError) -> CommandError {
    match error {
        BoardTaskMutationError::ScheduledTask(_) => {
            CommandError::new("TASK_MOVE_NOT_ALLOWED", error.to_string())
        }
        BoardTaskMutationError::ExpectedListMismatch { .. }
        | BoardTaskMutationError::InvalidAnchor(_)
        | BoardTaskMutationError::Identity(TaskIdentityError::ReorderSetMismatch)
        | BoardTaskMutationError::ExpectedLaneMismatch { .. } => {
            CommandError::new("TASK_MOVE_STALE", error.to_string())
        }
        _ => CommandError::new("TASK_MOVE_FAILED", error.to_string()),
    }
}

#[tauri::command(rename_all = "camelCase")]
pub fn reorder_list_board_task(
    app_handle: tauri::AppHandle,
    task_id: String,
    list_id: String,
    source_lane: String,
    before_task_id: Option<String>,
    expected_order: OrderVersion,
) -> CommandResult<()> {
    let task_id = parse_id("taskId", &task_id)?;
    let list_id = parse_list_id("listId", &list_id)?;
    let source_lane = parse_lane("sourceLane", &source_lane)?;
    let before_task_id = before_task_id
        .as_deref()
        .map(|value| parse_id("beforeTaskId", value))
        .transpose()?;
    let mut connection = app_database(&app_handle)?;
    reorder_unscheduled_task_before(
        &mut connection,
        task_id,
        list_id,
        source_lane,
        before_task_id,
        &expected_order,
        &chrono::Utc::now().to_rfc3339(),
    )
    .map(|_| ())
    .map_err(map_reorder_error)
}

#[tauri::command(rename_all = "camelCase")]
pub fn move_list_board_task(
    app_handle: tauri::AppHandle,
    task_id: String,
    list_id: String,
    source_lane: String,
    target_lane: String,
    before_task_id: Option<String>,
    expected_order: OrderVersion,
) -> CommandResult<()> {
    let task_id = parse_id("taskId", &task_id)?;
    let list_id = parse_list_id("listId", &list_id)?;
    let source_lane = parse_lane("sourceLane", &source_lane)?;
    let target_lane = parse_lane("targetLane", &target_lane)?;
    let before_task_id = before_task_id
        .as_deref()
        .map(|value| parse_id("beforeTaskId", value))
        .transpose()?;
    let mut connection = app_database(&app_handle)?;
    move_unscheduled_task_to_lane(
        &mut connection,
        task_id,
        list_id,
        source_lane,
        target_lane,
        before_task_id,
        &expected_order,
        &chrono::Utc::now().to_rfc3339(),
    )
    .map(|_| ())
    .map_err(map_move_error)
}

#[tauri::command(rename_all = "camelCase")]
pub fn change_list_board_task(
    app_handle: tauri::AppHandle,
    task_id: String,
    expected_list_id: String,
    target_list_id: String,
) -> CommandResult<()> {
    let task_id = parse_id("taskId", &task_id)?;
    let expected_list_id = parse_list_id("expectedListId", &expected_list_id)?;
    let target_list_id = parse_list_id("targetListId", &target_list_id)?;
    let mut connection = app_database(&app_handle)?;
    change_board_task_list(
        &mut connection,
        task_id,
        expected_list_id,
        target_list_id,
        &chrono::Utc::now().to_rfc3339(),
    )
    .map(|_| ())
    .map_err(|error| match error {
        BoardTaskMutationError::ExpectedListMismatch { .. } => {
            CommandError::new("TASK_CHANGE_LIST_STALE", error.to_string())
        }
        BoardTaskMutationError::Task(TaskStoreError::ActiveSession(_)) => {
            CommandError::new("TASK_CHANGE_LIST_LIVE", error.to_string())
        }
        BoardTaskMutationError::Task(TaskStoreError::CompletedTask(_))
        | BoardTaskMutationError::Task(TaskStoreError::ArchivedTask(_))
        | BoardTaskMutationError::Task(TaskStoreError::ListArchived(_))
        | BoardTaskMutationError::Task(TaskStoreError::ListNotFound(_)) => {
            CommandError::new("TASK_CHANGE_LIST_NOT_ALLOWED", error.to_string())
        }
        _ => CommandError::new("TASK_CHANGE_LIST_FAILED", error.to_string()),
    })
}

#[tauri::command(rename_all = "camelCase")]
pub fn duplicate_list_board_task(
    app_handle: tauri::AppHandle,
    task_id: String,
    expected_list_id: String,
) -> CommandResult<String> {
    let task_id = parse_id("taskId", &task_id)?;
    let expected_list_id = parse_list_id("expectedListId", &expected_list_id)?;
    let mut connection = app_database(&app_handle)?;
    duplicate_board_task(
        &mut connection,
        task_id,
        expected_list_id,
        &chrono::Utc::now().to_rfc3339(),
    )
    .map(|task| task.id.to_string())
    .map_err(|error| match error {
        BoardTaskMutationError::ExpectedListMismatch { .. } => {
            CommandError::new("TASK_DUPLICATE_STALE", error.to_string())
        }
        BoardTaskMutationError::Task(TaskStoreError::ActiveSession(_))
        | BoardTaskMutationError::Identity(TaskIdentityError::Task(
            TaskStoreError::ActiveSession(_),
        )) => CommandError::new("TASK_DUPLICATE_LIVE", error.to_string()),
        BoardTaskMutationError::Identity(TaskIdentityError::SourceArchived(_))
        | BoardTaskMutationError::Identity(TaskIdentityError::ListArchived(_))
        | BoardTaskMutationError::Identity(TaskIdentityError::ListNotFound(_)) => {
            CommandError::new("TASK_DUPLICATE_NOT_ALLOWED", error.to_string())
        }
        _ => CommandError::new("TASK_DUPLICATE_FAILED", error.to_string()),
    })
}

#[tauri::command(rename_all = "camelCase")]
pub fn complete_list_board_task(
    app_handle: tauri::AppHandle,
    task_id: String,
    list_id: String,
) -> CommandResult<()> {
    let task_id = parse_id("taskId", &task_id)?;
    let list_id = parse_list_id("listId", &list_id)?;
    let mut connection = app_database(&app_handle)?;
    complete_board_task(
        &mut connection,
        task_id,
        list_id,
        &chrono::Utc::now().to_rfc3339(),
    )
    .map(|_| ())
    .map_err(|error| match error {
        BoardTaskMutationError::ExpectedListMismatch { .. } => {
            CommandError::new("TASK_COMPLETE_STALE", error.to_string())
        }
        _ => CommandError::new("TASK_COMPLETE_FAILED", error.to_string()),
    })
}

#[tauri::command(rename_all = "camelCase")]
pub fn permanently_delete_list_board_task(
    app_handle: tauri::AppHandle,
    task_id: String,
    list_id: String,
) -> CommandResult<()> {
    let task_id = parse_id("taskId", &task_id)?;
    let list_id = parse_list_id("listId", &list_id)?;
    let mut connection = app_database(&app_handle)?;
    permanently_delete_board_task(
        &mut connection,
        task_id,
        list_id,
        &chrono::Utc::now().to_rfc3339(),
    )
    .map_err(|error| match error {
        BoardTaskMutationError::ExpectedListMismatch { .. } => {
            CommandError::new("TASK_DELETE_STALE", error.to_string())
        }
        BoardTaskMutationError::Task(TaskStoreError::ActiveSession(_)) => {
            CommandError::new("TASK_DELETE_LIVE", error.to_string())
        }
        _ => CommandError::new("TASK_DELETE_FAILED", error.to_string()),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::lists::NewListInput;
    use crate::domain::tasks::NewTaskInput;
    use crate::persistence::lists::create_list;
    use crate::persistence::run_migrations;
    use crate::persistence::tasks::create_task;
    use std::collections::HashSet;

    const T0: &str = "2026-09-08T12:00:00Z";
    const T1: &str = "2026-09-08T12:01:00Z";

    fn setup() -> Connection {
        let mut conn = Connection::open_in_memory().expect("open in-memory database");
        run_migrations(&mut conn).expect("run migrations");
        conn
    }

    fn list(conn: &mut Connection) -> ListId {
        create_list(
            conn,
            NewListInput {
                title: "Work".to_owned(),
                color: None,
                icon_asset: None,
            },
            T0,
        )
        .expect("create list")
        .id
    }

    fn task(conn: &mut Connection, list_id: ListId, title: &str, lane: PlanningLane) -> TaskRecord {
        create_task(
            conn,
            NewTaskInput {
                list_id,
                title: title.to_owned(),
                manual_lane: lane,
                est_seconds: None,
            },
            T0,
        )
        .expect("create task")
    }

    fn ids(tasks: &[TaskRecord]) -> Vec<TaskId> {
        tasks.iter().map(|task| task.id).collect()
    }

    #[test]
    fn change_list_preserves_identity_schedule_recurrence_and_session_history() {
        let mut conn = setup();
        let source_list = list(&mut conn);
        let target_list = list(&mut conn);
        let moving = task(&mut conn, source_list, "Move me", PlanningLane::Today);
        let stay = task(&mut conn, source_list, "Stay", PlanningLane::Today);
        let target = task(&mut conn, target_list, "Target", PlanningLane::Today);
        conn.execute(
            "UPDATE tasks
             SET schedule_kind = 'date_only',
                 scheduled_local_date = '2026-09-10',
                 recurrence_parent_task_id = ?2
             WHERE id = ?1",
            rusqlite::params![moving.id.to_string(), stay.id.to_string()],
        )
        .expect("configure move metadata");
        let session_id = crate::domain::ids::SessionId::generate();
        conn.execute(
            "INSERT INTO sessions (
                id, task_id, kind, started_at, ended_at, duration_seconds, source, created_at, updated_at
             ) VALUES (?1, ?2, 'work', ?3, ?3, 90, 'focus', ?3, ?3)",
            rusqlite::params![session_id.to_string(), moving.id.to_string(), T0],
        )
        .expect("insert closed source session");

        let moved = change_board_task_list(&mut conn, moving.id, source_list, target_list, T1)
            .expect("change task list");

        assert_eq!(moved.id, moving.id);
        assert_eq!(moved.list_id, target_list);
        assert_eq!(moved.manual_lane, PlanningLane::Today);
        assert_eq!(moved.schedule_kind, ScheduleKind::DateOnly);
        assert_eq!(moved.scheduled_local_date.as_deref(), Some("2026-09-10"));
        assert_eq!(moved.recurrence_parent_task_id, Some(stay.id));
        assert_eq!(
            ids(
                &active_tasks_in_bucket(&conn, source_list, PlanningLane::Today)
                    .expect("load compacted source")
            ),
            vec![stay.id]
        );
        assert_eq!(
            ids(
                &active_tasks_in_bucket(&conn, target_list, PlanningLane::Today)
                    .expect("load appended target")
            ),
            vec![target.id, moving.id]
        );
        let history_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sessions WHERE task_id = ?1",
                [moving.id.to_string()],
                |row| row.get(0),
            )
            .expect("count preserved session history");
        assert_eq!(history_count, 1);
        let total_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM tasks", [], |row| row.get(0))
            .expect("count tasks after list move");
        assert_eq!(total_count, 3);
    }

    #[test]
    fn change_list_and_duplicate_reject_stale_or_live_source_without_writing() {
        let mut conn = setup();
        let source_list = list(&mut conn);
        let target_list = list(&mut conn);
        let source = task(&mut conn, source_list, "Source", PlanningLane::Today);
        let task_count_before: i64 = conn
            .query_row("SELECT COUNT(*) FROM tasks", [], |row| row.get(0))
            .expect("count initial tasks");

        let stale = change_board_task_list(&mut conn, source.id, target_list, target_list, T1);
        assert!(matches!(
            stale,
            Err(BoardTaskMutationError::ExpectedListMismatch { .. })
        ));
        assert_eq!(
            get_task(&conn, source.id)
                .expect("reload stale source")
                .list_id,
            source_list
        );

        let open_session = crate::domain::ids::SessionId::generate();
        conn.execute(
            "INSERT INTO sessions (
                id, task_id, kind, started_at, ended_at, duration_seconds, source, created_at, updated_at
             ) VALUES (?1, ?2, 'work', ?3, NULL, 0, 'focus', ?3, ?3)",
            rusqlite::params![open_session.to_string(), source.id.to_string(), T0],
        )
        .expect("insert live session");

        assert!(matches!(
            change_board_task_list(
                &mut conn,
                source.id,
                source_list,
                target_list,
                T1,
            ),
            Err(BoardTaskMutationError::Task(TaskStoreError::ActiveSession(id))) if id == source.id
        ));
        assert!(matches!(
            duplicate_board_task(&mut conn, source.id, source_list, T1),
            Err(BoardTaskMutationError::Task(TaskStoreError::ActiveSession(id))) if id == source.id
        ));
        assert_eq!(
            get_task(&conn, source.id)
                .expect("reload live source")
                .list_id,
            source_list
        );
        let task_count_after: i64 = conn
            .query_row("SELECT COUNT(*) FROM tasks", [], |row| row.get(0))
            .expect("count tasks after live rejection");
        assert_eq!(task_count_after, task_count_before);
    }

    #[test]
    fn board_duplicate_creates_exactly_one_independent_identity() {
        let mut conn = setup();
        let list_id = list(&mut conn);
        let parent = task(&mut conn, list_id, "Parent", PlanningLane::Backlog);
        let source = task(&mut conn, list_id, "Source", PlanningLane::Backlog);
        conn.execute(
            "UPDATE tasks
             SET manual_time_adjustment_seconds = 120,
                 recurrence_parent_task_id = ?2
             WHERE id = ?1",
            rusqlite::params![source.id.to_string(), parent.id.to_string()],
        )
        .expect("configure source history marker");

        let duplicate =
            duplicate_board_task(&mut conn, source.id, list_id, T1).expect("duplicate board task");

        assert_ne!(duplicate.id, source.id);
        assert_eq!(duplicate.list_id, source.list_id);
        assert_eq!(duplicate.manual_lane, source.manual_lane);
        assert_eq!(duplicate.title, source.title);
        assert_eq!(duplicate.manual_time_adjustment_seconds, 0);
        assert!(duplicate.completed_at.is_none());
        assert!(duplicate.archived_at.is_none());
        assert!(duplicate.recurrence_rule_id.is_none());
        assert!(duplicate.recurrence_parent_task_id.is_none());
        let count: i64 = conn
            .query_row("SELECT COUNT(*) FROM tasks", [], |row| row.get(0))
            .expect("count duplicated tasks");
        assert_eq!(count, 3);
    }

    #[test]
    fn board_completion_and_confirmed_delete_validate_owning_list() {
        let mut conn = setup();
        let list_id = list(&mut conn);
        let other_list = list(&mut conn);
        let task = task(&mut conn, list_id, "Task", PlanningLane::Today);

        assert!(matches!(
            complete_board_task(&mut conn, task.id, other_list, T1),
            Err(BoardTaskMutationError::ExpectedListMismatch { .. })
        ));
        let completed =
            complete_board_task(&mut conn, task.id, list_id, T1).expect("complete board task");
        assert!(completed.completed_at.is_some());

        assert!(matches!(
            permanently_delete_board_task(&mut conn, task.id, other_list, T1),
            Err(BoardTaskMutationError::ExpectedListMismatch { .. })
        ));
        permanently_delete_board_task(&mut conn, task.id, list_id, T1).expect("delete board task");
        assert!(matches!(
            get_task(&conn, task.id),
            Err(TaskStoreError::NotFound(_))
        ));
    }

    #[test]
    fn filtered_reorder_validates_hidden_rows_and_keeps_unmoved_order() {
        let mut conn = setup();
        let list_id = list(&mut conn);
        let lane = PlanningLane::Today;
        let a = task(&mut conn, list_id, "A", lane);
        let b = task(&mut conn, list_id, "Hidden", lane);
        let c = task(&mut conn, list_id, "C", lane);
        let version = snapshot_order(&conn, list_id);
        let rows = reorder_unscheduled_task_before(
            &mut conn,
            c.id,
            list_id,
            lane,
            Some(a.id),
            &version,
            T1,
        )
        .unwrap();
        assert_eq!(ids(&rows), vec![c.id, a.id, b.id]);
        assert!(move_unscheduled_task_to_lane(
            &mut conn,
            a.id,
            list_id,
            lane,
            PlanningLane::Backlog,
            None,
            &version,
            T1,
        )
        .is_err());
        let next = snapshot_order(&conn, list_id);
        conn.execute(
            "UPDATE tasks SET updated_at='2026-10-19T13:02:01Z' WHERE id=?1",
            [b.id.to_string()],
        )
        .unwrap();
        assert!(reorder_unscheduled_task_before(
            &mut conn,
            a.id,
            list_id,
            lane,
            Some(c.id),
            &next,
            T1,
        )
        .is_err());
        assert_eq!(
            ids(&active_tasks_in_bucket(&conn, list_id, lane).unwrap()),
            vec![c.id, a.id, b.id]
        );
    }

    fn snapshot_order(conn: &Connection, list_id: ListId) -> OrderVersion {
        crate::list_board::load_at(conn, Some(list_id), T1.parse().unwrap(), "UTC")
            .unwrap()
            .order_version
    }

    #[test]
    fn same_lane_reorder_uses_exact_set_and_keeps_scheduled_rows_singular() {
        let mut conn = setup();
        let list_id = list(&mut conn);
        let first = task(&mut conn, list_id, "First", PlanningLane::Backlog);
        let scheduled = task(&mut conn, list_id, "Scheduled", PlanningLane::Backlog);
        let last = task(&mut conn, list_id, "Last", PlanningLane::Backlog);
        conn.execute(
            "UPDATE tasks SET schedule_kind = 'date_only', scheduled_local_date = '2026-09-10' WHERE id = ?1",
            [scheduled.id.to_string()],
        )
        .expect("schedule fixture task");
        let expected: HashSet<TaskId> = [first.id, scheduled.id, last.id].into_iter().collect();

        let version = snapshot_order(&conn, list_id);
        let reordered = reorder_unscheduled_task_before(
            &mut conn,
            last.id,
            list_id,
            PlanningLane::Backlog,
            Some(first.id),
            &version,
            T1,
        )
        .expect("reorder unscheduled task");
        assert_eq!(ids(&reordered), vec![last.id, first.id, scheduled.id]);
        assert_eq!(
            reordered.iter().map(|task| task.id).collect::<HashSet<_>>(),
            expected
        );
        let persisted_schedule = get_task(&conn, scheduled.id).expect("reload scheduled task");
        assert_eq!(persisted_schedule.schedule_kind, ScheduleKind::DateOnly);
        assert_eq!(
            persisted_schedule.scheduled_local_date.as_deref(),
            Some("2026-09-10")
        );
    }

    #[test]
    fn manual_do_date_can_be_reordered_without_changing_the_date() {
        let mut conn = setup();
        let list_id = list(&mut conn);
        let first = task(&mut conn, list_id, "First", PlanningLane::Today);
        let last = task(&mut conn, list_id, "Last", PlanningLane::Today);
        conn.execute(
            "UPDATE tasks SET schedule_kind='date_only', scheduled_local_date='2026-09-12',
            auto_move_do_date=0",
            [],
        )
        .unwrap();
        let version = snapshot_order(&conn, list_id);
        let rows = reorder_unscheduled_task_before(
            &mut conn,
            last.id,
            list_id,
            PlanningLane::Today,
            Some(first.id),
            &version,
            T1,
        )
        .unwrap();
        assert_eq!(ids(&rows), vec![last.id, first.id]);
        assert_eq!(rows[0].scheduled_local_date.as_deref(), Some("2026-09-12"));
    }

    #[test]
    fn scheduled_task_manual_reorder_is_rejected_without_position_write() {
        let mut conn = setup();
        let list_id = list(&mut conn);
        let first = task(&mut conn, list_id, "First", PlanningLane::Today);
        let scheduled = task(&mut conn, list_id, "Scheduled", PlanningLane::Today);
        conn.execute(
            "UPDATE tasks SET schedule_kind = 'date_only', scheduled_local_date = '2026-09-09' WHERE id = ?1",
            [scheduled.id.to_string()],
        )
        .expect("schedule fixture task");
        let before = ids(&active_tasks_in_bucket(&conn, list_id, PlanningLane::Today)
            .expect("load bucket before rejected reorder"));

        let version = snapshot_order(&conn, list_id);
        let result = reorder_unscheduled_task_before(
            &mut conn,
            scheduled.id,
            list_id,
            PlanningLane::Today,
            Some(first.id),
            &version,
            T1,
        );
        assert!(
            matches!(result, Err(BoardTaskMutationError::ScheduledTask(id)) if id == scheduled.id)
        );
        assert_eq!(
            ids(&active_tasks_in_bucket(&conn, list_id, PlanningLane::Today)
                .expect("load bucket after rejected reorder")),
            before
        );
    }

    #[test]
    fn cross_lane_move_inserts_before_anchor_atomically_and_preserves_identity_set() {
        let mut conn = setup();
        let list_id = list(&mut conn);
        let moving = task(&mut conn, list_id, "Move me", PlanningLane::Backlog);
        let stay = task(&mut conn, list_id, "Stay", PlanningLane::Backlog);
        let first = task(&mut conn, list_id, "First", PlanningLane::Today);
        let last = task(&mut conn, list_id, "Last", PlanningLane::Today);
        let expected: HashSet<TaskId> = [moving.id, stay.id, first.id, last.id]
            .into_iter()
            .collect();

        let version = snapshot_order(&conn, list_id);
        let moved = move_unscheduled_task_to_lane(
            &mut conn,
            moving.id,
            list_id,
            PlanningLane::Backlog,
            PlanningLane::Today,
            Some(last.id),
            &version,
            T1,
        )
        .expect("move task to selected Today position");
        assert_eq!(moved.id, moving.id);
        assert_eq!(moved.manual_lane, PlanningLane::Today);
        assert_eq!(
            ids(
                &active_tasks_in_bucket(&conn, list_id, PlanningLane::Backlog)
                    .expect("load compacted source")
            ),
            vec![stay.id]
        );
        assert_eq!(
            ids(&active_tasks_in_bucket(&conn, list_id, PlanningLane::Today)
                .expect("load positioned target")),
            vec![first.id, moving.id, last.id]
        );
        let stored: HashSet<TaskId> = [moving.id, stay.id, first.id, last.id]
            .into_iter()
            .map(|id| get_task(&conn, id).expect("reload task").id)
            .collect();
        assert_eq!(stored, expected);
    }

    #[test]
    fn stale_source_lane_and_wrong_anchor_fail_without_mutation() {
        let mut conn = setup();
        let list_id = list(&mut conn);
        let first = task(&mut conn, list_id, "First", PlanningLane::Backlog);
        let second = task(&mut conn, list_id, "Second", PlanningLane::Backlog);
        let other_lane = task(&mut conn, list_id, "Today", PlanningLane::Today);
        let original = ids(
            &active_tasks_in_bucket(&conn, list_id, PlanningLane::Backlog)
                .expect("load original backlog"),
        );

        let version = snapshot_order(&conn, list_id);
        let stale = move_unscheduled_task_to_lane(
            &mut conn,
            first.id,
            list_id,
            PlanningLane::Today,
            PlanningLane::ThisWeek,
            None,
            &version,
            T1,
        );
        assert!(matches!(
            stale,
            Err(BoardTaskMutationError::ExpectedLaneMismatch { .. })
        ));

        let version = snapshot_order(&conn, list_id);
        let wrong_anchor = reorder_unscheduled_task_before(
            &mut conn,
            second.id,
            list_id,
            PlanningLane::Backlog,
            Some(other_lane.id),
            &version,
            T1,
        );
        assert!(matches!(
            wrong_anchor,
            Err(BoardTaskMutationError::InvalidAnchor(id)) if id == other_lane.id
        ));
        assert_eq!(
            ids(
                &active_tasks_in_bucket(&conn, list_id, PlanningLane::Backlog)
                    .expect("load backlog after rejected mutations")
            ),
            original
        );
    }
}
