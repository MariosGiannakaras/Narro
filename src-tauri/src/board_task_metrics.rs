use crate::domain::ids::{ListId, TaskId};
use crate::error::{CommandError, CommandResult};
use crate::persistence;
use crate::persistence::task_estimate_edit::{
    update_non_live_task_estimate_if_expected, TaskEstimateEditError,
};
use crate::persistence::task_metadata::TaskMetadataError;
use crate::persistence::task_time_taken_edit::{
    set_non_live_task_time_taken_with_undo, TaskTimeTakenEditError,
};
use crate::persistence::tasks::TaskStoreError;
use crate::title_draft_registry::{MetricDraftRegistry, MetricField, TitleDraft, TitleDraftSlot};
use rusqlite::Connection;
use serde::Serialize;
use std::path::PathBuf;
use tauri::Manager;

pub(crate) fn metric_draft_value(seconds: Option<u64>) -> String {
    seconds
        .map(|s| format!("{}:{:02}:{:02}", s / 3600, (s % 3600) / 60, s % 60))
        .unwrap_or_default()
}

// Same grammar as metricDurationInput.ts; incomplete text may be staged,
// but only the exact semantically equivalent valid duration may be committed.
fn parse_draft_value(raw: &str, field: MetricField) -> Option<Option<u32>> {
    let raw = raw.trim();
    if raw.is_empty() && field == MetricField::Estimate {
        return Some(None);
    }
    let parts: Vec<_> = raw.split(':').collect();
    if !(parts.len() == 2 || parts.len() == 3)
        || parts[0].is_empty()
        || !parts.iter().all(|p| p.bytes().all(|b| b.is_ascii_digit()))
        || parts[1..].iter().any(|p| p.len() != 2)
    {
        return None;
    }
    let hours = parts[0].parse::<u64>().ok()?;
    let minutes = parts[1].parse::<u64>().ok()?;
    let seconds = if parts.len() == 3 {
        parts[2].parse::<u64>().ok()?
    } else {
        0
    };
    if minutes > 59 || seconds > 59 {
        return None;
    }
    let total = hours
        .checked_mul(3600)?
        .checked_add(minutes * 60)?
        .checked_add(seconds)?;
    let total = u32::try_from(total).ok()?;
    if field == MetricField::Estimate && total == 0 {
        return None;
    }
    Some(Some(total))
}

pub(crate) fn commit_metric_draft<T>(
    drafts: &MetricDraftRegistry,
    task_id: TaskId,
    field: MetricField,
    revision: Option<&str>,
    expected: Option<u64>,
    next: Option<u32>,
    operation: impl FnOnce() -> CommandResult<T>,
) -> CommandResult<T> {
    let base = metric_draft_value(expected);
    drafts.commit_matching(
        (task_id, field),
        revision,
        |draft| draft.base == base && parse_draft_value(&draft.text, field) == Some(next),
        operation,
    )
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MetricDraftSnapshot {
    task_id: String,
    list_id: String,
    metric: MetricField,
    saved_title: String,
    slot: TitleDraftSlot,
}

fn saved_metric(
    connection: &Connection,
    task_id: TaskId,
    list_id: ListId,
    metric: MetricField,
) -> CommandResult<String> {
    let task = crate::persistence::tasks::get_task(connection, task_id)
        .map_err(|error| CommandError::new("TASK_METRIC_EDIT_STALE", error.to_string()))?;
    let list = crate::persistence::lists::get_list(connection, list_id)
        .map_err(|error| CommandError::new("TASK_METRIC_EDIT_STALE", error.to_string()))?;
    if task.list_id != list_id || task.archived_at.is_some() || list.archived_at.is_some() {
        return Err(CommandError::new(
            "TASK_METRIC_EDIT_STALE",
            "Task or list is no longer editable.",
        ));
    }
    let seconds = match metric {
        MetricField::Estimate => task.est_seconds.map(u64::from),
        MetricField::TimeTaken => Some(
            crate::persistence::task_metadata::task_time_taken_seconds(connection, task_id)
                .map_err(|error| CommandError::new("TASK_METRIC_EDIT_FAILED", error.to_string()))?,
        ),
    };
    Ok(metric_draft_value(seconds))
}

#[tauri::command(rename_all = "camelCase")]
pub fn get_metric_draft(
    app_handle: tauri::AppHandle,
    drafts: tauri::State<'_, MetricDraftRegistry>,
    task_id: String,
    list_id: String,
    metric: MetricField,
) -> CommandResult<MetricDraftSnapshot> {
    let task_id = parse_task_id("taskId", &task_id)?;
    let list_id = parse_list_id("listId", &list_id)?;
    let connection = app_database(&app_handle)?;
    drafts.read_with((task_id, metric), |slot| {
        let saved_title = saved_metric(&connection, task_id, list_id, metric)?;
        Ok(MetricDraftSnapshot {
            task_id: task_id.to_string(),
            list_id: list_id.to_string(),
            metric,
            saved_title,
            slot,
        })
    })
}

#[tauri::command(rename_all = "camelCase")]
pub fn replace_metric_draft(
    app_handle: tauri::AppHandle,
    drafts: tauri::State<'_, MetricDraftRegistry>,
    task_id: String,
    list_id: String,
    metric: MetricField,
    expected_revision: Option<String>,
    draft: Option<TitleDraft>,
) -> CommandResult<TitleDraftSlot> {
    let task_id = parse_task_id("taskId", &task_id)?;
    let list_id = parse_list_id("listId", &list_id)?;
    let connection = app_database(&app_handle)?;
    saved_metric(&connection, task_id, list_id, metric)?;
    drafts.replace((task_id, metric), expected_revision.as_deref(), draft)
}

fn app_database(app_handle: &tauri::AppHandle) -> CommandResult<Connection> {
    let app_dir: PathBuf = app_handle.path().app_data_dir().map_err(|error| {
        CommandError::new(
            "TASK_METRIC_EDIT_FAILED",
            format!("failed to resolve Narro app-data directory for task metric editing: {error}"),
        )
    })?;
    let connection = Connection::open(app_dir.join("narro.db")).map_err(|error| {
        CommandError::new(
            "TASK_METRIC_EDIT_FAILED",
            format!("failed to open the Narro database for task metric editing: {error}"),
        )
    })?;
    persistence::configure_connection(&connection).map_err(|error| {
        CommandError::new(
            "TASK_METRIC_EDIT_FAILED",
            format!("failed to configure the Narro database for task metric editing: {error}"),
        )
    })?;
    Ok(connection)
}

fn parse_list_id(argument: &str, raw: &str) -> CommandResult<ListId> {
    ListId::parse_str(raw)
        .map_err(|_| CommandError::invalid_argument(argument, "must be a valid UUID"))
}

fn parse_task_id(argument: &str, raw: &str) -> CommandResult<TaskId> {
    TaskId::parse_str(raw)
        .map_err(|_| CommandError::invalid_argument(argument, "must be a valid UUID"))
}

fn parse_expected_total(raw: &str) -> CommandResult<u64> {
    raw.parse::<u64>().map_err(|_| {
        CommandError::invalid_argument(
            "expectedTotalSeconds",
            "must be a non-negative whole-second decimal string",
        )
    })
}

fn map_estimate_error(error: TaskEstimateEditError) -> CommandError {
    match error {
        TaskEstimateEditError::Task(TaskStoreError::InvalidEstimate) => {
            CommandError::invalid_argument("estSeconds", "must be greater than zero when provided")
        }
        TaskEstimateEditError::ExpectedListMismatch { .. }
        | TaskEstimateEditError::ExpectedEstimateMismatch(_)
        | TaskEstimateEditError::StaleWrite(_)
        | TaskEstimateEditError::Task(TaskStoreError::NotFound(_))
        | TaskEstimateEditError::Task(TaskStoreError::ListNotFound(_))
        | TaskEstimateEditError::Task(TaskStoreError::ListArchived(_)) => {
            CommandError::new("TASK_ESTIMATE_EDIT_STALE", error.to_string())
        }
        TaskEstimateEditError::LiveTaskRequiresRuntimeBoundary(_) => {
            CommandError::new("TASK_ESTIMATE_EDIT_LIVE", error.to_string())
        }
        TaskEstimateEditError::Task(TaskStoreError::ArchivedTask(_)) => {
            CommandError::new("TASK_ESTIMATE_EDIT_NOT_ALLOWED", error.to_string())
        }
        _ => CommandError::new("TASK_ESTIMATE_EDIT_FAILED", error.to_string()),
    }
}

fn map_time_taken_error(error: TaskTimeTakenEditError) -> CommandError {
    match error {
        TaskTimeTakenEditError::ExpectedListMismatch { .. }
        | TaskTimeTakenEditError::ExpectedTimeTakenMismatch { .. }
        | TaskTimeTakenEditError::Task(TaskStoreError::NotFound(_))
        | TaskTimeTakenEditError::Task(TaskStoreError::ListNotFound(_))
        | TaskTimeTakenEditError::Task(TaskStoreError::ListArchived(_)) => {
            CommandError::new("TASK_TIME_TAKEN_EDIT_STALE", error.to_string())
        }
        TaskTimeTakenEditError::LiveTaskRequiresRuntimeBoundary(_) => {
            CommandError::new("TASK_TIME_TAKEN_EDIT_LIVE", error.to_string())
        }
        TaskTimeTakenEditError::Metadata(TaskMetadataError::ArchivedTask(_))
        | TaskTimeTakenEditError::Metadata(TaskMetadataError::ArchivedList(_))
        | TaskTimeTakenEditError::Task(TaskStoreError::ArchivedTask(_)) => {
            CommandError::new("TASK_TIME_TAKEN_EDIT_NOT_ALLOWED", error.to_string())
        }
        _ => CommandError::new("TASK_TIME_TAKEN_EDIT_FAILED", error.to_string()),
    }
}

#[tauri::command(rename_all = "camelCase")]
pub fn update_list_board_task_estimate(
    app_handle: tauri::AppHandle,
    drafts: tauri::State<'_, MetricDraftRegistry>,
    task_id: String,
    list_id: String,
    expected_est_seconds: Option<u32>,
    est_seconds: Option<u32>,
    draft_revision: Option<String>,
) -> CommandResult<()> {
    let task_id = parse_task_id("taskId", &task_id)?;
    let list_id = parse_list_id("listId", &list_id)?;
    if est_seconds == Some(0) {
        return Err(CommandError::invalid_argument(
            "estSeconds",
            "must be greater than zero when provided",
        ));
    }
    let mut connection = app_database(&app_handle)?;
    commit_metric_draft(
        &drafts,
        task_id,
        MetricField::Estimate,
        draft_revision.as_deref(),
        expected_est_seconds.map(u64::from),
        est_seconds,
        || {
            update_non_live_task_estimate_if_expected(
                &mut connection,
                task_id,
                list_id,
                expected_est_seconds,
                est_seconds,
                &chrono::Utc::now().to_rfc3339(),
            )
            .map(|_| ())
            .map_err(map_estimate_error)
        },
    )
}

#[tauri::command(rename_all = "camelCase")]
pub fn update_list_board_task_time_taken(
    app_handle: tauri::AppHandle,
    drafts: tauri::State<'_, MetricDraftRegistry>,
    task_id: String,
    list_id: String,
    expected_total_seconds: String,
    total_seconds: u32,
    draft_revision: Option<String>,
) -> CommandResult<()> {
    let task_id = parse_task_id("taskId", &task_id)?;
    let list_id = parse_list_id("listId", &list_id)?;
    let expected_total_seconds = parse_expected_total(&expected_total_seconds)?;
    let mut connection = app_database(&app_handle)?;
    commit_metric_draft(
        &drafts,
        task_id,
        MetricField::TimeTaken,
        draft_revision.as_deref(),
        Some(expected_total_seconds),
        Some(total_seconds),
        || {
            crate::report_commands::with_adjustment_undo(&app_handle, || {
                set_non_live_task_time_taken_with_undo(
                    &mut connection,
                    task_id,
                    list_id,
                    expected_total_seconds,
                    total_seconds,
                    &chrono::Utc::now().to_rfc3339(),
                )
                .map(|(_, _, receipt)| ((), receipt))
                .map_err(map_time_taken_error)
            })
        },
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn metric_drafts_match_semantics_and_retire_only_the_committed_field() {
        let drafts = MetricDraftRegistry::default();
        let id = TaskId::generate();
        let est = drafts
            .replace(
                (id, MetricField::Estimate),
                None,
                Some(TitleDraft {
                    base: "1:00:00".into(),
                    text: "0:25".into(),
                }),
            )
            .unwrap();
        let taken = drafts
            .replace(
                (id, MetricField::TimeTaken),
                None,
                Some(TitleDraft {
                    base: "0:00:00".into(),
                    text: "unfinished".into(),
                }),
            )
            .unwrap();
        assert!(commit_metric_draft(
            &drafts,
            id,
            MetricField::Estimate,
            est.revision.as_deref(),
            Some(3600),
            Some(1501),
            || -> CommandResult<()> { panic!("wrong submitted value") }
        )
        .is_err());
        assert!(commit_metric_draft(
            &drafts,
            id,
            MetricField::TimeTaken,
            taken.revision.as_deref(),
            Some(0),
            Some(0),
            || -> CommandResult<()> { panic!("invalid draft") }
        )
        .is_err());
        commit_metric_draft(
            &drafts,
            id,
            MetricField::Estimate,
            est.revision.as_deref(),
            Some(3600),
            Some(1500),
            || Ok(()),
        )
        .unwrap();
        assert!(drafts
            .read((id, MetricField::Estimate))
            .unwrap()
            .draft
            .is_none());
        assert_eq!(drafts.read((id, MetricField::TimeTaken)).unwrap(), taken);
        assert!(drafts
            .replace((id, MetricField::Estimate), est.revision.as_deref(), None)
            .is_err());
        assert_eq!(parse_draft_value("", MetricField::Estimate), Some(None));
        assert_eq!(
            parse_draft_value("0:00", MetricField::TimeTaken),
            Some(Some(0))
        );
        assert_eq!(parse_draft_value("0:00", MetricField::Estimate), None);
        assert_eq!(parse_draft_value("1:99", MetricField::Estimate), None);
    }

    #[test]
    fn expected_time_taken_parser_rejects_negative_fractional_and_non_numeric_values() {
        for value in ["-1", "1.5", "abc", ""] {
            let error = parse_expected_total(value).expect_err("invalid total must fail");
            assert_eq!(error.code, "INVALID_ARGUMENT");
        }
        assert_eq!(parse_expected_total("0").unwrap(), 0);
        assert_eq!(
            parse_expected_total("18446744073709551615").unwrap(),
            u64::MAX
        );
    }
}
