use crate::domain::ids::{ListId, SessionId, TaskId};
use crate::domain::sessions::{SessionKind, SessionRecord, SessionSource};
use crate::error::{CommandError, CommandResult};
use crate::persistence;
use crate::persistence::history_mutations::HistoryMutationError;
use crate::persistence::history_undo::{
    create_with_undo, delete_with_undo, edit_with_undo, move_with_undo, preview_history_move,
    split_with_undo, HistoryMovePreview, HistoryUndoError, HistoryUndoReceipt,
};
use crate::persistence::sessions::{recent_closed_focus_breaks, SessionStoreError};
use crate::reporting::{
    report_history_snapshot_scoped, report_overview_scoped, ReportClassification,
    ReportCompletedTaskRow, ReportCompletionTiming, ReportCompletionTimingKind,
    ReportDailySeriesPoint, ReportDoneTaskInsight, ReportHistorySnapshot, ReportOverview,
    ReportOverviewSummary, ReportProductiveSummary, ReportPunctualitySummary, ReportRange,
    ReportSessionRow, ReportTimeByListRow, ReportingError,
};
use crate::session_reporting::{
    load_sessions_report_scoped, load_task_sessions_detail, SessionsReportError,
    SessionsReportProjection, SessionsReportRow, SessionsReportSummary,
    TaskSessionsDetailProjection,
};
use rusqlite::Connection;
use serde::Serialize;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use tauri::{Emitter, Manager};

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportRangePayload {
    pub start_at: String,
    pub end_at: String,
    pub list_ids: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportSessionPayload {
    pub id: String,
    pub task_id: Option<String>,
    pub task_title: Option<String>,
    pub list_id: Option<String>,
    pub list_title: Option<String>,
    pub kind: SessionKind,
    pub source: SessionSource,
    pub started_at: String,
    pub ended_at: String,
    pub duration_seconds: String,
    pub updated_at: String,
    pub task_archived: bool,
    pub list_archived: bool,
}

/// Compact, read-only Focus Done history. A Break never has a Task Done identity.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FocusDoneBreakPayload {
    pub id: String,
    pub ended_at: String,
    pub duration_seconds: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportCompletedTaskPayload {
    pub task_id: String,
    pub list_id: String,
    pub task_title: String,
    pub list_title: String,
    pub est_seconds: Option<u32>,
    pub original_est_seconds: Option<u32>,
    pub original_est_state: String,
    pub completed_at: String,
    pub time_taken_seconds: String,
    pub task_archived: bool,
    pub list_archived: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportHistoryPayload {
    pub time_basis: ReportTimeBasisPayload,
    pub range: ReportRangePayload,
    pub sessions: Vec<ReportSessionPayload>,
    pub completed_tasks: Vec<ReportCompletedTaskPayload>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportTimeIntervalPayload {
    pub id: String,
    pub started_at: Option<String>,
    pub ended_at: Option<String>,
    pub elapsed_ms: Option<String>,
    pub credited_seconds: String,
    pub observed: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportTimeSessionPayload {
    pub session: ReportSessionPayload,
    pub original_source: String,
    pub legacy: bool,
    pub start_in_range: bool,
    pub unallocated_seconds: String,
    pub intervals: Vec<ReportTimeIntervalPayload>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportTimeAdjustmentPayload {
    pub id: String,
    pub task_id: String,
    pub list_id: String,
    pub delta_seconds: String,
    pub occurred_at: String,
    pub provenance: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportTimeBasisPayload {
    pub sessions: Vec<ReportTimeSessionPayload>,
    pub adjustments: Vec<ReportTimeAdjustmentPayload>,
}

impl From<crate::reporting::ReportTimeBasis> for ReportTimeBasisPayload {
    fn from(value: crate::reporting::ReportTimeBasis) -> Self {
        Self {
            sessions: value
                .sessions
                .into_iter()
                .map(|row| ReportTimeSessionPayload {
                    session: row.session.into(),
                    original_source: row.history.original_source,
                    legacy: row.history.legacy,
                    start_in_range: row.start_in_range,
                    unallocated_seconds: row.history.unallocated_seconds.to_string(),
                    intervals: row
                        .history
                        .intervals
                        .into_iter()
                        .map(|span| ReportTimeIntervalPayload {
                            id: span.id.to_string(),
                            started_at: span.started_at,
                            ended_at: span.ended_at,
                            elapsed_ms: span.elapsed_ms.map(|n| n.to_string()),
                            credited_seconds: span.credited_seconds.to_string(),
                            observed: span.observed,
                        })
                        .collect(),
                })
                .collect(),
            adjustments: value
                .adjustments
                .into_iter()
                .map(|row| ReportTimeAdjustmentPayload {
                    id: row.id.to_string(),
                    task_id: row.task_id.to_string(),
                    list_id: row.list_id.to_string(),
                    delta_seconds: row.delta_seconds,
                    occurred_at: row.occurred_at,
                    provenance: row.provenance,
                })
                .collect(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportOverviewSummaryPayload {
    pub total_work_days: String,
    pub total_tasks_done: String,
    pub average_tasks_per_work_day: Option<f64>,
    pub total_time_seconds: String,
    pub average_time_per_work_day_seconds: Option<f64>,
    pub average_time_per_task_seconds: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportDailySeriesPointPayload {
    pub local_date: String,
    pub period_credit: ReportPeriodCreditPayload,
    pub task_seconds: String,
    pub break_seconds: String,
    pub total_seconds: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportProductiveSummaryPayload {
    pub local_hour_start: Option<u8>,
    pub weekday_from_monday: Option<u8>,
    pub month_key: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportTimeByListRowPayload {
    pub list_id: String,
    pub list_title: String,
    pub work_seconds: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportCompletionTimingPayload {
    pub kind: ReportCompletionTimingKind,
    pub difference_seconds: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportDoneTaskInsightPayload {
    pub task: ReportCompletedTaskPayload,
    pub timing: Option<ReportCompletionTimingPayload>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportPunctualitySummaryPayload {
    pub early_seconds: String,
    pub late_seconds: String,
    pub early_percent: Option<f64>,
    pub late_percent: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportPeriodCreditPayload {
    pub observed_work_seconds: String,
    pub unallocated_work_seconds: String,
    pub observed_break_seconds: String,
    pub unallocated_break_seconds: String,
    pub adjustment_seconds: String,
    pub corrected_work_seconds: String,
}

impl From<crate::reporting::ReportPeriodCredit> for ReportPeriodCreditPayload {
    fn from(value: crate::reporting::ReportPeriodCredit) -> Self {
        // The persisted correction ledger uses i64 balances and i64 row IDs;
        // the sum fits i128 together with two u64 credit components.
        Self {
            observed_work_seconds: value.observed_work_seconds.to_string(),
            unallocated_work_seconds: value.unallocated_work_seconds.to_string(),
            observed_break_seconds: value.observed_break_seconds.to_string(),
            unallocated_break_seconds: value.unallocated_break_seconds.to_string(),
            adjustment_seconds: value.adjustment_seconds.to_string(),
            corrected_work_seconds: value
                .corrected_work_seconds()
                .map(|seconds| seconds.to_string())
                .unwrap_or_default(),
        }
    }
}

impl From<crate::reporting::ReportTimeAdjustment> for ReportTimeAdjustmentPayload {
    fn from(row: crate::reporting::ReportTimeAdjustment) -> Self {
        Self {
            id: row.id.to_string(),
            task_id: row.task_id.to_string(),
            list_id: row.list_id.to_string(),
            delta_seconds: row.delta_seconds,
            occurred_at: row.occurred_at,
            provenance: row.provenance,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportPlanningAccuracyPayload {
    pub early_count: String,
    pub within_count: String,
    pub late_count: String,
    pub eligible_count: String,
    pub excluded_count: String,
}

impl From<crate::reporting::ReportPlanningAccuracy> for ReportPlanningAccuracyPayload {
    fn from(value: crate::reporting::ReportPlanningAccuracy) -> Self {
        Self {
            early_count: value.early_count.to_string(),
            within_count: value.within_count.to_string(),
            late_count: value.late_count.to_string(),
            eligible_count: value.eligible_count.to_string(),
            excluded_count: value.excluded_count.to_string(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportFocusPatternsPayload {
    pub weekday_average_seconds: [Option<f64>; 7],
    pub weekday_day_counts: [String; 7],
    pub observed_work_by_hour: [String; 24],
    pub work_starts_by_hour: [String; 24],
}

impl From<crate::reporting::ReportFocusPatterns> for ReportFocusPatternsPayload {
    fn from(value: crate::reporting::ReportFocusPatterns) -> Self {
        Self {
            weekday_average_seconds: value.weekday_average_seconds,
            weekday_day_counts: value.weekday_day_counts.map(|count| count.to_string()),
            observed_work_by_hour: value
                .observed_work_by_hour
                .map(|seconds| seconds.to_string()),
            work_starts_by_hour: value.work_starts_by_hour.map(|count| count.to_string()),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportActivityDayPayload {
    pub local_date: String,
    pub work_seconds: String,
    pub completed_tasks: String,
    pub work_starts: String,
    pub habit_completed: String,
    pub habit_scheduled: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportActivityCalendarPayload {
    pub year: i32,
    pub days: Vec<ReportActivityDayPayload>,
}

impl From<crate::reporting::ReportActivityCalendar> for ReportActivityCalendarPayload {
    fn from(value: crate::reporting::ReportActivityCalendar) -> Self {
        Self {
            year: value.year,
            days: value
                .days
                .into_iter()
                .map(|day| ReportActivityDayPayload {
                    local_date: day.local_date,
                    work_seconds: day.work_seconds.to_string(),
                    completed_tasks: day.completed_tasks.to_string(),
                    work_starts: day.work_starts.to_string(),
                    habit_completed: day.habit_completed.to_string(),
                    habit_scheduled: day.habit_scheduled.to_string(),
                })
                .collect(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportPlannedActualDayPayload {
    pub local_date: String,
    pub planned_ms: String,
    pub covered_ms: String,
    pub observed_work_seconds: String,
    pub unallocated_work_seconds: String,
    pub adjustment_seconds: String,
    pub difference_ms: String,
}

impl From<crate::reporting::ReportPlannedActualDay> for ReportPlannedActualDayPayload {
    fn from(day: crate::reporting::ReportPlannedActualDay) -> Self {
        Self {
            local_date: day.local_date,
            planned_ms: day.planned_ms.to_string(),
            covered_ms: day.covered_ms.to_string(),
            observed_work_seconds: day.observed_work_seconds.to_string(),
            unallocated_work_seconds: day.unallocated_work_seconds.to_string(),
            adjustment_seconds: day.adjustment_seconds.to_string(),
            difference_ms: day.difference_ms.to_string(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportOverviewPayload {
    pub classification: crate::reporting::ReportClassificationOptions,
    pub classified_time: crate::reporting::ReportClassifiedTime,
    pub habits: Vec<crate::reporting::ReportHabitAnalytics>,
    pub comparison: Option<crate::reporting::ReportPeriodComparison>,
    pub planned_actual: Vec<ReportPlannedActualDayPayload>,
    pub activity_calendar: Option<ReportActivityCalendarPayload>,
    pub period_credit: ReportPeriodCreditPayload,
    pub focus_patterns: ReportFocusPatternsPayload,
    pub planning_accuracy: ReportPlanningAccuracyPayload,
    pub summary: ReportOverviewSummaryPayload,
    pub daily_series: Vec<ReportDailySeriesPointPayload>,
    pub productive: ReportProductiveSummaryPayload,
    pub time_by_list: Vec<ReportTimeByListRowPayload>,
    pub done_tasks: Vec<ReportDoneTaskInsightPayload>,
    pub punctuality: ReportPunctualitySummaryPayload,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportSessionsSummaryPayload {
    pub total_focus_seconds: String,
    pub total_tasks: String,
    pub total_sessions: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportSessionsRowPayload {
    pub session: ReportSessionPayload,
    pub period_seconds: Option<String>,
    pub unallocated_period_seconds: Option<String>,
    pub task_session_ordinal: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportSessionsPayload {
    pub classification: crate::reporting::ReportClassificationOptions,
    pub summary: ReportSessionsSummaryPayload,
    pub period_credit: ReportPeriodCreditPayload,
    pub adjustments: Vec<ReportTimeAdjustmentPayload>,
    pub rows: Vec<ReportSessionsRowPayload>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportTaskSessionsDetailPayload {
    pub task_id: String,
    pub task_title: String,
    pub list_id: String,
    pub list_title: String,
    pub task_archived: bool,
    pub list_archived: bool,
    pub total_focus_seconds: String,
    pub total_sessions: String,
    pub rows: Vec<ReportSessionsRowPayload>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportSessionMutationPayload {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub affected_task_ids: Option<Vec<String>>,
    pub id: String,
    pub task_id: Option<String>,
    pub kind: SessionKind,
    pub started_at: String,
    pub ended_at: Option<String>,
    pub duration_seconds: String,
    pub source: SessionSource,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionHistoryRowPayload {
    pub session: ReportSessionMutationPayload,
    pub original_source: String,
    pub legacy: bool,
    pub unallocated_seconds: String,
    pub requires_continuous_replacement: bool,
    pub intervals: Vec<ReportTimeIntervalPayload>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskHistoryAdjustmentPayload {
    pub id: String,
    pub delta_seconds: String,
    pub occurred_at: Option<String>,
    pub provenance: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskTimeHistoryPayload {
    pub task_id: String,
    pub time_taken_seconds: String,
    pub sessions: Vec<SessionHistoryRowPayload>,
    pub adjustments: Vec<TaskHistoryAdjustmentPayload>,
}

fn history_row_payload(
    session: SessionRecord,
    history: crate::persistence::session_intervals::SessionIntervalHistory,
) -> CommandResult<SessionHistoryRowPayload> {
    let requires_continuous_replacement =
        crate::persistence::history_mutations::requires_continuous_replacement(&session, &history)
            .map_err(map_history_mutation_error)?;
    Ok(SessionHistoryRowPayload {
        session: session.into(),
        original_source: history.original_source,
        legacy: history.legacy,
        unallocated_seconds: history.unallocated_seconds.to_string(),
        requires_continuous_replacement,
        intervals: history
            .intervals
            .into_iter()
            .map(|span| ReportTimeIntervalPayload {
                id: span.id.to_string(),
                started_at: span.started_at,
                ended_at: span.ended_at,
                elapsed_ms: span.elapsed_ms.map(|n| n.to_string()),
                credited_seconds: span.credited_seconds.to_string(),
                observed: span.observed,
            })
            .collect(),
    })
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportExportPayload {
    pub path: String,
    pub row_count: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportPdfExportPayload {
    pub path: String,
}

impl From<ReportRange> for ReportRangePayload {
    fn from(value: ReportRange) -> Self {
        Self {
            start_at: value.start_at,
            end_at: value.end_at,
            list_ids: value
                .list_ids
                .into_iter()
                .map(|id| id.to_string())
                .collect(),
        }
    }
}

impl From<ReportSessionRow> for ReportSessionPayload {
    fn from(value: ReportSessionRow) -> Self {
        Self {
            id: value.id.to_string(),
            task_id: value.task_id.map(|id| id.to_string()),
            task_title: value.task_title,
            list_id: value.list_id.map(|id| id.to_string()),
            list_title: value.list_title,
            kind: value.kind,
            source: value.source,
            started_at: value.started_at,
            ended_at: value.ended_at,
            duration_seconds: value.duration_seconds.to_string(),
            updated_at: value.updated_at,
            task_archived: value.task_archived,
            list_archived: value.list_archived,
        }
    }
}

impl From<ReportCompletedTaskRow> for ReportCompletedTaskPayload {
    fn from(value: ReportCompletedTaskRow) -> Self {
        Self {
            task_id: value.task_id.to_string(),
            list_id: value.list_id.to_string(),
            task_title: value.task_title,
            list_title: value.list_title,
            est_seconds: value.est_seconds,
            original_est_seconds: value.original_est_seconds,
            original_est_state: value.original_est_state,
            completed_at: value.completed_at,
            time_taken_seconds: value.time_taken_seconds.to_string(),
            task_archived: value.task_archived,
            list_archived: value.list_archived,
        }
    }
}

impl From<ReportHistorySnapshot> for ReportHistoryPayload {
    fn from(value: ReportHistorySnapshot) -> Self {
        Self {
            time_basis: value.time_basis.into(),
            range: value.range.into(),
            sessions: value.sessions.into_iter().map(Into::into).collect(),
            completed_tasks: value.completed_tasks.into_iter().map(Into::into).collect(),
        }
    }
}

impl From<ReportOverviewSummary> for ReportOverviewSummaryPayload {
    fn from(value: ReportOverviewSummary) -> Self {
        Self {
            total_work_days: value.total_work_days.to_string(),
            total_tasks_done: value.total_tasks_done.to_string(),
            average_tasks_per_work_day: value.average_tasks_per_work_day,
            total_time_seconds: value.total_time_seconds.to_string(),
            average_time_per_work_day_seconds: value.average_time_per_work_day_seconds,
            average_time_per_task_seconds: value.average_time_per_task_seconds,
        }
    }
}

impl From<ReportDailySeriesPoint> for ReportDailySeriesPointPayload {
    fn from(value: ReportDailySeriesPoint) -> Self {
        Self {
            local_date: value.local_date,
            period_credit: value.period_credit.into(),
            task_seconds: value.task_seconds.to_string(),
            break_seconds: value.break_seconds.to_string(),
            total_seconds: value.total_seconds.to_string(),
        }
    }
}

impl From<ReportProductiveSummary> for ReportProductiveSummaryPayload {
    fn from(value: ReportProductiveSummary) -> Self {
        Self {
            local_hour_start: value.local_hour_start,
            weekday_from_monday: value.weekday_from_monday,
            month_key: value.month_key,
        }
    }
}

impl From<ReportTimeByListRow> for ReportTimeByListRowPayload {
    fn from(value: ReportTimeByListRow) -> Self {
        Self {
            list_id: value.list_id.to_string(),
            list_title: value.list_title,
            work_seconds: value.work_seconds.to_string(),
        }
    }
}

impl From<ReportCompletionTiming> for ReportCompletionTimingPayload {
    fn from(value: ReportCompletionTiming) -> Self {
        Self {
            kind: value.kind,
            difference_seconds: value.difference_seconds.to_string(),
        }
    }
}

impl From<ReportDoneTaskInsight> for ReportDoneTaskInsightPayload {
    fn from(value: ReportDoneTaskInsight) -> Self {
        Self {
            task: value.task.into(),
            timing: value.timing.map(Into::into),
        }
    }
}

impl From<ReportPunctualitySummary> for ReportPunctualitySummaryPayload {
    fn from(value: ReportPunctualitySummary) -> Self {
        Self {
            early_seconds: value.early_seconds.to_string(),
            late_seconds: value.late_seconds.to_string(),
            early_percent: value.early_percent,
            late_percent: value.late_percent,
        }
    }
}

impl From<ReportOverview> for ReportOverviewPayload {
    fn from(value: ReportOverview) -> Self {
        Self {
            classification: value.classification,
            classified_time: value.classified_time,
            habits: value.habits,
            comparison: value.comparison,
            planned_actual: value.planned_actual.into_iter().map(Into::into).collect(),
            activity_calendar: value.activity_calendar.map(Into::into),
            period_credit: value.period_credit.into(),
            focus_patterns: value.focus_patterns.into(),
            planning_accuracy: value.planning_accuracy.into(),
            summary: value.summary.into(),
            daily_series: value.daily_series.into_iter().map(Into::into).collect(),
            productive: value.productive.into(),
            time_by_list: value.time_by_list.into_iter().map(Into::into).collect(),
            done_tasks: value.done_tasks.into_iter().map(Into::into).collect(),
            punctuality: value.punctuality.into(),
        }
    }
}

impl From<SessionsReportSummary> for ReportSessionsSummaryPayload {
    fn from(value: SessionsReportSummary) -> Self {
        Self {
            total_focus_seconds: value.total_focus_seconds.to_string(),
            total_tasks: value.total_tasks.to_string(),
            total_sessions: value.total_sessions.to_string(),
        }
    }
}

impl From<SessionsReportRow> for ReportSessionsRowPayload {
    fn from(value: SessionsReportRow) -> Self {
        Self {
            session: value.session.into(),
            period_seconds: value.period_seconds.map(|seconds| seconds.to_string()),
            unallocated_period_seconds: value
                .unallocated_period_seconds
                .map(|seconds| seconds.to_string()),
            task_session_ordinal: value.task_session_ordinal.map(|value| value.to_string()),
        }
    }
}

impl From<SessionsReportProjection> for ReportSessionsPayload {
    fn from(value: SessionsReportProjection) -> Self {
        Self {
            classification: value.classification,
            period_credit: value.period_credit.into(),
            adjustments: value.adjustments.into_iter().map(Into::into).collect(),
            summary: value.summary.into(),
            rows: value.rows.into_iter().map(Into::into).collect(),
        }
    }
}

impl From<TaskSessionsDetailProjection> for ReportTaskSessionsDetailPayload {
    fn from(value: TaskSessionsDetailProjection) -> Self {
        Self {
            task_id: value.task_id.to_string(),
            task_title: value.task_title,
            list_id: value.list_id.to_string(),
            list_title: value.list_title,
            task_archived: value.task_archived,
            list_archived: value.list_archived,
            total_focus_seconds: value.total_focus_seconds.to_string(),
            total_sessions: value.total_sessions.to_string(),
            rows: value.rows.into_iter().map(Into::into).collect(),
        }
    }
}

impl From<SessionRecord> for ReportSessionMutationPayload {
    fn from(value: SessionRecord) -> Self {
        Self {
            affected_task_ids: None,
            id: value.id.to_string(),
            task_id: value.task_id.map(|id| id.to_string()),
            kind: value.kind,
            started_at: value.started_at,
            ended_at: value.ended_at,
            duration_seconds: value.duration_seconds.to_string(),
            source: value.source,
            created_at: value.created_at,
            updated_at: value.updated_at,
        }
    }
}

fn csv_cell(value: &str) -> String {
    format!("\"{}\"", value.replace('\"', "\"\""))
}

fn csv_user_text_cell(value: &str) -> String {
    let first_non_space = value.trim_start().chars().next();
    let safe = if matches!(first_non_space, Some('=' | '+' | '-' | '@')) {
        format!("'{value}")
    } else {
        value.to_owned()
    };
    csv_cell(&safe)
}

fn sessions_csv(payload: &ReportSessionsPayload) -> String {
    let mut csv = String::from(
        "\u{feff}\"Session\",\"Type\",\"Task\",\"List\",\"Started At\",\"Ended At\",\"Duration Seconds\",\"Source\",\"Period Seconds\",\"Unallocated Period Seconds\",\"Task ID\",\"List ID\"\r\n",
    );
    for row in &payload.rows {
        let session = &row.session;
        let values = [
            csv_cell(row.task_session_ordinal.as_deref().unwrap_or("")),
            csv_cell(session.kind.as_str()),
            csv_user_text_cell(session.task_title.as_deref().unwrap_or("")),
            csv_user_text_cell(session.list_title.as_deref().unwrap_or("")),
            csv_cell(&session.started_at),
            csv_cell(&session.ended_at),
            csv_cell(&session.duration_seconds),
            csv_cell(session.source.as_str()),
            csv_cell(
                row.period_seconds
                    .as_deref()
                    .unwrap_or(&session.duration_seconds),
            ),
            csv_cell(row.unallocated_period_seconds.as_deref().unwrap_or("")),
            csv_cell(session.task_id.as_deref().unwrap_or("")),
            csv_cell(session.list_id.as_deref().unwrap_or("")),
        ];
        csv.push_str(&values.join(","));
        csv.push_str("\r\n");
    }
    // Corrections are dated accounting entries, not sessions. Sum Period
    // Seconds for work and adjustment types for the corrected work total.
    for adjustment in &payload.adjustments {
        let values = [
            csv_cell(""),
            csv_cell("adjustment"),
            csv_cell(""),
            csv_cell(""),
            csv_cell(&adjustment.occurred_at),
            csv_cell(""),
            csv_cell(""),
            csv_cell(&adjustment.provenance),
            csv_cell(&adjustment.delta_seconds),
            csv_cell(""),
            csv_cell(&adjustment.task_id),
            csv_cell(&adjustment.list_id),
        ];
        csv.push_str(&values.join(","));
        csv.push_str("\r\n");
    }
    csv
}

fn report_export_file_stem(
    prefix: &str,
    start_at: &str,
    end_at: &str,
    display_timezone: &str,
) -> CommandResult<String> {
    let start = chrono::DateTime::parse_from_rfc3339(start_at)
        .map_err(|_| CommandError::invalid_argument("startAt", "must be an RFC 3339 timestamp"))?;
    let end = chrono::DateTime::parse_from_rfc3339(end_at)
        .map_err(|_| CommandError::invalid_argument("endAt", "must be an RFC 3339 timestamp"))?;
    if end <= start {
        return Err(CommandError::invalid_argument(
            "endAt",
            "must be after startAt",
        ));
    }
    let zone = jiff::tz::TimeZone::get(display_timezone).map_err(|_| {
        CommandError::invalid_argument("displayTimezone", "must be a valid IANA timezone name")
    })?;
    // Reporting uses an exclusive next-day boundary; the filename names the
    // same inclusive local dates that were displayed and printed.
    let last_included = end
        .checked_sub_signed(chrono::Duration::nanoseconds(1))
        .ok_or_else(|| CommandError::invalid_argument("endAt", "outside supported date range"))?;
    let local_date = |value: chrono::DateTime<chrono::FixedOffset>| -> CommandResult<String> {
        let timestamp = value.to_rfc3339().parse::<jiff::Timestamp>().map_err(|_| {
            CommandError::invalid_argument("range", "outside supported local date range")
        })?;
        Ok(zone.to_datetime(timestamp).date().to_string())
    };
    Ok(format!(
        "{prefix}-{}-to-{}",
        local_date(start)?,
        local_date(last_included)?
    ))
}

fn write_unique_export(
    directory: &Path,
    file_stem: &str,
    extension: &str,
    contents: &[u8],
) -> CommandResult<PathBuf> {
    fs::create_dir_all(directory).map_err(|error| {
        CommandError::new(
            "REPORT_EXPORT_FAILED",
            format!("failed to prepare the local export directory: {error}"),
        )
    })?;

    for suffix in 1..=9_999_u32 {
        let file_name = if suffix == 1 {
            format!("{file_stem}.{extension}")
        } else {
            format!("{file_stem}-{suffix}.{extension}")
        };
        let path = directory.join(file_name);
        match OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(mut file) => {
                let write_result = (|| -> CommandResult<()> {
                    file.write_all(contents).map_err(|error| {
                        CommandError::new(
                            "REPORT_EXPORT_FAILED",
                            format!("failed to write the local report export: {error}"),
                        )
                    })?;
                    file.flush().map_err(|error| {
                        CommandError::new(
                            "REPORT_EXPORT_FAILED",
                            format!("failed to finalize the local report export: {error}"),
                        )
                    })?;
                    Ok(())
                })();

                if let Err(primary) = write_result {
                    drop(file);
                    return match fs::remove_file(&path) {
                        Ok(()) => Err(primary),
                        Err(cleanup) => Err(CommandError::new(
                            "REPORT_EXPORT_FAILED",
                            format!(
                                "{primary}; failed to remove partial local report export: {cleanup}"
                            ),
                        )),
                    };
                }
                return Ok(path);
            }
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(error) => {
                return Err(CommandError::new(
                    "REPORT_EXPORT_FAILED",
                    format!("failed to create the local report export: {error}"),
                ));
            }
        }
    }

    Err(CommandError::new(
        "REPORT_EXPORT_FAILED",
        "could not choose an unused local export filename",
    ))
}

fn app_database(app_handle: &tauri::AppHandle) -> CommandResult<Connection> {
    let app_dir: PathBuf = app_handle.path().app_data_dir().map_err(|error| {
        CommandError::new(
            "REPORT_COMMAND_FAILED",
            format!("failed to resolve Narro app-data directory for reports: {error}"),
        )
    })?;
    let connection = Connection::open(app_dir.join("narro.db")).map_err(|error| {
        CommandError::new(
            "REPORT_COMMAND_FAILED",
            format!("failed to open the Narro database for reports: {error}"),
        )
    })?;
    persistence::configure_connection(&connection).map_err(|error| {
        CommandError::new(
            "REPORT_COMMAND_FAILED",
            format!("failed to configure the Narro database for reports: {error}"),
        )
    })?;
    Ok(connection)
}

fn parse_list_ids(raw: Vec<String>) -> CommandResult<Vec<ListId>> {
    let mut parsed = Vec::with_capacity(raw.len());
    for value in raw {
        let id = ListId::parse_str(&value)
            .map_err(|_| CommandError::invalid_argument("listIds", "must contain valid UUIDs"))?;
        if !parsed.contains(&id) {
            parsed.push(id);
        }
    }
    Ok(parsed)
}

fn parse_task_id(raw: &str) -> CommandResult<TaskId> {
    TaskId::parse_str(raw)
        .map_err(|_| CommandError::invalid_argument("taskId", "must be a valid UUID"))
}

fn parse_session_id(raw: &str) -> CommandResult<SessionId> {
    SessionId::parse_str(raw)
        .map_err(|_| CommandError::invalid_argument("sessionId", "must be a valid UUID"))
}

fn map_reporting_error(error: ReportingError) -> CommandError {
    match error {
        ReportingError::InvalidRangeTimestamp("start_at") => {
            CommandError::invalid_argument("startAt", "must be an RFC 3339 timestamp")
        }
        ReportingError::InvalidRangeTimestamp("end_at") => {
            CommandError::invalid_argument("endAt", "must be an RFC 3339 timestamp")
        }
        ReportingError::InvalidRangeTimestamp(_) => {
            CommandError::new("REPORT_READ_FAILED", error.to_string())
        }
        ReportingError::EmptyOrReversedRange => {
            CommandError::invalid_argument("endAt", "must be after startAt")
        }
        ReportingError::InvalidDisplayTimezone(_) => {
            CommandError::invalid_argument("displayTimezone", "must be a valid IANA timezone name")
        }
        _ => CommandError::new("REPORT_READ_FAILED", error.to_string()),
    }
}

fn map_sessions_report_error(error: SessionsReportError) -> CommandError {
    match error {
        SessionsReportError::Reporting(error) => map_reporting_error(error),
        other => CommandError::new("REPORT_READ_FAILED", other.to_string()),
    }
}

fn map_session_error(error: SessionStoreError) -> CommandError {
    match error {
        SessionStoreError::InvalidSessionTimestamp("started_at") => {
            CommandError::invalid_argument("startedAt", "must be an RFC 3339 timestamp")
        }
        SessionStoreError::InvalidSessionTimestamp("ended_at") => {
            CommandError::invalid_argument("endedAt", "must be an RFC 3339 timestamp")
        }
        SessionStoreError::InvalidSessionTimestamp(_) => {
            CommandError::new("REPORT_SESSION_MUTATION_FAILED", error.to_string())
        }
        SessionStoreError::EndBeforeStart => {
            CommandError::invalid_argument("endedAt", "must not precede startedAt")
        }
        SessionStoreError::DurationOverflow => {
            CommandError::invalid_argument("durationSeconds", "exceeds the supported range")
        }
        SessionStoreError::NotFound(_)
        | SessionStoreError::TaskNotFound(_)
        | SessionStoreError::StaleVersion { .. } => {
            CommandError::new("REPORT_SESSION_STALE", error.to_string())
        }
        SessionStoreError::OpenSessionMutation(_) => {
            CommandError::new("REPORT_SESSION_LIVE", error.to_string())
        }
        _ => CommandError::new("REPORT_SESSION_MUTATION_FAILED", error.to_string()),
    }
}

fn map_history_mutation_error(error: HistoryMutationError) -> CommandError {
    match error {
        HistoryMutationError::Store(error) => map_session_error(error),
        HistoryMutationError::InvalidDuration => {
            CommandError::invalid_argument("durationSeconds", error.to_string())
        }
        HistoryMutationError::Overlap {
            uncertain: true, ..
        } => CommandError::new("HISTORY_UNCERTAIN_OVERLAP", error.to_string()),
        HistoryMutationError::Overlap {
            uncertain: false, ..
        } => CommandError::new("HISTORY_OVERLAP", error.to_string()),
        HistoryMutationError::ReplaceUncertain(_) => {
            CommandError::new("HISTORY_REPLACE_UNCERTAIN", error.to_string())
        }
    }
}

#[tauri::command(rename_all = "camelCase")]
pub async fn get_report_history(
    app_handle: tauri::AppHandle,
    start_at: String,
    end_at: String,
    list_ids: Vec<String>,
    tag_ids: Option<Vec<String>>,
    folder_ids: Option<Vec<String>>,
) -> CommandResult<ReportHistoryPayload> {
    let classification = ReportClassification {
        tag_ids: tag_ids.unwrap_or_default(),
        folder_ids: folder_ids.unwrap_or_default(),
    };
    let range = ReportRange {
        start_at,
        end_at,
        list_ids: parse_list_ids(list_ids)?,
    };
    crate::blocking_read::read("REPORT_READ_FAILED", move || {
        let connection = app_database(&app_handle)?;
        report_history_snapshot_scoped(&connection, range, classification)
            .map(|(history, _)| history)
            .map(Into::into)
            .map_err(map_reporting_error)
    })
    .await
}

#[tauri::command(rename_all = "camelCase")]
pub async fn get_report_overview(
    app_handle: tauri::AppHandle,
    start_at: String,
    end_at: String,
    list_ids: Vec<String>,
    display_timezone: String,
    tag_ids: Option<Vec<String>>,
    folder_ids: Option<Vec<String>>,
) -> CommandResult<ReportOverviewPayload> {
    let classification = ReportClassification {
        tag_ids: tag_ids.unwrap_or_default(),
        folder_ids: folder_ids.unwrap_or_default(),
    };
    let range = ReportRange {
        start_at,
        end_at,
        list_ids: parse_list_ids(list_ids)?,
    };
    crate::blocking_read::read("REPORT_READ_FAILED", move || {
        let connection = app_database(&app_handle)?;
        report_overview_scoped(&connection, range, &display_timezone, classification)
            .map(Into::into)
            .map_err(map_reporting_error)
    })
    .await
}

/// Today's closed Focus Breaks for one Focus target; no full Reports scan,
/// task mutation, or session-write side effects. The UTC instants come from
/// the board's IANA timezone at local midnight, including DST boundaries.
#[tauri::command(rename_all = "camelCase")]
pub async fn get_focus_done_breaks(
    app_handle: tauri::AppHandle,
    start_at: String,
    end_at: String,
    list_id: Option<String>,
) -> CommandResult<Vec<FocusDoneBreakPayload>> {
    let start = chrono::DateTime::parse_from_rfc3339(&start_at)
        .map_err(|_| CommandError::invalid_argument("startAt", "must be an RFC 3339 timestamp"))?;
    let end = chrono::DateTime::parse_from_rfc3339(&end_at)
        .map_err(|_| CommandError::invalid_argument("endAt", "must be an RFC 3339 timestamp"))?;
    if end <= start {
        return Err(CommandError::invalid_argument(
            "endAt",
            "must be after startAt",
        ));
    }
    let list_id = list_id
        .map(|raw| {
            ListId::parse_str(&raw).map_err(|_| {
                CommandError::invalid_argument("listId", "must be a valid saved list UUID")
            })
        })
        .transpose()?;
    crate::blocking_read::read("FOCUS_BREAK_HISTORY_READ_FAILED", move || {
        let connection = app_database(&app_handle)?;
        recent_closed_focus_breaks(&connection, &start_at, &end_at, list_id)
            .map_err(|error| {
                CommandError::new("FOCUS_BREAK_HISTORY_READ_FAILED", error.to_string())
            })?
            .into_iter()
            .map(|session| {
                let ended_at = session.ended_at.ok_or_else(|| {
                    CommandError::new(
                        "FOCUS_BREAK_HISTORY_READ_FAILED",
                        "closed Break has no end time",
                    )
                })?;
                Ok(FocusDoneBreakPayload {
                    id: session.id.to_string(),
                    ended_at,
                    duration_seconds: session.duration_seconds.to_string(),
                })
            })
            .collect()
    })
    .await
}

#[tauri::command(rename_all = "camelCase")]
pub async fn get_report_sessions(
    app_handle: tauri::AppHandle,
    start_at: String,
    end_at: String,
    list_ids: Vec<String>,
    show_break_sessions: bool,
    tag_ids: Option<Vec<String>>,
    folder_ids: Option<Vec<String>>,
) -> CommandResult<ReportSessionsPayload> {
    let classification = ReportClassification {
        tag_ids: tag_ids.unwrap_or_default(),
        folder_ids: folder_ids.unwrap_or_default(),
    };
    let range = ReportRange {
        start_at,
        end_at,
        list_ids: parse_list_ids(list_ids)?,
    };
    crate::blocking_read::read("REPORT_READ_FAILED", move || {
        let connection = app_database(&app_handle)?;
        load_sessions_report_scoped(&connection, range, show_break_sessions, classification)
            .map(Into::into)
            .map_err(map_sessions_report_error)
    })
    .await
}

#[tauri::command(rename_all = "camelCase")]
pub async fn export_report_overview_pdf(
    window: tauri::WebviewWindow,
    app_handle: tauri::AppHandle,
    start_at: String,
    end_at: String,
    display_timezone: String,
) -> CommandResult<ReportPdfExportPayload> {
    if window.label() != "main" {
        return Err(CommandError::new(
            "REPORT_EXPORT_FAILED",
            "Overview PDF export is only available from the main Narro window",
        ));
    }

    let file_stem =
        report_export_file_stem("narro-overview", &start_at, &end_at, &display_timezone)?;
    let pdf = crate::report_pdf::capture(window).await?;
    let download_directory = app_handle.path().download_dir().map_err(|error| {
        CommandError::new(
            "REPORT_EXPORT_FAILED",
            format!("failed to resolve the local Downloads directory: {error}"),
        )
    })?;
    let path = crate::blocking_read::read("REPORT_EXPORT_FAILED", move || {
        write_unique_export(&download_directory, &file_stem, "pdf", &pdf)
    })
    .await?;

    Ok(ReportPdfExportPayload {
        path: path.to_string_lossy().into_owned(),
    })
}

// Tauri IPC preserves the complete report scope and existing export request contract.
#[allow(clippy::too_many_arguments)]
#[tauri::command(rename_all = "camelCase")]
pub async fn export_report_sessions_csv(
    app_handle: tauri::AppHandle,
    start_at: String,
    end_at: String,
    list_ids: Vec<String>,
    show_break_sessions: bool,
    display_timezone: Option<String>,
    tag_ids: Option<Vec<String>>,
    folder_ids: Option<Vec<String>>,
) -> CommandResult<ReportExportPayload> {
    let classification = ReportClassification {
        tag_ids: tag_ids.unwrap_or_default(),
        folder_ids: folder_ids.unwrap_or_default(),
    };
    let range = ReportRange {
        start_at,
        end_at,
        list_ids: parse_list_ids(list_ids)?,
    };
    let file_stem = report_export_file_stem(
        "narro-sessions",
        &range.start_at,
        &range.end_at,
        display_timezone.as_deref().unwrap_or("UTC"),
    )?;
    crate::blocking_read::read("REPORT_EXPORT_FAILED", move || {
        let connection = app_database(&app_handle)?;
        let payload: ReportSessionsPayload =
            load_sessions_report_scoped(&connection, range, show_break_sessions, classification)
                .map(Into::into)
                .map_err(map_sessions_report_error)?;
        let csv = sessions_csv(&payload);
        let download_directory = app_handle.path().download_dir().map_err(|error| {
            CommandError::new(
                "REPORT_EXPORT_FAILED",
                format!("failed to resolve the local Downloads directory: {error}"),
            )
        })?;
        let path = write_unique_export(&download_directory, &file_stem, "csv", csv.as_bytes())?;
        Ok(ReportExportPayload {
            path: path.to_string_lossy().into_owned(),
            row_count: (payload.rows.len() + payload.adjustments.len()).to_string(),
        })
    })
    .await
}

#[tauri::command(rename_all = "camelCase")]
pub async fn get_report_task_sessions(
    app_handle: tauri::AppHandle,
    task_id: String,
) -> CommandResult<ReportTaskSessionsDetailPayload> {
    let task_id = parse_task_id(&task_id)?;
    crate::blocking_read::read("REPORT_READ_FAILED", move || {
        let connection = app_database(&app_handle)?;
        load_task_sessions_detail(&connection, task_id)
            .map(Into::into)
            .map_err(map_sessions_report_error)
    })
    .await
}

#[tauri::command(rename_all = "camelCase")]
pub async fn get_task_time_history(
    app_handle: tauri::AppHandle,
    task_id: String,
) -> CommandResult<TaskTimeHistoryPayload> {
    let task_id = parse_task_id(&task_id)?;
    crate::blocking_read::read("REPORT_READ_FAILED", move || {
        let conn = app_database(&app_handle)?;
        let history = crate::persistence::task_time_history::task_time_history(&conn, task_id)
            .map_err(|error| CommandError::new("REPORT_READ_FAILED", error.to_string()))?;
        Ok(TaskTimeHistoryPayload {
            task_id: task_id.to_string(),
            time_taken_seconds: history.time_taken_seconds.to_string(),
            sessions: history
                .sessions
                .into_iter()
                .map(|row| history_row_payload(row.session, row.intervals))
                .collect::<CommandResult<Vec<_>>>()?,
            adjustments: history
                .adjustments
                .into_iter()
                .map(|row| TaskHistoryAdjustmentPayload {
                    id: row.id.to_string(),
                    delta_seconds: row.delta_seconds().to_string(),
                    occurred_at: row.occurred_at,
                    provenance: row.provenance,
                })
                .collect(),
        })
    })
    .await
}

#[tauri::command(rename_all = "camelCase")]
pub async fn get_session_history(
    app_handle: tauri::AppHandle,
    session_id: String,
) -> CommandResult<SessionHistoryRowPayload> {
    let id = parse_session_id(&session_id)?;
    crate::blocking_read::read("REPORT_READ_FAILED", move || {
        let conn = app_database(&app_handle)?;
        let tx = conn
            .unchecked_transaction()
            .map_err(|error| CommandError::new("REPORT_READ_FAILED", error.to_string()))?;
        let session =
            crate::persistence::sessions::get_session(&tx, id).map_err(map_session_error)?;
        let history = crate::persistence::session_intervals::interval_history(&tx, &session)
            .map_err(|error| CommandError::new("REPORT_READ_FAILED", error.to_string()))?;
        tx.commit()
            .map_err(|error| CommandError::new("REPORT_READ_FAILED", error.to_string()))?;
        history_row_payload(session, history)
    })
    .await
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryUndoNotice {
    token: String,
    session_id: Option<String>,
    task_id: Option<String>,
    operation: &'static str,
    task_ids: Vec<String>,
}

struct PublishedHistoryUndo {
    notice: HistoryUndoNotice,
    receipt: HistoryUndoReceipt,
}

/// A single process-local receipt shared by both webviews. Serialize native
/// history writes and publication under the same lock.
#[derive(Default)]
pub struct HistoryUndoRegistry(std::sync::Mutex<Option<PublishedHistoryUndo>>);

fn lock_history_undo(
    registry: &HistoryUndoRegistry,
) -> CommandResult<std::sync::MutexGuard<'_, Option<PublishedHistoryUndo>>> {
    registry
        .0
        .lock()
        .map_err(|_| CommandError::new("HISTORY_UNDO_UNAVAILABLE", "History Undo is unavailable."))
}

fn publish_history_undo(
    slot: &mut Option<PublishedHistoryUndo>,
    receipt: HistoryUndoReceipt,
    operation: &'static str,
) {
    let notice = HistoryUndoNotice {
        token: SessionId::generate().to_string(),
        session_id: receipt.session_id().map(|id| id.to_string()),
        task_id: receipt.task_id().map(|id| id.to_string()),
        operation,
        task_ids: receipt
            .affected_task_ids()
            .into_iter()
            .map(|id| id.to_string())
            .collect(),
    };
    *slot = Some(PublishedHistoryUndo { notice, receipt });
}

/// The Board and paused Focus writes use the same latest-receipt owner
/// as Reports, retaining the native writer and controller admission gates.
/// On rejection or a no-op, leave the prior meaningful token untouched.
pub(crate) fn with_adjustment_undo<T>(
    app: &tauri::AppHandle,
    operation: impl FnOnce() -> CommandResult<(T, Option<HistoryUndoReceipt>)>,
) -> CommandResult<T> {
    let registry = app.state::<HistoryUndoRegistry>();
    // These existing metric commands run synchronously. Do not make them
    // wait on a Reports worker holding the registry across SQLite admission.
    let mut slot = registry.0.try_lock().map_err(|error| match error {
        std::sync::TryLockError::WouldBlock => CommandError::new(
            "HISTORY_UNDO_BUSY",
            "A history write is in progress. Try again.",
        ),
        std::sync::TryLockError::Poisoned(_) => {
            CommandError::new("HISTORY_UNDO_UNAVAILABLE", "History Undo is unavailable.")
        }
    })?;
    let (result, receipt) = operation()?;
    if let Some(receipt) = receipt {
        publish_history_undo(&mut slot, receipt, "adjustment");
        drop(slot);
        invalidate_live_time_taken(app);
    }
    Ok(result)
}

fn map_history_undo_error(error: HistoryUndoError) -> CommandError {
    match error {
        HistoryUndoError::Mutation(error) => map_history_mutation_error(error),
        HistoryUndoError::Changed => CommandError::new("HISTORY_UNDO_STALE", error.to_string()),
        HistoryUndoError::UnsafeRestore => {
            CommandError::new("HISTORY_UNDO_CONFLICT", error.to_string())
        }
        HistoryUndoError::InvalidOperation(_) => {
            CommandError::new("HISTORY_INVALID_OPERATION", error.to_string())
        }
    }
}

fn history_undo_for_token<'a>(
    slot: &'a Option<PublishedHistoryUndo>,
    token: &str,
) -> CommandResult<&'a PublishedHistoryUndo> {
    slot.as_ref()
        .filter(|entry| entry.notice.token == token)
        .ok_or_else(|| {
            CommandError::new(
                "HISTORY_UNDO_STALE",
                "This is no longer the latest history mutation.",
            )
        })
}

fn history_undo_conflict(error: &HistoryUndoError) -> bool {
    matches!(
        error,
        HistoryUndoError::Changed
            | HistoryUndoError::UnsafeRestore
            | HistoryUndoError::Mutation(HistoryMutationError::Overlap { .. })
            | HistoryUndoError::Mutation(HistoryMutationError::Store(
                SessionStoreError::NotFound(_)
                    | SessionStoreError::TaskNotFound(_)
                    | SessionStoreError::StaleVersion { .. }
                    | SessionStoreError::Sqlite(rusqlite::Error::QueryReturnedNoRows)
            ))
    )
}

#[tauri::command(rename_all = "camelCase")]
pub async fn get_history_undo(
    app_handle: tauri::AppHandle,
) -> CommandResult<Option<HistoryUndoNotice>> {
    run_manual_session_write(move || {
        let registry = app_handle.state::<HistoryUndoRegistry>();
        let slot = lock_history_undo(&registry)?;
        Ok(slot.as_ref().map(|entry| entry.notice.clone()))
    })
    .await
}

#[tauri::command(rename_all = "camelCase")]
pub async fn undo_history_mutation(
    app_handle: tauri::AppHandle,
    token: String,
) -> CommandResult<()> {
    run_manual_session_write(move || {
        let registry = app_handle.state::<HistoryUndoRegistry>();
        let mut slot = lock_history_undo(&registry)?;
        let entry = history_undo_for_token(&slot, &token)?;
        let mut connection = app_database(&app_handle)?;
        let result = entry
            .receipt
            .undo(&mut connection, &chrono::Utc::now().to_rfc3339());
        match result {
            Ok(()) => {
                *slot = None;
                drop(slot);
                invalidate_live_time_taken(&app_handle);
                Ok(())
            }
            Err(error) => {
                let retire = history_undo_conflict(&error);
                if retire {
                    *slot = None;
                }
                drop(slot);
                if retire {
                    invalidate_live_time_taken(&app_handle);
                }
                Err(map_history_undo_error(error))
            }
        }
    })
    .await
}

#[tauri::command(rename_all = "camelCase")]
pub async fn create_manual_report_session(
    app_handle: tauri::AppHandle,
    task_id: String,
    started_at: String,
    ended_at: String,
    duration_seconds: u32,
) -> CommandResult<ReportSessionMutationPayload> {
    let task_id = parse_task_id(&task_id)?;
    run_manual_session_write(move || {
        let registry = app_handle.state::<HistoryUndoRegistry>();
        let mut slot = lock_history_undo(&registry)?;
        let mut connection = app_database(&app_handle)?;
        let (session, receipt) = create_with_undo(
            &mut connection,
            task_id,
            &started_at,
            &ended_at,
            u64::from(duration_seconds),
            &chrono::Utc::now().to_rfc3339(),
        )
        .map_err(map_history_undo_error)?;
        publish_history_undo(&mut slot, receipt, "add");
        drop(slot);
        invalidate_live_time_taken(&app_handle);
        Ok(session.into())
    })
    .await
}

// The owned write can wait on SQLite while the native loop keeps processing
// keyboard/focus events. Await its durable result before reporting success.
async fn run_manual_session_write<T, F>(operation: F) -> CommandResult<T>
where
    T: Send + 'static,
    F: FnOnce() -> CommandResult<T> + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(operation)
        .await
        .map_err(|error| {
            CommandError::new(
                "REPORT_SESSION_WRITE_FAILED",
                format!("background manual-session write failed: {error}"),
            )
        })?
}

#[tauri::command(rename_all = "camelCase")]
pub async fn edit_report_session(
    app_handle: tauri::AppHandle,
    session_id: String,
    expected_updated_at: String,
    started_at: String,
    ended_at: String,
    duration_seconds: u32,
    replace_uncertain: Option<bool>,
) -> CommandResult<ReportSessionMutationPayload> {
    let session_id = parse_session_id(&session_id)?;
    run_manual_session_write(move || {
        let registry = app_handle.state::<HistoryUndoRegistry>();
        let mut slot = lock_history_undo(&registry)?;
        let mut connection = app_database(&app_handle)?;
        let (session, receipt) = edit_with_undo(
            &mut connection,
            session_id,
            &expected_updated_at,
            &started_at,
            &ended_at,
            u64::from(duration_seconds),
            replace_uncertain.unwrap_or(false),
            &chrono::Utc::now().to_rfc3339(),
        )
        .map_err(map_history_undo_error)?;
        publish_history_undo(&mut slot, receipt, "edit");
        drop(slot);
        invalidate_live_time_taken(&app_handle);
        Ok(session.into())
    })
    .await
}

#[tauri::command(rename_all = "camelCase")]
pub async fn delete_report_session(
    app_handle: tauri::AppHandle,
    session_id: String,
    expected_updated_at: String,
) -> CommandResult<ReportSessionMutationPayload> {
    let session_id = parse_session_id(&session_id)?;
    run_manual_session_write(move || {
        let registry = app_handle.state::<HistoryUndoRegistry>();
        let mut slot = lock_history_undo(&registry)?;
        let mut connection = app_database(&app_handle)?;
        let (session, receipt) = delete_with_undo(
            &mut connection,
            session_id,
            &expected_updated_at,
            &chrono::Utc::now().to_rfc3339(),
        )
        .map_err(map_history_undo_error)?;
        publish_history_undo(&mut slot, receipt, "delete");
        drop(slot);
        invalidate_live_time_taken(&app_handle);
        Ok(session.into())
    })
    .await
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryMoveTarget {
    task_id: String,
    title: String,
    list_title: String,
}

#[tauri::command(rename_all = "camelCase")]
pub async fn get_history_move_targets(
    app_handle: tauri::AppHandle,
) -> CommandResult<Vec<HistoryMoveTarget>> {
    crate::blocking_read::read("REPORT_READ_FAILED",move||{
        let conn=app_database(&app_handle)?;
        let failure=|error:rusqlite::Error|CommandError::new("REPORT_READ_FAILED",error.to_string());
        let mut query=conn.prepare("SELECT t.id,t.title,l.title FROM tasks t JOIN lists l ON l.id=t.list_id
            WHERE t.archived_at IS NULL AND l.archived_at IS NULL ORDER BY l.title COLLATE NOCASE,t.title COLLATE NOCASE,t.id").map_err(failure)?;
        let rows=query.query_map([],|r|Ok(HistoryMoveTarget {task_id:r.get(0)?,title:r.get(1)?,list_title:r.get(2)?})).map_err(failure)?;
        rows.collect::<Result<Vec<_>,_>>().map_err(failure)
    }).await
}

#[tauri::command(rename_all = "camelCase")]
pub async fn preview_report_session_move(
    app_handle: tauri::AppHandle,
    session_id: String,
    expected_updated_at: String,
    destination_task_id: String,
) -> CommandResult<HistoryMovePreview> {
    let id = parse_session_id(&session_id)?;
    let destination = parse_task_id(&destination_task_id)?;
    crate::blocking_read::read("REPORT_READ_FAILED", move || {
        let conn = app_database(&app_handle)?;
        preview_history_move(&conn, id, &expected_updated_at, destination)
            .map_err(map_history_undo_error)
    })
    .await
}

#[tauri::command(rename_all = "camelCase")]
pub async fn split_report_session(
    app_handle: tauri::AppHandle,
    session_id: String,
    expected_updated_at: String,
    split_at: String,
) -> CommandResult<ReportSessionMutationPayload> {
    let id = parse_session_id(&session_id)?;
    run_manual_session_write(move || {
        let registry = app_handle.state::<HistoryUndoRegistry>();
        let mut slot = lock_history_undo(&registry)?;
        let mut conn = app_database(&app_handle)?;
        let (session, receipt) = split_with_undo(
            &mut conn,
            id,
            &expected_updated_at,
            &split_at,
            &chrono::Utc::now().to_rfc3339(),
        )
        .map_err(map_history_undo_error)?;
        let mut payload: ReportSessionMutationPayload = session.into();
        payload.affected_task_ids = Some(
            receipt
                .affected_task_ids()
                .into_iter()
                .map(|id| id.to_string())
                .collect(),
        );
        publish_history_undo(&mut slot, receipt, "split");
        drop(slot);
        invalidate_live_time_taken(&app_handle);
        Ok(payload)
    })
    .await
}

#[tauri::command(rename_all = "camelCase")]
pub async fn move_report_session(
    app_handle: tauri::AppHandle,
    session_id: String,
    expected_updated_at: String,
    destination_task_id: String,
    preview: HistoryMovePreview,
    confirm_floor: bool,
) -> CommandResult<ReportSessionMutationPayload> {
    let id = parse_session_id(&session_id)?;
    let destination = parse_task_id(&destination_task_id)?;
    run_manual_session_write(move || {
        let registry = app_handle.state::<HistoryUndoRegistry>();
        let mut slot = lock_history_undo(&registry)?;
        let mut conn = app_database(&app_handle)?;
        let (session, receipt) = move_with_undo(
            &mut conn,
            id,
            &expected_updated_at,
            destination,
            &preview,
            confirm_floor,
            &chrono::Utc::now().to_rfc3339(),
        )
        .map_err(map_history_undo_error)?;
        let mut payload: ReportSessionMutationPayload = session.into();
        payload.affected_task_ids = Some(
            receipt
                .affected_task_ids()
                .into_iter()
                .map(|id| id.to_string())
                .collect(),
        );
        publish_history_undo(&mut slot, receipt, "move");
        drop(slot);
        invalidate_live_time_taken(&app_handle);
        Ok(payload)
    })
    .await
}

fn invalidate_live_time_taken(app: &tauri::AppHandle) {
    if let Some(signal) =
        app.try_state::<crate::persistence::live_time_taken_projection::TimeTakenInvalidation>()
    {
        signal.invalidate();
    }
    if let Err(error) = app.emit("board-data-invalidated", ()) {
        eprintln!("History mutation committed, but board invalidation failed: {error}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn latest_history_token_rejects_old_window_and_retains_new_receipt() {
        use crate::domain::{lists::NewListInput, model::PlanningLane, tasks::NewTaskInput};
        use crate::persistence::task_time_taken_edit::set_non_live_task_time_taken_with_undo;
        use crate::persistence::{lists::create_list, run_migrations, tasks::create_task};
        let t0 = "2026-09-04T10:00:00Z";
        let t1 = "2026-09-04T10:01:00Z";
        let t2 = "2026-09-04T10:02:00Z";
        let t3 = "2026-09-04T10:03:00Z";
        let mut conn = Connection::open_in_memory().unwrap();
        run_migrations(&mut conn).unwrap();
        let list = create_list(
            &mut conn,
            NewListInput {
                title: "History".into(),
                color: None,
                icon_asset: None,
            },
            t0,
        )
        .unwrap();
        let task = create_task(
            &mut conn,
            NewTaskInput {
                list_id: list.id,
                title: "Task".into(),
                manual_lane: PlanningLane::Today,
                est_seconds: None,
            },
            t0,
        )
        .unwrap();
        let (session, receipt) = create_with_undo(&mut conn, task.id, t0, t1, 60, t1).unwrap();
        let mut slot = None;
        publish_history_undo(&mut slot, receipt, "add");
        let old = slot.as_ref().unwrap().notice.token.clone();
        let (_, _, receipt) =
            set_non_live_task_time_taken_with_undo(&mut conn, task.id, list.id, 60, 75, t2)
                .unwrap();
        publish_history_undo(&mut slot, receipt.unwrap(), "adjustment");
        let latest = slot.as_ref().unwrap().notice.token.clone();
        assert_ne!(old, latest);
        assert!(
            matches!(history_undo_for_token(&slot, &old), Err(error) if error.code == "HISTORY_UNDO_STALE")
        );
        assert_eq!(slot.as_ref().unwrap().notice.token, latest);
        history_undo_for_token(&slot, &latest)
            .unwrap()
            .receipt
            .undo(&mut conn, t3)
            .unwrap();
        slot = None;
        assert!(history_undo_for_token(&slot, &latest).is_err());
        assert_eq!(
            crate::persistence::sessions::get_session(&conn, session.id).unwrap(),
            session
        );
        assert_eq!(
            crate::persistence::task_metadata::task_time_taken_seconds(&conn, task.id).unwrap(),
            60
        );
    }

    #[test]
    fn locked_manual_write_yields_and_commits_once_before_returning() {
        use std::future::Future;
        use std::sync::mpsc;
        use std::task::{Context, Poll, Waker};
        use std::time::Duration;

        let path =
            std::env::temp_dir().join(format!("narro-manual-write-{}.db", uuid::Uuid::new_v4()));
        let owner = rusqlite::Connection::open(&path).expect("open lock owner");
        owner
            .execute_batch(
                "PRAGMA journal_mode=DELETE;
             CREATE TABLE owned_write_ledger(id TEXT PRIMARY KEY, seconds INTEGER NOT NULL);
             BEGIN EXCLUSIVE;",
            )
            .expect("hold exclusive lock");
        let worker_path = path.clone();
        let caller = std::thread::current().id();
        let (started_tx, started_rx) = mpsc::channel();
        let (finished_tx, finished_rx) = mpsc::channel();
        let mut pending = Box::pin(run_manual_session_write(move || {
            let map = |error: rusqlite::Error| {
                CommandError::new("REPORT_SESSION_WRITE_FAILED", error.to_string())
            };
            let mut worker = rusqlite::Connection::open(worker_path).map_err(map)?;
            worker.busy_timeout(Duration::from_secs(3)).map_err(map)?;
            started_tx
                .send(std::thread::current().id())
                .expect("worker started");
            let transaction = worker.transaction().map_err(map)?;
            transaction
                .execute(
                    "INSERT INTO owned_write_ledger VALUES('owned-session',60)",
                    [],
                )
                .map_err(map)?;
            transaction.commit().map_err(map)?;
            finished_tx.send(()).expect("committed");
            Ok("owned-session")
        }));
        let mut context = Context::from_waker(Waker::noop());
        assert!(matches!(pending.as_mut().poll(&mut context), Poll::Pending));
        assert_ne!(
            started_rx
                .recv_timeout(Duration::from_secs(2))
                .expect("start"),
            caller
        );
        assert!(matches!(pending.as_mut().poll(&mut context), Poll::Pending));
        assert_eq!(finished_rx.try_recv(), Err(mpsc::TryRecvError::Empty));
        owner.execute_batch("ROLLBACK").expect("release lock");
        assert_eq!(
            tauri::async_runtime::block_on(pending).expect("committed result"),
            "owned-session"
        );
        let actual: (i64, i64) = owner
            .query_row(
                "SELECT COUNT(*), SUM(seconds) FROM owned_write_ledger",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .expect("read durable result");
        assert_eq!(actual, (1, 60));
        drop(owner);
        std::fs::remove_file(path).expect("remove owned test database");
    }

    #[test]
    fn manual_write_worker_preserves_domain_errors() {
        let expected = CommandError::invalid_argument("durationSeconds", "must be positive");
        let returned = expected.clone();
        let result: CommandResult<()> =
            tauri::async_runtime::block_on(run_manual_session_write(move || Err(returned)));
        assert_eq!(result, Err(expected));
    }

    #[test]
    fn sessions_csv_filename_matches_the_inclusive_athens_range() {
        let name = report_export_file_stem(
            "narro-sessions",
            "2026-11-07T22:00:00Z",
            "2026-12-08T22:00:00Z",
            "Europe/Athens",
        )
        .unwrap();
        assert_eq!(name, "narro-sessions-2026-11-08-to-2026-12-08");
    }

    #[test]
    fn overview_pdf_filename_uses_inclusive_local_dates_and_dst() {
        for (start, end, zone, expected) in [
            (
                "2026-09-13T21:00:00Z",
                "2026-10-14T21:00:00Z",
                "Europe/Athens",
                "narro-overview-2026-09-14-to-2026-10-14",
            ),
            (
                "2026-10-01T00:00:00Z",
                "2026-10-02T00:00:00Z",
                "UTC",
                "narro-overview-2026-10-01-to-2026-10-01",
            ),
            (
                "2026-03-08T08:00:00Z",
                "2026-03-09T07:00:00Z",
                "America/Los_Angeles",
                "narro-overview-2026-03-08-to-2026-03-08",
            ),
            (
                "2026-03-28T22:00:00Z",
                "2026-03-29T21:00:00Z",
                "Europe/Athens",
                "narro-overview-2026-03-29-to-2026-03-29",
            ),
            (
                "2026-10-24T21:00:00Z",
                "2026-10-25T22:00:00Z",
                "Europe/Athens",
                "narro-overview-2026-10-25-to-2026-10-25",
            ),
        ] {
            assert_eq!(
                report_export_file_stem("narro-overview", start, end, zone).unwrap(),
                expected
            );
        }
        assert!(
            report_export_file_stem("narro-overview", "bad", "2026-10-02T00:00:00Z", "UTC")
                .is_err()
        );
        assert!(report_export_file_stem(
            "narro-overview",
            "2026-10-02T00:00:00Z",
            "2026-10-01T00:00:00Z",
            "UTC"
        )
        .is_err());
        assert!(report_export_file_stem(
            "narro-overview",
            "2026-10-01T00:00:00Z",
            "2026-10-02T00:00:00Z",
            "../bad"
        )
        .is_err());
    }

    #[test]
    fn report_argument_parsers_reject_invalid_identities() {
        assert_eq!(
            parse_list_ids(vec!["bad".into()]).unwrap_err().code,
            "INVALID_ARGUMENT"
        );
        let list_id = ListId::generate();
        assert_eq!(
            parse_list_ids(vec![list_id.to_string(), list_id.to_string()])
                .expect("deduplicate list filters"),
            vec![list_id]
        );
        assert_eq!(parse_task_id("bad").unwrap_err().code, "INVALID_ARGUMENT");
        assert_eq!(
            parse_session_id("bad").unwrap_err().code,
            "INVALID_ARGUMENT"
        );
    }

    #[test]
    fn report_errors_have_stable_read_and_mutation_classes() {
        assert_eq!(
            map_reporting_error(ReportingError::EmptyOrReversedRange).code,
            "INVALID_ARGUMENT"
        );
        assert_eq!(
            map_reporting_error(ReportingError::InvalidDisplayTimezone("Bad/Zone".into())).code,
            "INVALID_ARGUMENT"
        );

        let session_id = SessionId::generate();
        assert_eq!(
            map_session_error(SessionStoreError::OpenSessionMutation(session_id)).code,
            "REPORT_SESSION_LIVE"
        );
        assert_eq!(
            map_session_error(SessionStoreError::NotFound(session_id)).code,
            "REPORT_SESSION_STALE"
        );
        assert_eq!(
            map_session_error(SessionStoreError::StaleVersion {
                expected: "old".into(),
                actual: "new".into(),
            })
            .code,
            "REPORT_SESSION_STALE"
        );
    }

    #[test]
    fn overview_payload_serializes_u64_accounting_values_losslessly_as_strings() {
        let summary = ReportOverviewSummaryPayload::from(ReportOverviewSummary {
            total_work_days: u64::MAX,
            total_tasks_done: u64::MAX - 1,
            average_tasks_per_work_day: Some(1.5),
            total_time_seconds: u64::MAX - 2,
            average_time_per_work_day_seconds: Some(2.5),
            average_time_per_task_seconds: Some(3.5),
        });
        let value = serde_json::to_value(summary).expect("serialize overview summary");
        assert_eq!(
            value["totalWorkDays"],
            serde_json::Value::String(u64::MAX.to_string())
        );
        assert_eq!(
            value["totalTasksDone"],
            serde_json::Value::String((u64::MAX - 1).to_string())
        );
        assert_eq!(
            value["totalTimeSeconds"],
            serde_json::Value::String((u64::MAX - 2).to_string())
        );
    }

    #[test]
    fn sessions_payload_serializes_large_ordinals_losslessly_as_strings() {
        let row = ReportSessionsRowPayload {
            period_seconds: None,
            unallocated_period_seconds: None,
            session: ReportSessionPayload {
                id: SessionId::generate().to_string(),
                task_id: Some(TaskId::generate().to_string()),
                task_title: Some("Task".into()),
                list_id: Some(ListId::generate().to_string()),
                list_title: Some("List".into()),
                kind: SessionKind::Work,
                source: SessionSource::Focus,
                started_at: "2026-09-30T10:00:00Z".into(),
                ended_at: "2026-09-30T11:00:00Z".into(),
                duration_seconds: "3600".into(),
                updated_at: "2026-09-30T11:00:00Z".into(),
                task_archived: false,
                list_archived: false,
            },
            task_session_ordinal: Some(u64::MAX.to_string()),
        };
        let value = serde_json::to_value(row).expect("serialize Sessions row");
        assert_eq!(
            value["taskSessionOrdinal"],
            serde_json::Value::String(u64::MAX.to_string())
        );
    }

    #[test]
    fn sessions_csv_is_utf8_excel_safe_and_preserves_break_semantics() {
        let work = ReportSessionsRowPayload {
            period_seconds: Some("1800".into()),
            unallocated_period_seconds: Some("0".into()),
            session: ReportSessionPayload {
                id: SessionId::generate().to_string(),
                task_id: Some(TaskId::generate().to_string()),
                task_title: Some("=SUM(1,2), \"quoted\"\nline".into()),
                list_id: Some(ListId::generate().to_string()),
                list_title: Some("@Planning".into()),
                kind: SessionKind::Work,
                source: SessionSource::Manual,
                started_at: "2026-09-30T10:00:00Z".into(),
                ended_at: "2026-09-30T11:00:00Z".into(),
                duration_seconds: "3600".into(),
                updated_at: "2026-09-30T11:00:00Z".into(),
                task_archived: false,
                list_archived: false,
            },
            task_session_ordinal: Some("3".into()),
        };
        let break_row = ReportSessionsRowPayload {
            period_seconds: Some("600".into()),
            unallocated_period_seconds: Some("0".into()),
            session: ReportSessionPayload {
                id: SessionId::generate().to_string(),
                task_id: None,
                task_title: None,
                list_id: None,
                list_title: None,
                kind: SessionKind::Break,
                source: SessionSource::Focus,
                started_at: "2026-09-30T11:00:00Z".into(),
                ended_at: "2026-09-30T11:10:00Z".into(),
                duration_seconds: "600".into(),
                updated_at: "2026-09-30T11:10:00Z".into(),
                task_archived: false,
                list_archived: false,
            },
            task_session_ordinal: None,
        };
        let csv = sessions_csv(&ReportSessionsPayload {
            classification: Default::default(),
            period_credit: crate::reporting::ReportPeriodCredit::default().into(),
            adjustments: vec![ReportTimeAdjustmentPayload {
                id: "1".into(),
                task_id: "task".into(),
                list_id: "list".into(),
                delta_seconds: "-15".into(),
                occurred_at: "2026-09-30T12:00:00Z".into(),
                provenance: "manual".into(),
            }],
            summary: ReportSessionsSummaryPayload {
                total_focus_seconds: "3600".into(),
                total_tasks: "1".into(),
                total_sessions: "2".into(),
            },
            rows: vec![work, break_row],
        });

        assert!(csv.starts_with('\u{feff}'));
        assert!(csv.contains("\"3\",\"work\""));
        assert!(csv.contains("\"'=SUM(1,2), \"\"quoted\"\"\nline\""));
        assert!(csv.contains("\"'@Planning\""));
        assert!(csv.contains("\"\",\"break\",\"\",\"\""));
        assert!(csv.contains("\"3600\",\"manual\",\"1800\",\"0\""));
        assert!(csv.contains("\"manual\",\"-15\",\"\",\"task\",\"list\""));
        assert!(csv.ends_with("\r\n"));
    }

    #[test]
    fn report_payload_serializes_large_durations_losslessly_as_strings() {
        let payload = ReportSessionMutationPayload {
            affected_task_ids: None,
            id: SessionId::generate().to_string(),
            task_id: Some(TaskId::generate().to_string()),
            kind: SessionKind::Work,
            started_at: "2026-09-30T10:00:00Z".into(),
            ended_at: Some("2026-09-30T11:00:00Z".into()),
            duration_seconds: u64::MAX.to_string(),
            source: SessionSource::Edit,
            created_at: "2026-09-30T10:00:00Z".into(),
            updated_at: "2026-09-30T11:00:00Z".into(),
        };

        let value = serde_json::to_value(payload).expect("serialize report session payload");
        assert_eq!(
            value["durationSeconds"],
            serde_json::Value::String(u64::MAX.to_string())
        );
        assert!(value["taskId"].as_str().is_some());
    }
}
