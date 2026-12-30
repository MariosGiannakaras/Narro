use crate::domain::ids::{ListId, SessionId, TaskId};
use crate::domain::sessions::{SessionKind, SessionSource};
use crate::persistence::session_intervals::{interval_history_by_id, SessionIntervalHistory};
use chrono::{DateTime, Datelike, FixedOffset, NaiveDate};
use jiff::{tz::TimeZone, Timestamp};
use rusqlite::{Connection, Row, Transaction};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use std::fmt::{Display, Formatter};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ReportRange {
    pub start_at: String,
    pub end_at: String,
    pub list_ids: Vec<ListId>,
}

impl ReportRange {
    fn includes_list(&self, list_id: Option<ListId>) -> bool {
        self.list_ids.is_empty()
            || list_id
                .map(|id| self.list_ids.contains(&id))
                .unwrap_or(false)
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ReportSessionRow {
    pub id: SessionId,
    pub task_id: Option<TaskId>,
    pub task_title: Option<String>,
    pub list_id: Option<ListId>,
    pub list_title: Option<String>,
    pub kind: SessionKind,
    pub source: SessionSource,
    pub started_at: String,
    pub ended_at: String,
    pub duration_seconds: u64,
    pub updated_at: String,
    pub task_archived: bool,
    pub list_archived: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ReportCompletedTaskRow {
    pub task_id: TaskId,
    pub list_id: ListId,
    pub task_title: String,
    pub list_title: String,
    pub est_seconds: Option<u32>,
    /// First positive pre-work estimate; legacy or unestimated tasks are excluded from Accuracy.
    pub original_est_seconds: Option<u32>,
    pub original_est_state: String,
    pub completed_at: String,
    pub time_taken_seconds: u64,
    /// Reconstructed from current canonical history up to this completion.
    /// None means historical credit cannot be placed reliably at the cutoff.
    #[serde(default)]
    pub accuracy_actual_seconds: Option<u64>,
    pub task_archived: bool,
    pub list_archived: bool,
}

/// Complete intervals remain intact; downstream period aggregations intersect
/// observed spans with the requested range, never count a session twice.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ReportTimeSession {
    pub session: ReportSessionRow,
    pub history: SessionIntervalHistory,
    /// Unallocated credit belongs to the legacy start-day bucket only.
    pub start_in_range: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ReportTimeAdjustment {
    pub id: i64,
    pub task_id: TaskId,
    pub list_id: ListId,
    pub delta_seconds: String,
    pub occurred_at: String,
    pub provenance: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct ReportTimeBasis {
    pub sessions: Vec<ReportTimeSession>,
    pub adjustments: Vec<ReportTimeAdjustment>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ReportHistorySnapshot {
    pub range: ReportRange,
    pub sessions: Vec<ReportSessionRow>,
    pub completed_tasks: Vec<ReportCompletedTaskRow>,
    #[serde(default)]
    pub time_basis: ReportTimeBasis,
}

/// Period credit separates located work from legacy/unallocated credit.
/// Corrections are signed and never manufacture a timed interval.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct ReportPeriodCredit {
    pub observed_work_seconds: u64,
    pub unallocated_work_seconds: u64,
    pub observed_break_seconds: u64,
    pub unallocated_break_seconds: u64,
    pub adjustment_seconds: i128,
}

impl ReportPeriodCredit {
    pub fn recorded_work_seconds(&self) -> Result<u64, ReportingError> {
        self.observed_work_seconds
            .checked_add(self.unallocated_work_seconds)
            .ok_or(ReportingError::AggregationOverflow)
    }

    pub fn recorded_break_seconds(&self) -> Result<u64, ReportingError> {
        self.observed_break_seconds
            .checked_add(self.unallocated_break_seconds)
            .ok_or(ReportingError::AggregationOverflow)
    }

    pub fn corrected_work_seconds(&self) -> Result<i128, ReportingError> {
        i128::from(self.observed_work_seconds)
            .checked_add(i128::from(self.unallocated_work_seconds))
            .and_then(|seconds| seconds.checked_add(self.adjustment_seconds))
            .ok_or(ReportingError::AggregationOverflow)
    }
}

/// Compute cumulative credit on the original span, then subtract its two
/// boundary values. Adjacent ranges partition the stored integer seconds
/// exactly, including fractional-second observations and sampling jitter.
fn observed_span_credit(
    span: &crate::persistence::session_intervals::SessionInterval,
    range: &ValidatedRange,
) -> Result<u64, ReportingError> {
    let parse_bound = |value: &Option<String>, field: &'static str| {
        parse_stored_timestamp(field, value.as_deref().unwrap_or(""))
    };
    let start = parse_bound(&span.started_at, "interval.started_at")?;
    let end = parse_bound(&span.ended_at, "interval.ended_at")?;
    let nanos = |value: DateTime<FixedOffset>| {
        i128::from(value.timestamp()) * 1_000_000_000 + i128::from(value.timestamp_subsec_nanos())
    };
    let start = nanos(start);
    let end = nanos(end);
    let length = end - start;
    if length <= 0 {
        return Err(ReportingError::CorruptTimestamp {
            field: "interval.ended_at",
            value: span.ended_at.clone().unwrap_or_default(),
        });
    }
    let cumulative = |bound: DateTime<FixedOffset>| -> Result<i128, ReportingError> {
        let elapsed = (nanos(bound) - start).clamp(0, length);
        i128::from(span.credited_seconds)
            .checked_mul(elapsed)
            .map(|scaled| scaled / length)
            .ok_or(ReportingError::AggregationOverflow)
    };
    u64::try_from(cumulative(range.end)? - cumulative(range.start)?)
        .map_err(|_| ReportingError::AggregationOverflow)
}

fn session_period_credit(
    row: &ReportTimeSession,
    range: &ValidatedRange,
) -> Result<(u64, u64), ReportingError> {
    let mut observed = 0u64;
    for span in row.history.intervals.iter().filter(|span| span.observed) {
        checked_aggregate_add(&mut observed, observed_span_credit(span, range)?)?;
    }
    let start = parse_stored_timestamp("session.started_at", &row.session.started_at)?;
    let unallocated = if start >= range.start && start < range.end {
        row.history.unallocated_seconds
    } else {
        0
    };
    Ok((observed, unallocated))
}

impl ReportHistorySnapshot {
    /// Aggregate the canonical snapshot over its original half-open range.
    /// No per-tag joins or lifetime balances enter these period totals.
    pub fn period_credit(&self) -> Result<ReportPeriodCredit, ReportingError> {
        let range = validate_range(&self.range)?;
        let mut result = ReportPeriodCredit::default();
        for row in &self.time_basis.sessions {
            let (observed, unallocated) = session_period_credit(row, &range)?;
            result.add_session_credit(row.session.kind, observed, unallocated)?;
        }
        for adjustment in &self.time_basis.adjustments {
            let occurred =
                parse_stored_timestamp("adjustment.occurred_at", &adjustment.occurred_at)?;
            if occurred >= range.start && occurred < range.end {
                result.add_adjustment(adjustment_delta(adjustment)?)?;
            }
        }
        result.corrected_work_seconds()?;
        Ok(result)
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ReportOverviewSummary {
    pub total_work_days: u64,
    pub total_tasks_done: u64,
    pub average_tasks_per_work_day: Option<f64>,
    pub total_time_seconds: u64,
    pub average_time_per_work_day_seconds: Option<f64>,
    pub average_time_per_task_seconds: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ReportDailySeriesPoint {
    pub local_date: String,
    pub period_credit: ReportPeriodCredit,
    pub task_seconds: u64,
    pub break_seconds: u64,
    pub total_seconds: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ReportProductiveSummary {
    pub local_hour_start: Option<u8>,
    pub weekday_from_monday: Option<u8>,
    pub month_key: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ReportTimeByListRow {
    pub list_id: ListId,
    pub list_title: String,
    pub work_seconds: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ReportCompletionTimingKind {
    Early,
    OnTime,
    Late,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ReportCompletionTiming {
    pub kind: ReportCompletionTimingKind,
    pub difference_seconds: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ReportDoneTaskInsight {
    pub task: ReportCompletedTaskRow,
    pub timing: Option<ReportCompletionTiming>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ReportPunctualitySummary {
    pub early_seconds: u64,
    pub late_seconds: u64,
    pub early_percent: Option<f64>,
    pub late_percent: Option<f64>,
}

/// Estimate accuracy is counted per eligible completed task, not weighted by
/// duration or the current editable estimate. Percentages use the eligible sample.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct ReportPlanningAccuracy {
    pub early_count: u64,
    pub within_count: u64,
    pub late_count: u64,
    pub eligible_count: u64,
    pub excluded_count: u64,
}

pub fn planning_accuracy(
    tasks: &[ReportCompletedTaskRow],
) -> Result<ReportPlanningAccuracy, ReportingError> {
    let mut result = ReportPlanningAccuracy::default();
    for task in tasks {
        let Some(estimate) = task.original_est_seconds.filter(|value| *value > 0) else {
            checked_aggregate_add(&mut result.excluded_count, 1)?;
            continue;
        };
        if task.original_est_state != "known" {
            checked_aggregate_add(&mut result.excluded_count, 1)?;
            continue;
        }
        // Cross multiply before rounding. u128 safely holds u64 seconds * 100.
        let Some(actual) = task.accuracy_actual_seconds else {
            checked_aggregate_add(&mut result.excluded_count, 1)?;
            continue;
        };
        let actual = u128::from(actual) * 100;
        let estimate = u128::from(estimate);
        let bucket = if actual < estimate * 90 {
            &mut result.early_count
        } else if actual > estimate * 110 {
            &mut result.late_count
        } else {
            &mut result.within_count
        };
        checked_aggregate_add(bucket, 1)?;
        checked_aggregate_add(&mut result.eligible_count, 1)?;
    }
    Ok(result)
}

/// Daily weekday averages include every represented day of that weekday
/// in the period, including days with no recorded work. Hour durations
/// exclude unallocated credit and signed corrections.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ReportFocusPatterns {
    pub weekday_average_seconds: [Option<f64>; 7],
    pub weekday_day_counts: [u64; 7],
    pub observed_work_by_hour: [u64; 24],
    pub work_starts_by_hour: [u64; 24],
}

fn focus_patterns(
    attribution: &ReportPeriodAttribution,
) -> Result<ReportFocusPatterns, ReportingError> {
    let mut weekday_day_counts = [0u64; 7];
    let mut weekday_work_seconds = [0u64; 7];
    for (date, day) in &attribution.days {
        let local = NaiveDate::parse_from_str(date, "%Y-%m-%d")
            .map_err(|_| ReportingError::TimezoneConversionFailed(date.clone()))?;
        let weekday = local.weekday().num_days_from_monday() as usize;
        checked_aggregate_add(&mut weekday_day_counts[weekday], 1)?;
        checked_aggregate_add(
            &mut weekday_work_seconds[weekday],
            day.credit.recorded_work_seconds()?,
        )?;
    }
    Ok(ReportFocusPatterns {
        weekday_average_seconds: std::array::from_fn(|index| {
            ratio(weekday_work_seconds[index], weekday_day_counts[index])
        }),
        weekday_day_counts,
        observed_work_by_hour: attribution.work_by_hour,
        work_starts_by_hour: attribution.work_starts_by_hour,
    })
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ReportOverview {
    pub classification: ReportClassificationOptions,
    pub classified_time: ReportClassifiedTime,
    pub habits: Vec<ReportHabitAnalytics>,
    pub comparison: Option<ReportPeriodComparison>,
    pub planned_actual: Vec<ReportPlannedActualDay>,
    pub activity_calendar: Option<ReportActivityCalendar>,
    pub period_credit: ReportPeriodCredit,
    pub focus_patterns: ReportFocusPatterns,
    pub planning_accuracy: ReportPlanningAccuracy,
    pub summary: ReportOverviewSummary,
    pub daily_series: Vec<ReportDailySeriesPoint>,
    pub productive: ReportProductiveSummary,
    pub time_by_list: Vec<ReportTimeByListRow>,
    pub done_tasks: Vec<ReportDoneTaskInsight>,
    pub punctuality: ReportPunctualitySummary,
}

#[derive(Debug)]
pub enum ReportingError {
    Sqlite(rusqlite::Error),
    InvalidRangeTimestamp(&'static str),
    EmptyOrReversedRange,
    CorruptIdentity { field: &'static str, value: String },
    CorruptToken { field: &'static str, value: String },
    CorruptTimestamp { field: &'static str, value: String },
    CorruptDuration(i64),
    CorruptEstimate(i64),
    CorruptTimeTaken(i64),
    TimeTakenOverflow,
    AggregationOverflow,
    DailySeriesRangeTooLong,
    InvalidDisplayTimezone(String),
    TimezoneConversionFailed(String),
    MissingJoinedTask(SessionId),
    MissingJoinedList(TaskId),
}

impl Display for ReportingError {
    fn fmt(&self, formatter: &mut Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Sqlite(error) => write!(formatter, "reporting query failed: {error}"),
            Self::InvalidRangeTimestamp(field) => {
                write!(formatter, "report {field} must be an RFC 3339 timestamp")
            }
            Self::EmptyOrReversedRange => {
                formatter.write_str("report range end must be after its start")
            }
            Self::CorruptIdentity { field, value } => {
                write!(
                    formatter,
                    "stored report {field} identity is invalid: {value}"
                )
            }
            Self::CorruptToken { field, value } => {
                write!(formatter, "stored report {field} token is invalid: {value}")
            }
            Self::CorruptTimestamp { field, value } => {
                write!(
                    formatter,
                    "stored report {field} timestamp is invalid: {value}"
                )
            }
            Self::CorruptDuration(value) => {
                write!(
                    formatter,
                    "stored report session duration is invalid: {value}"
                )
            }
            Self::CorruptEstimate(value) => {
                write!(formatter, "stored report task estimate is invalid: {value}")
            }
            Self::CorruptTimeTaken(value) => {
                write!(
                    formatter,
                    "stored report task time taken is invalid: {value}"
                )
            }
            Self::TimeTakenOverflow => formatter.write_str("report task time taken overflowed"),
            Self::AggregationOverflow => formatter.write_str("report aggregation overflowed"),
            Self::DailySeriesRangeTooLong => {
                formatter.write_str("report calendar range exceeds 3660 days")
            }
            Self::InvalidDisplayTimezone(value) => {
                write!(formatter, "report display timezone is invalid: {value}")
            }
            Self::TimezoneConversionFailed(value) => {
                write!(formatter, "report timezone conversion failed: {value}")
            }
            Self::MissingJoinedTask(id) => {
                write!(formatter, "report session task is missing: {id}")
            }
            Self::MissingJoinedList(id) => {
                write!(formatter, "report task list is missing for task: {id}")
            }
        }
    }
}

impl std::error::Error for ReportingError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Sqlite(error) => Some(error),
            _ => None,
        }
    }
}

impl From<rusqlite::Error> for ReportingError {
    fn from(value: rusqlite::Error) -> Self {
        Self::Sqlite(value)
    }
}

struct ValidatedRange {
    start: DateTime<FixedOffset>,
    end: DateTime<FixedOffset>,
}

fn validate_range(range: &ReportRange) -> Result<ValidatedRange, ReportingError> {
    let start = DateTime::parse_from_rfc3339(&range.start_at)
        .map_err(|_| ReportingError::InvalidRangeTimestamp("start_at"))?;
    let end = DateTime::parse_from_rfc3339(&range.end_at)
        .map_err(|_| ReportingError::InvalidRangeTimestamp("end_at"))?;
    if end <= start {
        return Err(ReportingError::EmptyOrReversedRange);
    }
    Ok(ValidatedRange { start, end })
}

fn parse_stored_timestamp(
    field: &'static str,
    value: &str,
) -> Result<DateTime<FixedOffset>, ReportingError> {
    DateTime::parse_from_rfc3339(value).map_err(|_| ReportingError::CorruptTimestamp {
        field,
        value: value.to_owned(),
    })
}

fn parse_session_id(value: String) -> Result<SessionId, ReportingError> {
    SessionId::parse_str(&value).map_err(|_| ReportingError::CorruptIdentity {
        field: "session",
        value,
    })
}

fn parse_task_id(field: &'static str, value: String) -> Result<TaskId, ReportingError> {
    TaskId::parse_str(&value).map_err(|_| ReportingError::CorruptIdentity { field, value })
}

fn parse_list_id(value: String) -> Result<ListId, ReportingError> {
    ListId::parse_str(&value).map_err(|_| ReportingError::CorruptIdentity {
        field: "list",
        value,
    })
}

#[derive(Debug)]
struct RawSessionRow {
    id: String,
    task_id: Option<String>,
    task_title: Option<String>,
    list_id: Option<String>,
    list_title: Option<String>,
    kind: String,
    source: String,
    started_at: String,
    ended_at: String,
    duration_seconds: i64,
    updated_at: String,
    task_archived_at: Option<String>,
    list_archived_at: Option<String>,
}

fn raw_session_row(row: &Row<'_>) -> rusqlite::Result<RawSessionRow> {
    Ok(RawSessionRow {
        id: row.get(0)?,
        task_id: row.get(1)?,
        task_title: row.get(2)?,
        list_id: row.get(3)?,
        list_title: row.get(4)?,
        kind: row.get(5)?,
        source: row.get(6)?,
        started_at: row.get(7)?,
        ended_at: row.get(8)?,
        duration_seconds: row.get(9)?,
        updated_at: row.get(10)?,
        task_archived_at: row.get(11)?,
        list_archived_at: row.get(12)?,
    })
}

fn decode_session_row(raw: RawSessionRow) -> Result<ReportSessionRow, ReportingError> {
    let id = parse_session_id(raw.id)?;
    parse_stored_timestamp("session.started_at", &raw.started_at)?;
    parse_stored_timestamp("session.ended_at", &raw.ended_at)?;
    parse_stored_timestamp("session.updated_at", &raw.updated_at)?;

    let kind = SessionKind::parse(&raw.kind).ok_or_else(|| ReportingError::CorruptToken {
        field: "session.kind",
        value: raw.kind.clone(),
    })?;
    let source = SessionSource::parse(&raw.source).ok_or_else(|| ReportingError::CorruptToken {
        field: "session.source",
        value: raw.source.clone(),
    })?;
    if raw.duration_seconds < 0 {
        return Err(ReportingError::CorruptDuration(raw.duration_seconds));
    }

    let task_id = raw
        .task_id
        .map(|value| parse_task_id("task", value))
        .transpose()?;
    let list_id = raw.list_id.map(parse_list_id).transpose()?;
    if kind == SessionKind::Work && task_id.is_none() {
        return Err(ReportingError::MissingJoinedTask(id));
    }
    if task_id.is_some()
        && (raw.task_title.is_none() || list_id.is_none() || raw.list_title.is_none())
    {
        return Err(ReportingError::MissingJoinedTask(id));
    }

    Ok(ReportSessionRow {
        id,
        task_id,
        task_title: raw.task_title,
        list_id,
        list_title: raw.list_title,
        kind,
        source,
        started_at: raw.started_at,
        ended_at: raw.ended_at,
        duration_seconds: u64::try_from(raw.duration_seconds)
            .map_err(|_| ReportingError::CorruptDuration(raw.duration_seconds))?,
        updated_at: raw.updated_at,
        task_archived: raw.task_archived_at.is_some(),
        list_archived: raw.list_archived_at.is_some(),
    })
}

#[derive(Debug)]
struct RawCompletedTaskRow {
    task_id: String,
    list_id: String,
    task_title: String,
    list_title: String,
    est_seconds: Option<i64>,
    original_est_seconds: Option<i64>,
    original_est_state: String,
    completed_at: String,
    manual_adjustment_seconds: i64,
    work_seconds: i64,
    task_archived_at: Option<String>,
    list_archived_at: Option<String>,
}

fn raw_completed_task_row(row: &Row<'_>) -> rusqlite::Result<RawCompletedTaskRow> {
    Ok(RawCompletedTaskRow {
        task_id: row.get(0)?,
        list_id: row.get(1)?,
        task_title: row.get(2)?,
        list_title: row.get(3)?,
        est_seconds: row.get(4)?,
        completed_at: row.get(5)?,
        manual_adjustment_seconds: row.get(6)?,
        work_seconds: row.get(7)?,
        task_archived_at: row.get(8)?,
        list_archived_at: row.get(9)?,
        original_est_seconds: row.get(10)?,
        original_est_state: row.get(11)?,
    })
}

fn decode_completed_task_row(
    raw: RawCompletedTaskRow,
    validated: &ValidatedRange,
) -> Result<Option<ReportCompletedTaskRow>, ReportingError> {
    let completed = parse_stored_timestamp("task.completed_at", &raw.completed_at)?;
    if completed < validated.start || completed >= validated.end {
        return Ok(None);
    }

    let task_id = parse_task_id("task", raw.task_id)?;
    let list_id = parse_list_id(raw.list_id)?;
    let est_seconds = match raw.est_seconds {
        Some(value) if value > 0 => {
            Some(u32::try_from(value).map_err(|_| ReportingError::CorruptEstimate(value))?)
        }
        Some(value) => return Err(ReportingError::CorruptEstimate(value)),
        None => None,
    };
    let original_est_seconds = match raw.original_est_seconds {
        Some(value) if value > 0 => {
            Some(u32::try_from(value).map_err(|_| ReportingError::CorruptEstimate(value))?)
        }
        Some(value) => return Err(ReportingError::CorruptEstimate(value)),
        None => None,
    };
    if raw.work_seconds < 0 {
        return Err(ReportingError::CorruptTimeTaken(raw.work_seconds));
    }
    let effective = raw
        .work_seconds
        .checked_add(raw.manual_adjustment_seconds)
        .ok_or(ReportingError::TimeTakenOverflow)?;
    if effective < 0 {
        return Err(ReportingError::CorruptTimeTaken(effective));
    }

    Ok(Some(ReportCompletedTaskRow {
        task_id,
        list_id,
        task_title: raw.task_title,
        list_title: raw.list_title,
        est_seconds,
        original_est_seconds,
        original_est_state: raw.original_est_state,
        completed_at: raw.completed_at,
        time_taken_seconds: u64::try_from(effective)
            .map_err(|_| ReportingError::TimeTakenOverflow)?,
        accuracy_actual_seconds: None,
        task_archived: raw.task_archived_at.is_some(),
        list_archived: raw.list_archived_at.is_some(),
    }))
}

fn report_sessions(
    conn: &Connection,
    range: &ReportRange,
    validated: &ValidatedRange,
) -> Result<(Vec<ReportSessionRow>, Vec<ReportTimeSession>), ReportingError> {
    let mut statement = conn.prepare(
        "SELECT
            s.id,
            s.task_id,
            t.title,
            COALESCE(t.list_id, s.break_list_id),
            l.title,
            s.kind,
            s.source,
            s.started_at,
            s.ended_at,
            s.duration_seconds,
            s.updated_at,
            t.archived_at,
            l.archived_at
         FROM sessions s
         LEFT JOIN tasks t ON t.id = s.task_id
         LEFT JOIN lists l ON l.id = COALESCE(t.list_id, s.break_list_id)
         WHERE s.ended_at IS NOT NULL AND s.duration_seconds > 0
         ORDER BY s.started_at, s.id",
    )?;
    let rows = statement.query_map([], raw_session_row)?;
    let mut result = Vec::new();
    let mut basis = Vec::new();
    for row in rows {
        let session = decode_session_row(row?)?;
        if !range.includes_list(session.list_id) {
            continue;
        }
        let start = parse_stored_timestamp("session.started_at", &session.started_at)?;
        let end = parse_stored_timestamp("session.ended_at", &session.ended_at)?;
        let start_in_range = start >= validated.start && start < validated.end;
        // Keep the existing start-based view until P7 switches every
        // aggregate/export together. The canonical basis also finds crossing spans.
        if !start_in_range && (end <= validated.start || start >= validated.end) {
            continue;
        }
        let history = interval_history_by_id(conn, session.id, session.duration_seconds)?;
        let mut overlaps = false;
        for span in history.intervals.iter().filter(|span| span.observed) {
            if let (Some(from), Some(to)) = (&span.started_at, &span.ended_at) {
                let from = parse_stored_timestamp("interval.started_at", from)?;
                let to = parse_stored_timestamp("interval.ended_at", to)?;
                overlaps |= from < validated.end && to > validated.start;
            }
        }
        if start_in_range {
            result.push(session.clone());
        }
        if start_in_range || overlaps {
            basis.push(ReportTimeSession {
                session,
                history,
                start_in_range,
            });
        }
    }
    Ok((result, basis))
}

fn report_adjustments(
    conn: &Connection,
    range: &ReportRange,
    validated: &ValidatedRange,
) -> Result<Vec<ReportTimeAdjustment>, ReportingError> {
    let mut statement = conn.prepare(
        "SELECT a.id, a.task_id, t.list_id, a.balance_before, a.balance_after, a.occurred_at, a.provenance
         FROM task_time_adjustments a JOIN tasks t ON t.id = a.task_id
         WHERE a.occurred_at IS NOT NULL ORDER BY a.id",
    )?;
    let rows = statement.query_map([], |row| {
        Ok((
            row.get::<_, i64>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, String>(2)?,
            row.get::<_, i64>(3)?,
            row.get::<_, i64>(4)?,
            row.get::<_, String>(5)?,
            row.get::<_, String>(6)?,
        ))
    })?;
    let mut result = Vec::new();
    for row in rows {
        let (id, task, list, before, after, occurred_at, provenance) = row?;
        let date = parse_stored_timestamp("adjustment.occurred_at", &occurred_at)?;
        if date < validated.start || date >= validated.end {
            continue;
        }
        let list_id = parse_list_id(list)?;
        if !range.includes_list(Some(list_id)) {
            continue;
        }
        result.push(ReportTimeAdjustment {
            id,
            task_id: parse_task_id("task", task)?,
            list_id,
            delta_seconds: (i128::from(after) - i128::from(before)).to_string(),
            occurred_at,
            provenance,
        });
    }
    Ok(result)
}

/// Use the current history ledger, not the current lifetime total. Historical
/// edits are reflected, but work after completion and later dated adjustments
/// are not. Ambiguous credit crossing the cutoff or undated adjustments make
/// the sample ineligible rather than fabricating a historical balance.
fn accuracy_actual_at_completion(
    conn: &Connection,
    task: &ReportCompletedTaskRow,
) -> Result<Option<u64>, ReportingError> {
    let cutoff = parse_stored_timestamp("task.completed_at", &task.completed_at)?;
    let mut statement = conn.prepare(
        "SELECT id, started_at, ended_at, duration_seconds FROM sessions
         WHERE task_id = ?1 AND kind = 'work'",
    )?;
    let rows = statement.query_map([task.task_id.to_string()], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, Option<String>>(2)?,
            row.get::<_, i64>(3)?,
        ))
    })?;
    let mut total = 0u64;
    for row in rows {
        let (id, started, ended, duration) = row?;
        let start = parse_stored_timestamp("session.started_at", &started)?;
        if start >= cutoff {
            continue;
        }
        let duration =
            u64::try_from(duration).map_err(|_| ReportingError::CorruptDuration(duration))?;
        let end = ended
            .as_deref()
            .map(|value| parse_stored_timestamp("session.ended_at", value))
            .transpose()?;
        if end.is_some_and(|end| end <= cutoff) {
            checked_aggregate_add(&mut total, duration)?;
            continue;
        }
        let history = interval_history_by_id(conn, parse_session_id(id)?, duration)?;
        if history.unallocated_seconds > 0 {
            return Ok(None);
        }
        let range = ValidatedRange { start, end: cutoff };
        for span in history.intervals.iter().filter(|span| span.observed) {
            checked_aggregate_add(&mut total, observed_span_credit(span, &range)?)?;
        }
    }
    let mut actual = i128::from(total);
    for adjustment in
        crate::persistence::time_adjustments::adjustments_for_task(conn, task.task_id)?
    {
        let Some(date) = adjustment.occurred_at.as_deref() else {
            return Ok(None);
        };
        if parse_stored_timestamp("adjustment.occurred_at", date)? <= cutoff {
            actual = actual
                .checked_add(adjustment.delta_seconds())
                .ok_or(ReportingError::AggregationOverflow)?;
        }
    }
    if actual < 0 {
        return Ok(None);
    }
    Ok(Some(
        u64::try_from(actual).map_err(|_| ReportingError::AggregationOverflow)?,
    ))
}

fn report_completed_tasks(
    conn: &Connection,
    range: &ReportRange,
    validated: &ValidatedRange,
) -> Result<Vec<ReportCompletedTaskRow>, ReportingError> {
    let mut statement = conn.prepare(
        "SELECT
            t.id,
            t.list_id,
            t.title,
            l.title,
            t.est_seconds,
            t.completed_at,
            t.manual_time_adjustment_seconds,
            COALESCE(SUM(CASE WHEN s.kind = 'work' THEN s.duration_seconds ELSE 0 END), 0),
            t.archived_at,
            l.archived_at,
            o.original_est_seconds,
            COALESCE(o.state, 'legacy_unknown')
         FROM tasks t
         JOIN lists l ON l.id = t.list_id
         LEFT JOIN task_estimate_origin o ON o.task_id = t.id
         LEFT JOIN sessions s ON s.task_id = t.id
         WHERE t.completed_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM habit_periods hp WHERE hp.task_id = t.id)
         GROUP BY
            t.id, t.list_id, t.title, l.title, t.est_seconds, t.completed_at,
            t.manual_time_adjustment_seconds, t.archived_at, l.archived_at,
            o.original_est_seconds, o.state
         ORDER BY t.completed_at, t.id",
    )?;
    let rows = statement.query_map([], raw_completed_task_row)?;
    let mut result = Vec::new();
    for row in rows {
        if let Some(mut decoded) = decode_completed_task_row(row?, validated)? {
            if range.includes_list(Some(decoded.list_id)) {
                if decoded.original_est_state == "known" && decoded.original_est_seconds.is_some() {
                    decoded.accuracy_actual_seconds =
                        accuracy_actual_at_completion(conn, &decoded)?;
                }
                result.push(decoded);
            }
        }
    }
    Ok(result)
}

#[derive(Debug, Clone, Default)]
pub struct ReportClassification {
    pub tag_ids: Vec<String>,
    pub folder_ids: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportClassificationItem {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportClassificationOptions {
    pub tags: Vec<ReportClassificationItem>,
    pub folders: Vec<ReportClassificationItem>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportClassificationTimeRow {
    pub id: Option<String>,
    pub name: String,
    pub work_seconds: String,
}
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportClassifiedTime {
    pub tags: Vec<ReportClassificationTimeRow>,
    pub folders: Vec<ReportClassificationTimeRow>,
}
#[derive(Debug, Default)]
struct ResolvedReportScope {
    selected: ReportClassification,
    options: ReportClassificationOptions,
    task_tags: HashMap<TaskId, Vec<String>>,
    list_folders: HashMap<ListId, String>,
}
impl ResolvedReportScope {
    fn read(conn: &Connection, selected: ReportClassification) -> Result<Self, ReportingError> {
        fn options(
            conn: &Connection,
            sql: &str,
        ) -> Result<Vec<ReportClassificationItem>, ReportingError> {
            let mut query = conn.prepare(sql)?;
            let rows = query.query_map([], |r| {
                Ok(ReportClassificationItem {
                    id: r.get(0)?,
                    name: r.get(1)?,
                })
            })?;
            Ok(rows.collect::<Result<Vec<_>, _>>()?)
        }
        let mut result = Self {
            selected,
            options: ReportClassificationOptions {
                tags: options(
                    conn,
                    "SELECT id,name FROM tags ORDER BY name COLLATE NOCASE,id",
                )?,
                folders: options(
                    conn,
                    "SELECT id,title FROM home_folders ORDER BY title COLLATE NOCASE,id",
                )?,
            },
            ..Default::default()
        };
        let mut query =
            conn.prepare("SELECT task_id,tag_id FROM task_tags ORDER BY task_id,tag_id")?;
        let rows = query.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?;
        for row in rows {
            let (task, tag) = row?;
            result
                .task_tags
                .entry(parse_task_id("tag.task_id", task)?)
                .or_default()
                .push(tag);
        }
        let mut query = conn.prepare("SELECT list_id,folder_id FROM home_folder_lists")?;
        let rows = query.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?;
        for row in rows {
            let (list, folder) = row?;
            result.list_folders.insert(parse_list_id(list)?, folder);
        }
        Ok(result)
    }
    fn includes(&self, list: Option<ListId>, task: Option<TaskId>) -> bool {
        (self.selected.folder_ids.is_empty()
            || list
                .and_then(|id| self.list_folders.get(&id))
                .is_some_and(|folder| self.selected.folder_ids.contains(folder)))
            && (self.selected.tag_ids.is_empty()
                || task
                    .and_then(|id| self.task_tags.get(&id))
                    .is_some_and(|tags| tags.iter().any(|tag| self.selected.tag_ids.contains(tag))))
    }

    fn filter(&self, history: &mut ReportHistorySnapshot) {
        history
            .sessions
            .retain(|row| self.includes(row.list_id, row.task_id));
        history
            .time_basis
            .sessions
            .retain(|row| self.includes(row.session.list_id, row.session.task_id));
        history
            .completed_tasks
            .retain(|row| self.includes(Some(row.list_id), Some(row.task_id)));
        history
            .time_basis
            .adjustments
            .retain(|row| self.includes(Some(row.list_id), Some(row.task_id)));
    }

    fn classified_time(
        &self,
        history: &ReportHistorySnapshot,
    ) -> Result<ReportClassifiedTime, ReportingError> {
        let mut tags = BTreeMap::<Option<String>, u64>::new();
        let mut folders = BTreeMap::<Option<String>, u64>::new();
        // One canonical work session first, then independent classification
        // buckets. Never use tag sums as the general report total.
        for (session, credit) in history.period_session_rows()? {
            if session.kind != SessionKind::Work {
                continue;
            }
            let work = credit
                .observed_seconds
                .checked_add(credit.unallocated_seconds)
                .ok_or(ReportingError::AggregationOverflow)?;
            match session.task_id.and_then(|id| self.task_tags.get(&id)) {
                Some(ids) if !ids.is_empty() => {
                    for id in ids {
                        checked_aggregate_add(tags.entry(Some(id.clone())).or_default(), work)?;
                    }
                }
                _ => checked_aggregate_add(tags.entry(None).or_default(), work)?,
            }
            let folder = session
                .list_id
                .and_then(|id| self.list_folders.get(&id))
                .cloned();
            checked_aggregate_add(folders.entry(folder).or_default(), work)?;
        }
        let labels = |buckets: BTreeMap<Option<String>, u64>,
                      options: &[ReportClassificationItem],
                      empty: &str| {
            let mut rows: Vec<_> = buckets
                .into_iter()
                .map(|(id, seconds)| {
                    let name = id
                        .as_ref()
                        .and_then(|id| options.iter().find(|row| &row.id == id))
                        .map(|row| row.name.clone())
                        .unwrap_or_else(|| empty.into());
                    (
                        seconds,
                        ReportClassificationTimeRow {
                            id,
                            name,
                            work_seconds: seconds.to_string(),
                        },
                    )
                })
                .collect();
            rows.sort_by(|a, b| b.0.cmp(&a.0).then(a.1.name.cmp(&b.1.name)));
            rows.into_iter().map(|(_, row)| row).collect()
        };
        Ok(ReportClassifiedTime {
            tags: labels(tags, &self.options.tags, "Untagged"),
            folders: labels(folders, &self.options.folders, "No folder"),
        })
    }
}

pub fn report_history_snapshot(
    conn: &Connection,
    range: ReportRange,
) -> Result<ReportHistorySnapshot, ReportingError> {
    report_history_snapshot_scoped(conn, range, ReportClassification::default())
        .map(|(history, _)| history)
}

pub fn report_history_snapshot_scoped(
    conn: &Connection,
    range: ReportRange,
    classification: ReportClassification,
) -> Result<(ReportHistorySnapshot, ReportClassificationOptions), ReportingError> {
    let tx = conn.unchecked_transaction()?;
    let result = report_history_in_snapshot(&tx, range, classification)?;
    tx.commit()?;
    Ok(result)
}

/// Read the canonical history and classification within a caller-owned
/// transaction, so downstream projections can reuse the same snapshot.
pub(crate) fn report_history_in_snapshot(
    tx: &Transaction<'_>,
    range: ReportRange,
    classification: ReportClassification,
) -> Result<(ReportHistorySnapshot, ReportClassificationOptions), ReportingError> {
    let scope = ResolvedReportScope::read(tx, classification)?;
    let history = read_report_history(tx, range, &scope)?;
    Ok((history, scope.options))
}

// A caller may read multiple projections inside the same SQLite snapshot.
fn read_report_history(
    conn: &Connection,
    range: ReportRange,
    scope: &ResolvedReportScope,
) -> Result<ReportHistorySnapshot, ReportingError> {
    let validated = validate_range(&range)?;
    let (sessions, time_sessions) = report_sessions(conn, &range, &validated)?;
    let completed_tasks = report_completed_tasks(conn, &range, &validated)?;
    let adjustments = report_adjustments(conn, &range, &validated)?;
    let mut history = ReportHistorySnapshot {
        range,
        sessions,
        completed_tasks,
        time_basis: ReportTimeBasis {
            sessions: time_sessions,
            adjustments,
        },
    };
    scope.filter(&mut history);
    Ok(history)
}

#[derive(Debug, Clone)]
struct LocalSessionBucket {
    date: String,
    hour: u8,
}

fn resolve_report_timezone(value: &str) -> Result<TimeZone, ReportingError> {
    let normalized = value.trim();
    if normalized.is_empty() || normalized.len() > 128 || normalized.chars().any(char::is_control) {
        return Err(ReportingError::InvalidDisplayTimezone(value.to_owned()));
    }
    TimeZone::get(normalized).map_err(|_| ReportingError::InvalidDisplayTimezone(value.to_owned()))
}

fn local_session_bucket(
    started_at: &str,
    timezone: &TimeZone,
) -> Result<LocalSessionBucket, ReportingError> {
    let timestamp =
        started_at
            .parse::<Timestamp>()
            .map_err(|_| ReportingError::CorruptTimestamp {
                field: "session.started_at",
                value: started_at.to_owned(),
            })?;
    let local = timezone.to_datetime(timestamp);
    let date = local.date().to_string();
    let local_text = local.to_string();
    let hour = local_text
        .get(11..13)
        .and_then(|value| value.parse::<u8>().ok())
        .filter(|value| *value < 24)
        .ok_or_else(|| ReportingError::TimezoneConversionFailed(local_text.clone()))?;
    Ok(LocalSessionBucket { date, hour })
}

/// Attribution for one session in the selected range. Identity and original
/// timestamps/duration remain on ReportTimeSession for editing and audit.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ReportSessionPeriodCredit {
    pub session_id: SessionId,
    pub observed_seconds: u64,
    pub unallocated_seconds: u64,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct ReportDailyCredit {
    pub credit: ReportPeriodCredit,
    pub work_starts: u64,
}

/// All duration buckets are derived from the same clipped ledger. Hourly
/// duration is observed work only; starts count original work-session IDs.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReportPeriodAttribution {
    pub totals: ReportPeriodCredit,
    pub days: BTreeMap<String, ReportDailyCredit>,
    pub work_by_hour: [u64; 24],
    pub work_starts_by_hour: [u64; 24],
    pub sessions: Vec<ReportSessionPeriodCredit>,
}

impl ReportPeriodCredit {
    fn add_session_credit(
        &mut self,
        kind: SessionKind,
        observed: u64,
        unallocated: u64,
    ) -> Result<(), ReportingError> {
        let (located, unknown) = match kind {
            SessionKind::Work => (
                &mut self.observed_work_seconds,
                &mut self.unallocated_work_seconds,
            ),
            SessionKind::Break => (
                &mut self.observed_break_seconds,
                &mut self.unallocated_break_seconds,
            ),
        };
        checked_aggregate_add(located, observed)?;
        checked_aggregate_add(unknown, unallocated)
    }

    fn add_adjustment(&mut self, delta: i128) -> Result<(), ReportingError> {
        self.adjustment_seconds = self
            .adjustment_seconds
            .checked_add(delta)
            .ok_or(ReportingError::AggregationOverflow)?;
        Ok(())
    }
}

fn adjustment_delta(adjustment: &ReportTimeAdjustment) -> Result<i128, ReportingError> {
    adjustment
        .delta_seconds
        .parse::<i128>()
        .map_err(|_| ReportingError::CorruptToken {
            field: "adjustment.delta_seconds",
            value: adjustment.delta_seconds.clone(),
        })
}

fn report_instant(value: DateTime<FixedOffset>) -> Result<Timestamp, ReportingError> {
    value
        .to_rfc3339()
        .parse::<Timestamp>()
        .map_err(|_| ReportingError::TimezoneConversionFailed(value.to_rfc3339()))
}

/// The next bucket boundary is either a local hour boundary at the current
/// offset or the next real timezone transition, whichever comes first.
/// This handles repeated/skipped hours, including non-hour DST transitions.
fn next_local_hour_boundary(
    cursor: DateTime<FixedOffset>,
    timezone: &TimeZone,
) -> Result<DateTime<FixedOffset>, ReportingError> {
    let instant = report_instant(cursor)?;
    let offset = i64::from(timezone.to_offset(instant).seconds());
    let local_seconds = cursor
        .timestamp()
        .checked_add(offset)
        .ok_or(ReportingError::AggregationOverflow)?;
    let until_hour = 3600 - local_seconds.rem_euclid(3600);
    let next_hour = cursor
        .timestamp()
        .checked_add(until_hour)
        .ok_or(ReportingError::AggregationOverflow)?;
    let next_second = timezone
        .following(instant)
        .next()
        .map(|transition| next_hour.min(transition.timestamp().as_second()))
        .unwrap_or(next_hour);
    let next = DateTime::<chrono::Utc>::from_timestamp(next_second, 0)
        .ok_or(ReportingError::AggregationOverflow)?
        .fixed_offset();
    if next <= cursor {
        return Err(ReportingError::TimezoneConversionFailed(
            cursor.to_rfc3339(),
        ));
    }
    Ok(next)
}

/// Use the original span's cumulative-credit function at every boundary.
/// No per-bucket rounding, no allocation across paused/unknown gaps.
fn attribute_observed_span(
    span: &crate::persistence::session_intervals::SessionInterval,
    kind: SessionKind,
    range: &ValidatedRange,
    timezone: &TimeZone,
    result: &mut ReportPeriodAttribution,
) -> Result<u64, ReportingError> {
    let parse_bound = |value: &Option<String>, field: &'static str| {
        parse_stored_timestamp(field, value.as_deref().unwrap_or(""))
    };
    let start = parse_bound(&span.started_at, "interval.started_at")?;
    let end = parse_bound(&span.ended_at, "interval.ended_at")?;
    if end <= start {
        return Err(ReportingError::CorruptTimestamp {
            field: "interval.ended_at",
            value: span.ended_at.clone().unwrap_or_default(),
        });
    }
    let mut cursor = start.max(range.start);
    let end = end.min(range.end);
    let mut attributed = 0u64;
    while cursor < end {
        let next = next_local_hour_boundary(cursor, timezone)?.min(end);
        let bucket = local_session_bucket(&cursor.to_rfc3339(), timezone)?;
        let credit = observed_span_credit(
            span,
            &ValidatedRange {
                start: cursor,
                end: next,
            },
        )?;
        result
            .days
            .entry(bucket.date)
            .or_default()
            .credit
            .add_session_credit(kind, credit, 0)?;
        if kind == SessionKind::Work {
            checked_aggregate_add(&mut result.work_by_hour[usize::from(bucket.hour)], credit)?;
        }
        checked_aggregate_add(&mut attributed, credit)?;
        cursor = next;
    }
    Ok(attributed)
}

impl ReportHistorySnapshot {
    /// One row per original session with positive credit inside the period.
    /// The original session identity, bounds and full duration are never replaced.
    pub fn period_session_rows(
        &self,
    ) -> Result<Vec<(&ReportSessionRow, ReportSessionPeriodCredit)>, ReportingError> {
        let range = validate_range(&self.range)?;
        let mut rows = Vec::new();
        for row in &self.time_basis.sessions {
            let (observed_seconds, unallocated_seconds) = session_period_credit(row, &range)?;
            if observed_seconds > 0 || unallocated_seconds > 0 {
                rows.push((
                    &row.session,
                    ReportSessionPeriodCredit {
                        session_id: row.session.id,
                        observed_seconds,
                        unallocated_seconds,
                    },
                ));
            }
        }
        Ok(rows)
    }

    /// Canonical native daily/hourly projection for all period consumers.
    /// Unknown credit is attributed only to its start day, never to an hour.
    /// Dated corrections are signed and separate from observed duration.
    pub fn period_attribution(
        &self,
        display_timezone: &str,
    ) -> Result<ReportPeriodAttribution, ReportingError> {
        let range = validate_range(&self.range)?;
        let timezone = resolve_report_timezone(display_timezone)?;
        // Validate the existing supported report range before walking spans.
        let mut dates = BTreeMap::new();
        fill_daily_calendar_dates(&mut dates, &self.range, &timezone)?;
        let mut result = ReportPeriodAttribution {
            totals: ReportPeriodCredit::default(),
            days: dates
                .into_keys()
                .map(|date| (date, ReportDailyCredit::default()))
                .collect(),
            work_by_hour: [0; 24],
            work_starts_by_hour: [0; 24],
            sessions: Vec::with_capacity(self.time_basis.sessions.len()),
        };

        for row in &self.time_basis.sessions {
            let session = &row.session;
            let mut observed = 0u64;
            for span in row.history.intervals.iter().filter(|span| span.observed) {
                let seconds =
                    attribute_observed_span(span, session.kind, &range, &timezone, &mut result)?;
                checked_aggregate_add(&mut observed, seconds)?;
            }
            let start = parse_stored_timestamp("session.started_at", &session.started_at)?;
            let unallocated = if start >= range.start && start < range.end {
                let bucket = local_session_bucket(&session.started_at, &timezone)?;
                let day = result.days.entry(bucket.date).or_default();
                day.credit
                    .add_session_credit(session.kind, 0, row.history.unallocated_seconds)?;
                if session.kind == SessionKind::Work {
                    checked_aggregate_add(&mut day.work_starts, 1)?;
                    checked_aggregate_add(
                        &mut result.work_starts_by_hour[usize::from(bucket.hour)],
                        1,
                    )?;
                }
                row.history.unallocated_seconds
            } else {
                0
            };
            result
                .totals
                .add_session_credit(session.kind, observed, unallocated)?;
            // Retain zero-credit overlapping rows only in the raw history,
            // not as period duration. A real start remains separately counted.
            if observed > 0 || unallocated > 0 {
                result.sessions.push(ReportSessionPeriodCredit {
                    session_id: session.id,
                    observed_seconds: observed,
                    unallocated_seconds: unallocated,
                });
            }
        }

        for adjustment in &self.time_basis.adjustments {
            let occurred =
                parse_stored_timestamp("adjustment.occurred_at", &adjustment.occurred_at)?;
            if occurred < range.start || occurred >= range.end {
                continue;
            }
            let delta = adjustment_delta(adjustment)?;
            let bucket = local_session_bucket(&adjustment.occurred_at, &timezone)?;
            result
                .days
                .entry(bucket.date)
                .or_default()
                .credit
                .add_adjustment(delta)?;
            result.totals.add_adjustment(delta)?;
        }
        result.totals.corrected_work_seconds()?;
        for day in result.days.values() {
            day.credit.corrected_work_seconds()?;
        }
        Ok(result)
    }
}

fn checked_aggregate_add(target: &mut u64, value: u64) -> Result<(), ReportingError> {
    *target = target
        .checked_add(value)
        .ok_or(ReportingError::AggregationOverflow)?;
    Ok(())
}

fn ratio(numerator: u64, denominator: u64) -> Option<f64> {
    if denominator == 0 {
        None
    } else {
        Some((numerator as f64) / (denominator as f64))
    }
}

fn completion_timing(task: &ReportCompletedTaskRow) -> Option<ReportCompletionTiming> {
    let estimate = u64::from(task.est_seconds?);
    let taken = task.time_taken_seconds;
    Some(if taken < estimate {
        ReportCompletionTiming {
            kind: ReportCompletionTimingKind::Early,
            difference_seconds: estimate - taken,
        }
    } else if taken > estimate {
        ReportCompletionTiming {
            kind: ReportCompletionTimingKind::Late,
            difference_seconds: taken - estimate,
        }
    } else {
        ReportCompletionTiming {
            kind: ReportCompletionTimingKind::OnTime,
            difference_seconds: 0,
        }
    })
}

const MAX_DAILY_SERIES_DAYS: usize = 3_660;

/// Produce one stable local-date category per day in the selected [start,end)
/// range. No synthetic sessions or productive days are created for zero dates.
fn fill_daily_calendar_dates(
    daily: &mut BTreeMap<String, (u64, u64)>,
    range: &ReportRange,
    timezone: &TimeZone,
) -> Result<(), ReportingError> {
    let validated = validate_range(range)?;
    let inclusive_end = validated
        .end
        .checked_sub_signed(chrono::Duration::nanoseconds(1))
        .ok_or(ReportingError::EmptyOrReversedRange)?;
    let start_instant = range
        .start_at
        .parse::<Timestamp>()
        .map_err(|_| ReportingError::InvalidRangeTimestamp("start_at"))?;
    let end_instant = inclusive_end
        .to_rfc3339()
        .parse::<Timestamp>()
        .map_err(|_| ReportingError::InvalidRangeTimestamp("end_at"))?;
    let first_key = timezone.to_datetime(start_instant).date().to_string();
    let last_key = timezone.to_datetime(end_instant).date().to_string();
    let mut day = NaiveDate::parse_from_str(&first_key, "%Y-%m-%d")
        .map_err(|_| ReportingError::TimezoneConversionFailed(first_key))?;
    let last = NaiveDate::parse_from_str(&last_key, "%Y-%m-%d")
        .map_err(|_| ReportingError::TimezoneConversionFailed(last_key))?;
    for _ in 0..MAX_DAILY_SERIES_DAYS {
        if day > last {
            return Ok(());
        }
        daily.entry(day.to_string()).or_insert((0, 0));
        if day == last {
            return Ok(());
        }
        day = day
            .succ_opt()
            .ok_or(ReportingError::DailySeriesRangeTooLong)?;
    }
    Err(ReportingError::DailySeriesRangeTooLong)
}

/// Overview and Sessions share canonical interval/adjustment accounting.
pub fn overview_from_history(
    history: &ReportHistorySnapshot,
    display_timezone: &str,
) -> Result<ReportOverview, ReportingError> {
    let attribution = history.period_attribution(display_timezone)?;
    let period_credit = attribution.totals;
    let focus_patterns = focus_patterns(&attribution)?;
    let mut work_by_task = HashMap::<TaskId, u64>::new();
    let mut work_by_list = HashMap::<ListId, (ListId, String, u64)>::new();
    let sessions: HashMap<_, _> = history
        .time_basis
        .sessions
        .iter()
        .map(|row| (row.session.id, &row.session))
        .collect();

    for credit in &attribution.sessions {
        let session = sessions
            .get(&credit.session_id)
            .ok_or(ReportingError::MissingJoinedTask(credit.session_id))?;
        if session.kind != SessionKind::Work {
            continue;
        }
        let seconds = credit
            .observed_seconds
            .checked_add(credit.unallocated_seconds)
            .ok_or(ReportingError::AggregationOverflow)?;
        let task_id = session
            .task_id
            .ok_or(ReportingError::MissingJoinedTask(session.id))?;
        checked_aggregate_add(work_by_task.entry(task_id).or_insert(0), seconds)?;
        let list_id = session
            .list_id
            .ok_or(ReportingError::MissingJoinedTask(session.id))?;
        let title = session
            .list_title
            .as_ref()
            .ok_or(ReportingError::MissingJoinedTask(session.id))?;
        let list = work_by_list
            .entry(list_id)
            .or_insert((list_id, title.clone(), 0));
        checked_aggregate_add(&mut list.2, seconds)?;
    }

    let total_work_seconds = period_credit.recorded_work_seconds()?;
    let mut total_work_days = 0u64;
    let mut work_sessions_by_weekday = HashMap::<u8, (u64, u64)>::new();
    let mut work_by_month = HashMap::<String, u64>::new();
    let mut daily_series = Vec::with_capacity(attribution.days.len());
    for (local_date, day) in attribution.days {
        let task_seconds = day.credit.recorded_work_seconds()?;
        let break_seconds = day.credit.recorded_break_seconds()?;
        if task_seconds > 0 {
            checked_aggregate_add(&mut total_work_days, 1)?;
            let date = NaiveDate::parse_from_str(&local_date, "%Y-%m-%d")
                .map_err(|_| ReportingError::TimezoneConversionFailed(local_date.clone()))?;
            let weekday = work_sessions_by_weekday
                .entry(date.weekday().num_days_from_monday() as u8)
                .or_insert((0, 0));
            checked_aggregate_add(&mut weekday.0, day.work_starts)?;
            checked_aggregate_add(&mut weekday.1, task_seconds)?;
            checked_aggregate_add(
                work_by_month
                    .entry(local_date.chars().take(7).collect())
                    .or_insert(0),
                task_seconds,
            )?;
        }
        daily_series.push(ReportDailySeriesPoint {
            local_date,
            period_credit: day.credit,
            task_seconds,
            break_seconds,
            total_seconds: task_seconds
                .checked_add(break_seconds)
                .ok_or(ReportingError::AggregationOverflow)?,
        });
    }

    let total_tasks_done = u64::try_from(history.completed_tasks.len())
        .map_err(|_| ReportingError::AggregationOverflow)?;
    let tracked_task_count =
        u64::try_from(work_by_task.len()).map_err(|_| ReportingError::AggregationOverflow)?;

    let productive_hour = attribution
        .work_by_hour
        .into_iter()
        .enumerate()
        .filter(|(_, seconds)| *seconds > 0)
        .max_by(|left, right| left.1.cmp(&right.1).then_with(|| right.0.cmp(&left.0)))
        .map(|(hour, _)| hour as u8);

    let productive_day = work_sessions_by_weekday
        .into_iter()
        .max_by(|left, right| {
            left.1
                 .0
                .cmp(&right.1 .0)
                .then_with(|| left.1 .1.cmp(&right.1 .1))
                .then_with(|| right.0.cmp(&left.0))
        })
        .map(|(weekday, _)| weekday);

    let productive_month = work_by_month
        .into_iter()
        .max_by(|left, right| left.1.cmp(&right.1).then_with(|| right.0.cmp(&left.0)))
        .map(|(month, _)| month);

    let mut time_by_list = work_by_list
        .into_values()
        .map(|(list_id, list_title, work_seconds)| ReportTimeByListRow {
            list_id,
            list_title,
            work_seconds,
        })
        .collect::<Vec<_>>();
    time_by_list.sort_by(|left, right| {
        right
            .work_seconds
            .cmp(&left.work_seconds)
            .then_with(|| left.list_title.cmp(&right.list_title))
            .then_with(|| left.list_id.to_string().cmp(&right.list_id.to_string()))
    });

    let mut early_seconds = 0_u64;
    let mut late_seconds = 0_u64;
    let done_tasks = history
        .completed_tasks
        .iter()
        .cloned()
        .map(|task| {
            let timing = completion_timing(&task);
            if let Some(timing) = &timing {
                match timing.kind {
                    ReportCompletionTimingKind::Early => {
                        checked_aggregate_add(&mut early_seconds, timing.difference_seconds)?;
                    }
                    ReportCompletionTimingKind::Late => {
                        checked_aggregate_add(&mut late_seconds, timing.difference_seconds)?;
                    }
                    ReportCompletionTimingKind::OnTime => {}
                }
            }
            Ok(ReportDoneTaskInsight { task, timing })
        })
        .collect::<Result<Vec<_>, ReportingError>>()?;

    let punctuality_total = early_seconds
        .checked_add(late_seconds)
        .ok_or(ReportingError::AggregationOverflow)?;

    Ok(ReportOverview {
        classification: ReportClassificationOptions::default(),
        classified_time: ReportClassifiedTime::default(),
        habits: Vec::new(),
        comparison: None,
        planned_actual: Vec::new(),
        activity_calendar: None,
        period_credit,
        focus_patterns,
        planning_accuracy: planning_accuracy(&history.completed_tasks)?,
        summary: ReportOverviewSummary {
            total_work_days,
            total_tasks_done,
            average_tasks_per_work_day: ratio(total_tasks_done, total_work_days),
            total_time_seconds: total_work_seconds,
            average_time_per_work_day_seconds: ratio(total_work_seconds, total_work_days),
            average_time_per_task_seconds: ratio(total_work_seconds, tracked_task_count),
        },
        daily_series,
        productive: ReportProductiveSummary {
            local_hour_start: productive_hour,
            weekday_from_monday: productive_day,
            month_key: productive_month,
        },
        time_by_list,
        done_tasks,
        punctuality: ReportPunctualitySummary {
            early_seconds,
            late_seconds,
            early_percent: ratio(early_seconds, punctuality_total).map(|value| value * 100.0),
            late_percent: ratio(late_seconds, punctuality_total).map(|value| value * 100.0),
        },
    })
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ReportActivityDay {
    pub local_date: String,
    pub work_seconds: u64,
    pub completed_tasks: u64,
    pub work_starts: u64,
    pub habit_completed: u64,
    pub habit_scheduled: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ReportActivityCalendar {
    pub year: i32,
    pub days: Vec<ReportActivityDay>,
}

/// The calendar shows the full local year containing the last selected day.
/// Its list scope is the same as the main report. Habit periods retain their
/// original scheduled day, goal and completion rule even after retirement.
fn activity_calendar(
    conn: &Connection,
    selected: &ReportRange,
    display_timezone: &str,
    scope: &ResolvedReportScope,
) -> Result<ReportActivityCalendar, ReportingError> {
    let timezone = resolve_report_timezone(display_timezone)?;
    let validated = validate_range(selected)?;
    let last = validated
        .end
        .checked_sub_signed(chrono::Duration::nanoseconds(1))
        .ok_or(ReportingError::EmptyOrReversedRange)?;
    let date = timezone
        .to_datetime(report_instant(last)?)
        .date()
        .to_string();
    let year = NaiveDate::parse_from_str(&date, "%Y-%m-%d")
        .map_err(|_| ReportingError::TimezoneConversionFailed(date))?
        .year();
    let first =
        NaiveDate::from_ymd_opt(year, 1, 1).ok_or(ReportingError::DailySeriesRangeTooLong)?;
    let next =
        NaiveDate::from_ymd_opt(year + 1, 1, 1).ok_or(ReportingError::DailySeriesRangeTooLong)?;
    let day_start = |day| {
        crate::scheduling::day_start(day, display_timezone)
            .map(|instant| instant.to_string())
            .map_err(|_| ReportingError::TimezoneConversionFailed(display_timezone.into()))
    };
    let annual = read_report_history(
        conn,
        ReportRange {
            start_at: day_start(first)?,
            end_at: day_start(next)?,
            list_ids: selected.list_ids.clone(),
        },
        scope,
    )?;
    let attribution = annual.period_attribution(display_timezone)?;
    let mut days = BTreeMap::new();
    for (local_date, day) in attribution.days {
        days.insert(
            local_date.clone(),
            ReportActivityDay {
                local_date,
                work_seconds: day.credit.recorded_work_seconds()?,
                completed_tasks: 0,
                work_starts: day.work_starts,
                habit_completed: 0,
                habit_scheduled: 0,
            },
        );
    }
    for task in annual.completed_tasks {
        let bucket = local_session_bucket(&task.completed_at, &timezone)?;
        if let Some(day) = days.get_mut(&bucket.date) {
            checked_aggregate_add(&mut day.completed_tasks, 1)?;
        }
    }

    // Same completion rule as Habit check-in: count uses checked;
    // duration uses max(checked, recorded work), never manual corrections.
    // No synthetic slots are generated and no historic target is replaced.
    let mut statement = conn.prepare(
        "SELECT p.day,h.list_id,p.target,p.checked,p.unit,p.task_id,
                COALESCE((SELECT SUM(s.duration_seconds) FROM sessions s
                          WHERE s.task_id=p.task_id AND s.kind='work'),0)
         FROM habit_periods p JOIN habits h ON h.id=p.habit_id
         WHERE p.day>=?1 AND p.day<?2 ORDER BY p.day,p.habit_id,p.slot",
    )?;
    let rows = statement.query_map(
        rusqlite::params![first.to_string(), next.to_string()],
        |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, i64>(2)?,
                row.get::<_, i64>(3)?,
                row.get::<_, String>(4)?,
                row.get::<_, Option<String>>(5)?,
                row.get::<_, i64>(6)?,
            ))
        },
    )?;
    for row in rows {
        let (date, list, target, checked, unit, task, work) = row?;
        let list = Some(parse_list_id(list)?);
        let task = task
            .map(|id| parse_task_id("habit.task_id", id))
            .transpose()?;
        if !selected.includes_list(list) || !scope.includes(list, task) {
            continue;
        }
        if let Some(day) = days.get_mut(&date) {
            checked_aggregate_add(&mut day.habit_scheduled, 1)?;
            let progress = if unit == "seconds" {
                checked.max(work)
            } else {
                checked
            };
            if progress >= target {
                checked_aggregate_add(&mut day.habit_completed, 1)?;
            }
        }
    }
    Ok(ReportActivityCalendar {
        year,
        days: days.into_values().collect(),
    })
}

/// Calendar demand counts each reservation; coverage counts the union.
/// Keep millisecond precision until presentation. Observed work is not
/// inferred from reservations, EST, unknown spans or signed corrections.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ReportPlannedActualDay {
    pub local_date: String,
    pub planned_ms: u64,
    pub covered_ms: u64,
    pub observed_work_seconds: u64,
    pub unallocated_work_seconds: u64,
    pub adjustment_seconds: i128,
    pub difference_ms: i128,
}

fn calendar_ms(value: DateTime<FixedOffset>) -> i128 {
    i128::from(value.timestamp()) * 1_000 + i128::from(value.timestamp_subsec_millis())
}

fn planned_actual(
    conn: &Connection,
    range: &ReportRange,
    display_timezone: &str,
    daily: &[ReportDailySeriesPoint],
    scope: &ResolvedReportScope,
) -> Result<Vec<ReportPlannedActualDay>, ReportingError> {
    let validated = validate_range(range)?;
    let start = calendar_ms(validated.start);
    let end = calendar_ms(validated.end);
    // Current persisted blocks, including completed/archived tasks whose
    // history is still included by Reports. No reconstruction of old plans.
    let mut statement = conn.prepare(
        "SELECT b.start_ms,b.end_ms,t.list_id,b.task_id FROM calendar_blocks b
         JOIN tasks t ON t.id=b.task_id
         WHERE b.start_ms<?2 AND b.end_ms>?1 ORDER BY b.start_ms,b.end_ms,b.id",
    )?;
    let sql_start = i64::try_from(start).map_err(|_| ReportingError::AggregationOverflow)?;
    let sql_end = i64::try_from(end).map_err(|_| ReportingError::AggregationOverflow)?;
    let rows = statement.query_map(rusqlite::params![sql_start, sql_end], |row| {
        Ok((
            row.get::<_, i64>(0)?,
            row.get::<_, i64>(1)?,
            row.get::<_, String>(2)?,
            row.get::<_, String>(3)?,
        ))
    })?;
    let mut blocks = Vec::new();
    for row in rows {
        let (from, to, list_id, task_id) = row?;
        let list = Some(parse_list_id(list_id)?);
        if range.includes_list(list)
            && scope.includes(list, Some(parse_task_id("block.task_id", task_id)?))
        {
            blocks.push((i128::from(from).max(start), i128::from(to).min(end)));
        }
    }

    let day_start = |day| {
        crate::scheduling::day_start(day, display_timezone)
            .map(|instant| i128::from(instant.as_millisecond()))
            .map_err(|_| ReportingError::TimezoneConversionFailed(display_timezone.into()))
    };
    let mut output = Vec::with_capacity(daily.len());
    for day in daily {
        let local = NaiveDate::parse_from_str(&day.local_date, "%Y-%m-%d")
            .map_err(|_| ReportingError::TimezoneConversionFailed(day.local_date.clone()))?;
        let next = local
            .succ_opt()
            .ok_or(ReportingError::DailySeriesRangeTooLong)?;
        let from = day_start(local)?.max(start);
        let to = day_start(next)?.min(end);
        let mut planned_ms = 0u64;
        let mut covered_ms = 0u64;
        let mut union: Option<(i128, i128)> = None;
        for &(block_start, block_end) in &blocks {
            if block_start >= to {
                break;
            }
            let left = block_start.max(from);
            let right = block_end.min(to);
            if left >= right {
                continue;
            }
            checked_aggregate_add(
                &mut planned_ms,
                u64::try_from(right - left).map_err(|_| ReportingError::AggregationOverflow)?,
            )?;
            match union {
                Some((a, b)) if left <= b => union = Some((a, b.max(right))),
                Some((a, b)) => {
                    checked_aggregate_add(
                        &mut covered_ms,
                        u64::try_from(b - a).map_err(|_| ReportingError::AggregationOverflow)?,
                    )?;
                    union = Some((left, right));
                }
                None => union = Some((left, right)),
            }
        }
        if let Some((a, b)) = union {
            checked_aggregate_add(
                &mut covered_ms,
                u64::try_from(b - a).map_err(|_| ReportingError::AggregationOverflow)?,
            )?;
        }
        let observed = day.period_credit.observed_work_seconds;
        output.push(ReportPlannedActualDay {
            local_date: day.local_date.clone(),
            planned_ms,
            covered_ms,
            observed_work_seconds: observed,
            unallocated_work_seconds: day.period_credit.unallocated_work_seconds,
            adjustment_seconds: day.period_credit.adjustment_seconds,
            difference_ms: i128::from(observed) * 1_000 - i128::from(planned_ms),
        });
    }
    Ok(output)
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportComparisonMetrics {
    pub corrected_work_seconds: String,
    pub completed_tasks: String,
    pub mean_observed_session_seconds: Option<f64>,
    pub observed_session_count: String,
    pub accuracy_percent: Option<f64>,
    pub accuracy_eligible_count: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportPeriodComparison {
    pub previous_start_at: String,
    pub previous_end_at: String,
    pub current: ReportComparisonMetrics,
    pub previous: ReportComparisonMetrics,
    pub work_delta_seconds: String,
    pub completed_delta: String,
    pub mean_session_delta_seconds: Option<f64>,
    pub accuracy_delta_pp: Option<f64>,
}

// Compare the same number of local calendar days when the selected range
// is day-aligned (including 23/25-hour days); other callers get equal elapsed
// time. Neither range includes its exclusive end.
fn previous_report_range(range: &ReportRange, zone: &str) -> Result<ReportRange, ReportingError> {
    let validated = validate_range(range)?;
    let timezone = resolve_report_timezone(zone)?;
    let date = |instant| -> Result<NaiveDate, ReportingError> {
        let local = timezone
            .to_datetime(report_instant(instant)?)
            .date()
            .to_string();
        local
            .parse()
            .map_err(|_| ReportingError::TimezoneConversionFailed(local))
    };
    let first = date(validated.start)?;
    let end = date(validated.end)?;
    let midnight = |day| {
        crate::scheduling::day_start(day, zone)
            .map_err(|_| ReportingError::TimezoneConversionFailed(zone.into()))
    };
    let start_boundary = midnight(first)?;
    let end_boundary = midnight(end)?;
    let days = (end - first).num_days();
    let previous_start = if days > 0
        && start_boundary == report_instant(validated.start)?
        && end_boundary == report_instant(validated.end)?
    {
        let previous = first
            .checked_sub_signed(chrono::Duration::days(days))
            .ok_or(ReportingError::DailySeriesRangeTooLong)?;
        midnight(previous)?.to_string()
    } else {
        validated
            .start
            .checked_sub_signed(validated.end - validated.start)
            .ok_or(ReportingError::DailySeriesRangeTooLong)?
            .to_rfc3339()
    };
    Ok(ReportRange {
        start_at: previous_start,
        end_at: range.start_at.clone(),
        list_ids: range.list_ids.clone(),
    })
}

fn comparison_metrics(
    history: &ReportHistorySnapshot,
) -> Result<ReportComparisonMetrics, ReportingError> {
    let credit = history.period_credit()?;
    let mut count = 0u64;
    let mut observed = 0u64;
    for (session, row) in history.period_session_rows()? {
        if session.kind == SessionKind::Work && row.observed_seconds > 0 {
            checked_aggregate_add(&mut count, 1)?;
            checked_aggregate_add(&mut observed, row.observed_seconds)?;
        }
    }
    let accuracy = planning_accuracy(&history.completed_tasks)?;
    Ok(ReportComparisonMetrics {
        corrected_work_seconds: credit.corrected_work_seconds()?.to_string(),
        completed_tasks: history.completed_tasks.len().to_string(),
        mean_observed_session_seconds: ratio(observed, count),
        observed_session_count: count.to_string(),
        accuracy_percent: ratio(accuracy.within_count, accuracy.eligible_count).map(|p| p * 100.0),
        accuracy_eligible_count: accuracy.eligible_count.to_string(),
    })
}

fn compare_periods(
    current: &ReportHistorySnapshot,
    previous: &ReportHistorySnapshot,
) -> Result<ReportPeriodComparison, ReportingError> {
    let now = comparison_metrics(current)?;
    let before = comparison_metrics(previous)?;
    let delta = |a: &str, b: &str| -> Result<String, ReportingError> {
        let parse = |s: &str| {
            s.parse::<i128>()
                .map_err(|_| ReportingError::AggregationOverflow)
        };
        parse(a)?
            .checked_sub(parse(b)?)
            .map(|n| n.to_string())
            .ok_or(ReportingError::AggregationOverflow)
    };
    Ok(ReportPeriodComparison {
        previous_start_at: previous.range.start_at.clone(),
        previous_end_at: previous.range.end_at.clone(),
        work_delta_seconds: delta(&now.corrected_work_seconds, &before.corrected_work_seconds)?,
        completed_delta: delta(&now.completed_tasks, &before.completed_tasks)?,
        mean_session_delta_seconds: now
            .mean_observed_session_seconds
            .zip(before.mean_observed_session_seconds)
            .map(|(a, b)| a - b),
        accuracy_delta_pp: now
            .accuracy_percent
            .zip(before.accuracy_percent)
            .map(|(a, b)| a - b),
        current: now,
        previous: before,
    })
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
struct HabitCounts {
    completed: u64,
    scheduled: u64,
}
impl HabitCounts {
    fn add(&mut self, completed: bool) -> Result<(), ReportingError> {
        checked_aggregate_add(&mut self.scheduled, 1)?;
        if completed {
            checked_aggregate_add(&mut self.completed, 1)?;
        }
        Ok(())
    }
    fn merge(&mut self, other: &Self) -> Result<(), ReportingError> {
        checked_aggregate_add(&mut self.completed, other.completed)?;
        checked_aggregate_add(&mut self.scheduled, other.scheduled)
    }
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportHabitBucket {
    pub key: String,
    pub completed: String,
    pub scheduled: String,
}
fn habit_bucket(key: String, counts: HabitCounts) -> ReportHabitBucket {
    ReportHabitBucket {
        key,
        completed: counts.completed.to_string(),
        scheduled: counts.scheduled.to_string(),
    }
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportHabitAnalytics {
    pub id: String,
    pub name: String,
    pub list_title: String,
    pub retired: bool,
    pub completed: String,
    pub scheduled: String,
    pub consistency_percent: Option<f64>,
    pub current_streak: String,
    pub longest_streak: String,
    pub recorded_work_seconds: String,
    pub days: Vec<ReportHabitBucket>,
    pub weeks: Vec<ReportHabitBucket>,
    pub months: Vec<ReportHabitBucket>,
}
struct HabitAggregate {
    name: String,
    list_title: String,
    retired: bool,
    days: BTreeMap<String, HabitCounts>,
    work: u64,
}
fn habit_analytics(
    conn: &Connection,
    history: &ReportHistorySnapshot,
    daily: &[ReportDailySeriesPoint],
    scope: &ResolvedReportScope,
) -> Result<Vec<ReportHabitAnalytics>, ReportingError> {
    let (Some(first), Some(last)) = (daily.first(), daily.last()) else {
        return Ok(vec![]);
    };
    // Persisted original slots, including retired and paused rules. Read only:
    // neither missing schedule days nor future periods are manufactured.
    let mut statement = conn.prepare(
        "SELECT h.id,h.name,h.list_id,l.title,h.deleted,p.day,p.target,p.checked,p.unit,p.task_id,
                COALESCE((SELECT SUM(s.duration_seconds) FROM sessions s
                          WHERE s.task_id=p.task_id AND s.kind='work'),0)
         FROM habits h JOIN lists l ON l.id=h.list_id
         LEFT JOIN habit_periods p ON p.habit_id=h.id ORDER BY h.id,p.day,p.slot",
    )?;
    let mut rows = statement.query([])?;
    let mut habits = BTreeMap::<String, HabitAggregate>::new();
    let mut task_to_habit = HashMap::<TaskId, String>::new();
    while let Some(row) = rows.next()? {
        let list = parse_list_id(row.get(2)?)?;
        let task = row
            .get::<_, Option<String>>(9)?
            .map(|id| parse_task_id("habit.task_id", id))
            .transpose()?;
        if !history.range.includes_list(Some(list)) || !scope.includes(Some(list), task) {
            continue;
        }
        let id: String = row.get(0)?;
        let name = row.get(1)?;
        let list_title = row.get(3)?;
        let retired = row.get(4)?;
        let habit = habits.entry(id.clone()).or_insert(HabitAggregate {
            name,
            list_title,
            retired,
            days: BTreeMap::new(),
            work: 0,
        });
        if let Some(task) = task {
            task_to_habit.insert(task, id);
        }
        let Some(day) = row.get::<_, Option<String>>(5)? else {
            continue;
        };
        if day > last.local_date {
            continue;
        }
        let target: i64 = row.get(6)?;
        let checked: i64 = row.get(7)?;
        let unit: String = row.get(8)?;
        let work: i64 = row.get(10)?;
        let progress = if unit == "seconds" {
            checked.max(work)
        } else {
            checked
        };
        habit.days.entry(day).or_default().add(progress >= target)?;
    }
    // Real session credit in the selected instant range, not a goal, manual
    // check-in or lifetime balance. Each original session belongs to one habit.
    for (session, credit) in history.period_session_rows()? {
        if session.kind != SessionKind::Work {
            continue;
        }
        if let Some(habit) = session
            .task_id
            .and_then(|id| task_to_habit.get(&id))
            .and_then(|id| habits.get_mut(id))
        {
            checked_aggregate_add(&mut habit.work, credit.observed_seconds)?;
            checked_aggregate_add(&mut habit.work, credit.unallocated_seconds)?;
        }
    }
    let mut output = Vec::new();
    for (id, habit) in habits {
        let mut current = 0u64;
        let mut longest = 0u64;
        let mut total = HabitCounts::default();
        let mut days = Vec::new();
        let mut weeks = BTreeMap::<String, HabitCounts>::new();
        let mut months = BTreeMap::<String, HabitCounts>::new();
        for (day, counts) in habit.days {
            // Streak is consecutive scheduled days fully completed through
            // the selected end; unscheduled days do not break it.
            if counts.completed == counts.scheduled {
                checked_aggregate_add(&mut current, 1)?;
                longest = longest.max(current);
            } else {
                current = 0;
            }
            if day < first.local_date {
                continue;
            }
            let date: NaiveDate = day
                .parse()
                .map_err(|_| ReportingError::TimezoneConversionFailed(day.clone()))?;
            let monday = date
                .checked_sub_signed(chrono::Duration::days(i64::from(
                    date.weekday().num_days_from_monday(),
                )))
                .ok_or(ReportingError::DailySeriesRangeTooLong)?;
            weeks
                .entry(monday.to_string())
                .or_default()
                .merge(&counts)?;
            months
                .entry(day.chars().take(7).collect())
                .or_default()
                .merge(&counts)?;
            total.merge(&counts)?;
            days.push(habit_bucket(day, counts));
        }
        if habit.retired && total.scheduled == 0 && habit.work == 0 {
            continue;
        }
        output.push(ReportHabitAnalytics {
            id,
            name: habit.name,
            list_title: habit.list_title,
            retired: habit.retired,
            completed: total.completed.to_string(),
            scheduled: total.scheduled.to_string(),
            consistency_percent: ratio(total.completed, total.scheduled).map(|p| p * 100.0),
            current_streak: current.to_string(),
            longest_streak: longest.to_string(),
            recorded_work_seconds: habit.work.to_string(),
            days,
            weeks: weeks
                .into_iter()
                .map(|(key, value)| habit_bucket(key, value))
                .collect(),
            months: months
                .into_iter()
                .map(|(key, value)| habit_bucket(key, value))
                .collect(),
        });
    }
    output.sort_by(|a, b| {
        a.name
            .to_lowercase()
            .cmp(&b.name.to_lowercase())
            .then(a.id.cmp(&b.id))
    });
    Ok(output)
}

pub fn report_overview(
    conn: &Connection,
    range: ReportRange,
    display_timezone: &str,
) -> Result<ReportOverview, ReportingError> {
    report_overview_scoped(
        conn,
        range,
        display_timezone,
        ReportClassification::default(),
    )
}
pub fn report_overview_scoped(
    conn: &Connection,
    range: ReportRange,
    display_timezone: &str,
    classification: ReportClassification,
) -> Result<ReportOverview, ReportingError> {
    // One current classification and one SQLite snapshot for every section.
    let tx = conn.unchecked_transaction()?;
    let scope = ResolvedReportScope::read(&tx, classification)?;
    let history = read_report_history(&tx, range, &scope)?;
    let mut overview = overview_from_history(&history, display_timezone)?;
    overview.activity_calendar = Some(activity_calendar(
        &tx,
        &history.range,
        display_timezone,
        &scope,
    )?);
    overview.planned_actual = planned_actual(
        &tx,
        &history.range,
        display_timezone,
        &overview.daily_series,
        &scope,
    )?;
    let previous = read_report_history(
        &tx,
        previous_report_range(&history.range, display_timezone)?,
        &scope,
    )?;
    overview.comparison = Some(compare_periods(&history, &previous)?);
    overview.habits = habit_analytics(&tx, &history, &overview.daily_series, &scope)?;
    overview.classified_time = scope.classified_time(&history)?;
    overview.classification = scope.options;
    tx.commit()?;
    Ok(overview)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn snapshot_session(
        task_id: Option<TaskId>,
        list_id: Option<ListId>,
        list_title: Option<&str>,
        kind: SessionKind,
        started_at: &str,
        duration_seconds: u64,
    ) -> ReportSessionRow {
        ReportSessionRow {
            id: SessionId::generate(),
            task_id,
            task_title: task_id.map(|_| "Task".to_owned()),
            list_id,
            list_title: list_title.map(str::to_owned),
            kind,
            source: SessionSource::Focus,
            started_at: started_at.to_owned(),
            ended_at: started_at.to_owned(),
            duration_seconds,
            updated_at: started_at.to_owned(),
            task_archived: false,
            list_archived: false,
        }
    }

    fn completed_snapshot_task(
        task_id: TaskId,
        list_id: ListId,
        title: &str,
        est_seconds: Option<u32>,
        time_taken_seconds: u64,
        completed_at: &str,
    ) -> ReportCompletedTaskRow {
        ReportCompletedTaskRow {
            task_id,
            list_id,
            task_title: title.to_owned(),
            list_title: "Metrics".to_owned(),
            est_seconds,
            original_est_seconds: est_seconds,
            original_est_state: if est_seconds.is_some() {
                "known"
            } else {
                "unestimated"
            }
            .into(),
            completed_at: completed_at.to_owned(),
            time_taken_seconds,
            accuracy_actual_seconds: Some(time_taken_seconds),
            task_archived: false,
            list_archived: false,
        }
    }

    // Explicit observed fixture spans; production never reconstructs timing
    // from a legacy session's duration and start.
    fn with_observed_fixture_basis(mut history: ReportHistorySnapshot) -> ReportHistorySnapshot {
        history.time_basis.sessions = history
            .sessions
            .iter()
            .cloned()
            .map(|mut session| {
                let start = DateTime::parse_from_rfc3339(&session.started_at).unwrap();
                let end = start
                    + chrono::Duration::seconds(i64::try_from(session.duration_seconds).unwrap());
                session.ended_at = end.to_rfc3339();
                ReportTimeSession {
                    history: SessionIntervalHistory {
                        original_source: "focus".into(),
                        legacy: false,
                        unallocated_seconds: 0,
                        intervals: vec![crate::persistence::session_intervals::SessionInterval {
                            id: 1,
                            started_at: Some(session.started_at.clone()),
                            ended_at: Some(session.ended_at.clone()),
                            elapsed_ms: None,
                            credited_seconds: session.duration_seconds,
                            observed: true,
                        }],
                    },
                    session,
                    start_in_range: true,
                }
            })
            .collect();
        history
    }

    #[test]
    fn overview_metrics_follow_official_session_derived_definitions() {
        let list_id = ListId::generate();
        let first = TaskId::generate();
        let second = TaskId::generate();
        let partial = TaskId::generate();
        let history = ReportHistorySnapshot {
            time_basis: ReportTimeBasis::default(),
            range: ReportRange {
                start_at: "2026-09-01T00:00:00Z".into(),
                end_at: "2026-10-01T00:00:00Z".into(),
                list_ids: Vec::new(),
            },
            sessions: vec![
                snapshot_session(
                    Some(first),
                    Some(list_id),
                    Some("Metrics"),
                    SessionKind::Work,
                    "2026-09-07T09:00:00Z",
                    3_600,
                ),
                snapshot_session(
                    Some(first),
                    Some(list_id),
                    Some("Metrics"),
                    SessionKind::Break,
                    "2026-09-07T10:00:00Z",
                    900,
                ),
                snapshot_session(
                    Some(second),
                    Some(list_id),
                    Some("Metrics"),
                    SessionKind::Work,
                    "2026-09-08T09:00:00Z",
                    1_800,
                ),
                snapshot_session(
                    Some(partial),
                    Some(list_id),
                    Some("Metrics"),
                    SessionKind::Work,
                    "2026-09-08T11:00:00Z",
                    600,
                ),
            ],
            completed_tasks: vec![
                completed_snapshot_task(
                    first,
                    list_id,
                    "First",
                    Some(4_000),
                    3_600,
                    "2026-09-07T12:00:00Z",
                ),
                completed_snapshot_task(
                    second,
                    list_id,
                    "Second",
                    Some(1_200),
                    1_800,
                    "2026-09-08T12:00:00Z",
                ),
            ],
        };

        let history = with_observed_fixture_basis(history);
        let overview = overview_from_history(&history, "UTC").expect("aggregate overview");
        assert_eq!(overview.planning_accuracy.eligible_count, 2);
        assert_eq!(overview.planning_accuracy.within_count, 1);
        assert_eq!(overview.planning_accuracy.late_count, 1);
        assert_eq!(overview.summary.total_work_days, 2);
        assert_eq!(overview.summary.total_tasks_done, 2);
        assert_eq!(overview.summary.average_tasks_per_work_day, Some(1.0));
        assert_eq!(overview.summary.total_time_seconds, 6_000);
        assert_eq!(
            overview.summary.average_time_per_work_day_seconds,
            Some(3_000.0)
        );
        assert_eq!(
            overview.summary.average_time_per_task_seconds,
            Some(2_000.0)
        );
        assert_eq!(overview.daily_series.len(), 30);
        assert_eq!(overview.daily_series[0].local_date, "2026-09-01");
        assert_eq!(overview.daily_series[0].total_seconds, 0);
        assert_eq!(overview.daily_series[6].local_date, "2026-09-07");
        assert_eq!(overview.daily_series[6].task_seconds, 3_600);
        assert_eq!(overview.focus_patterns.weekday_day_counts[0], 4);
        assert_eq!(
            overview.focus_patterns.weekday_average_seconds[0],
            Some(900.0)
        );
        assert_eq!(overview.focus_patterns.observed_work_by_hour[9], 5400);
        assert_eq!(overview.focus_patterns.work_starts_by_hour[9], 2);
        assert_eq!(overview.daily_series[6].break_seconds, 900);
        assert_eq!(overview.daily_series[6].total_seconds, 4_500);
        assert_eq!(overview.daily_series[29].local_date, "2026-09-30");
        assert_eq!(overview.daily_series[29].total_seconds, 0);
        assert_eq!(overview.productive.local_hour_start, Some(9));
        assert_eq!(overview.productive.weekday_from_monday, Some(1));
        assert_eq!(overview.productive.month_key.as_deref(), Some("2026-09"));
        assert_eq!(overview.time_by_list.len(), 1);
        assert_eq!(overview.time_by_list[0].work_seconds, 6_000);
    }

    #[test]
    fn planning_accuracy_uses_original_est_and_inclusive_ten_percent_boundaries() {
        let list = ListId::generate();
        let task = |actual| {
            let mut row = completed_snapshot_task(
                TaskId::generate(),
                list,
                "Accuracy",
                Some(100),
                actual,
                T1,
            );
            row.est_seconds = Some(999);
            row
        };
        let mut unknown = task(100);
        unknown.original_est_state = "legacy_unknown".into();
        let mut missing = task(100);
        missing.original_est_seconds = None;
        let mut zero = task(100);
        zero.original_est_seconds = Some(0);
        let result = planning_accuracy(&[
            task(89),
            task(90),
            task(100),
            task(110),
            task(111),
            unknown,
            missing,
            zero,
        ])
        .unwrap();
        assert_eq!(
            result,
            ReportPlanningAccuracy {
                early_count: 1,
                within_count: 3,
                late_count: 1,
                eligible_count: 5,
                excluded_count: 3,
            }
        );
        assert_eq!(planning_accuracy(&[task(u64::MAX)]).unwrap().late_count, 1);
    }

    #[test]
    fn planning_accuracy_empty_and_unknown_samples_remain_empty() {
        assert_eq!(
            planning_accuracy(&[]).unwrap(),
            ReportPlanningAccuracy::default()
        );
        let row = completed_snapshot_task(
            TaskId::generate(),
            ListId::generate(),
            "No estimate",
            None,
            100,
            T1,
        );
        let result = planning_accuracy(&[row]).unwrap();
        assert_eq!(result.eligible_count, 0);
        assert_eq!(result.excluded_count, 1);
    }

    #[test]
    fn overview_punctuality_stacks_early_and_late_variance_and_omits_no_est_tasks() {
        let list_id = ListId::generate();
        let early = TaskId::generate();
        let late = TaskId::generate();
        let on_time = TaskId::generate();
        let no_est = TaskId::generate();
        let history = ReportHistorySnapshot {
            time_basis: ReportTimeBasis::default(),
            range: ReportRange {
                start_at: START.into(),
                end_at: END.into(),
                list_ids: Vec::new(),
            },
            sessions: Vec::new(),
            completed_tasks: vec![
                completed_snapshot_task(early, list_id, "Early", Some(3_600), 1_800, T1),
                completed_snapshot_task(late, list_id, "Late", Some(3_600), 7_200, T2),
                completed_snapshot_task(on_time, list_id, "On time", Some(900), 900, T3),
                completed_snapshot_task(no_est, list_id, "No EST", None, 600, T4),
            ],
        };

        let overview = overview_from_history(&history, "UTC").expect("aggregate punctuality");
        assert_eq!(overview.punctuality.early_seconds, 1_800);
        assert_eq!(overview.punctuality.late_seconds, 3_600);
        let early_percent = overview
            .punctuality
            .early_percent
            .expect("early percentage");
        let late_percent = overview.punctuality.late_percent.expect("late percentage");
        assert!((early_percent - (100.0 / 3.0)).abs() < 1e-9);
        assert!((late_percent - (200.0 / 3.0)).abs() < 1e-9);
        assert_eq!(
            overview.done_tasks[0]
                .timing
                .as_ref()
                .map(|value| value.kind),
            Some(ReportCompletionTimingKind::Early)
        );
        assert_eq!(
            overview.done_tasks[1]
                .timing
                .as_ref()
                .map(|value| value.kind),
            Some(ReportCompletionTimingKind::Late)
        );
        assert_eq!(
            overview.done_tasks[2]
                .timing
                .as_ref()
                .map(|value| value.kind),
            Some(ReportCompletionTimingKind::OnTime)
        );
        assert!(overview.done_tasks[3].timing.is_none());
    }

    #[test]
    fn overview_groups_session_starts_in_display_timezone_across_dst_fallback() {
        let list_id = ListId::generate();
        let task_id = TaskId::generate();
        let history = ReportHistorySnapshot {
            time_basis: ReportTimeBasis::default(),
            range: ReportRange {
                start_at: "2026-11-01T00:00:00Z".into(),
                end_at: "2026-11-02T12:00:00Z".into(),
                list_ids: Vec::new(),
            },
            sessions: vec![
                snapshot_session(
                    Some(task_id),
                    Some(list_id),
                    Some("Metrics"),
                    SessionKind::Work,
                    "2026-11-01T05:30:00Z",
                    1_200,
                ),
                snapshot_session(
                    Some(task_id),
                    Some(list_id),
                    Some("Metrics"),
                    SessionKind::Work,
                    "2026-11-01T06:30:00Z",
                    1_800,
                ),
                snapshot_session(
                    Some(task_id),
                    Some(list_id),
                    Some("Metrics"),
                    SessionKind::Break,
                    "2026-11-02T05:30:00Z",
                    300,
                ),
            ],
            completed_tasks: Vec::new(),
        };

        let history = with_observed_fixture_basis(history);
        let overview =
            overview_from_history(&history, "America/New_York").expect("timezone aggregation");
        assert_eq!(overview.summary.total_work_days, 1);
        assert_eq!(overview.summary.total_time_seconds, 3_000);
        assert_eq!(overview.productive.local_hour_start, Some(1));
        assert_eq!(overview.daily_series.len(), 3);
        assert_eq!(overview.daily_series[0].local_date, "2026-10-31");
        assert_eq!(overview.daily_series[0].total_seconds, 0);
        assert_eq!(overview.daily_series[1].local_date, "2026-11-01");
        assert_eq!(overview.daily_series[1].task_seconds, 3_000);
        assert_eq!(overview.daily_series[2].local_date, "2026-11-02");
        assert_eq!(overview.daily_series[2].break_seconds, 300);
    }

    #[test]
    fn daily_series_rejects_unbounded_multi_decade_calendar_without_allocating_dates() {
        let history = ReportHistorySnapshot {
            time_basis: ReportTimeBasis::default(),
            range: ReportRange {
                start_at: "1990-01-01T00:00:00Z".into(),
                end_at: "2026-01-01T00:00:00Z".into(),
                list_ids: Vec::new(),
            },
            sessions: Vec::new(),
            completed_tasks: Vec::new(),
        };
        assert!(matches!(
            overview_from_history(&history, "UTC"),
            Err(ReportingError::DailySeriesRangeTooLong)
        ));
    }

    #[test]
    fn overview_zero_session_completion_does_not_divide_by_zero_or_invent_productive_time() {
        let list_id = ListId::generate();
        let task_id = TaskId::generate();
        let history = ReportHistorySnapshot {
            time_basis: ReportTimeBasis::default(),
            range: ReportRange {
                start_at: START.into(),
                end_at: END.into(),
                list_ids: Vec::new(),
            },
            sessions: Vec::new(),
            completed_tasks: vec![completed_snapshot_task(
                task_id,
                list_id,
                "Marked done",
                Some(600),
                0,
                T1,
            )],
        };

        let overview = overview_from_history(&history, "UTC").expect("zero-session overview");
        assert_eq!(overview.summary.total_work_days, 0);
        assert!(!overview.daily_series.is_empty());
        assert!(overview
            .daily_series
            .iter()
            .all(|day| day.total_seconds == 0));
        assert_eq!(overview.summary.total_tasks_done, 1);
        assert_eq!(overview.summary.average_tasks_per_work_day, None);
        assert_eq!(overview.summary.average_time_per_work_day_seconds, None);
        assert_eq!(overview.summary.average_time_per_task_seconds, None);
        assert_eq!(overview.productive.local_hour_start, None);
        assert_eq!(overview.productive.weekday_from_monday, None);
        assert_eq!(overview.productive.month_key, None);
        assert_eq!(
            overview.done_tasks[0]
                .timing
                .as_ref()
                .map(|value| value.kind),
            Some(ReportCompletionTimingKind::Early)
        );
        assert_eq!(
            overview.done_tasks[0]
                .timing
                .as_ref()
                .map(|value| value.difference_seconds),
            Some(600)
        );
    }

    #[test]
    fn overview_rejects_invalid_display_timezone_before_aggregation() {
        let history = ReportHistorySnapshot {
            time_basis: ReportTimeBasis::default(),
            range: ReportRange {
                start_at: START.into(),
                end_at: END.into(),
                list_ids: Vec::new(),
            },
            sessions: Vec::new(),
            completed_tasks: Vec::new(),
        };

        assert!(matches!(
            overview_from_history(&history, "Not/A_Real_Zone"),
            Err(ReportingError::InvalidDisplayTimezone(_))
        ));
    }

    use crate::domain::lists::NewListInput;
    use crate::domain::model::PlanningLane;
    use crate::domain::tasks::NewTaskInput;
    use crate::persistence::lists::create_list;
    use crate::persistence::run_migrations;
    use crate::persistence::tasks::{archive_task, permanently_delete_task};
    use rusqlite::{params, Connection};

    const START: &str = "2026-09-30T00:00:00Z";
    const END: &str = "2026-10-01T00:00:00Z";
    const T0: &str = "2026-09-30T09:00:00Z";
    const T1: &str = "2026-09-30T10:00:00Z";
    const T2: &str = "2026-09-30T11:00:00Z";
    const T3: &str = "2026-09-30T12:00:00Z";
    const T4: &str = "2026-09-30T13:00:00Z";

    fn migrated() -> Connection {
        let mut conn = Connection::open_in_memory().expect("open report database");
        run_migrations(&mut conn).expect("migrate report database");
        conn
    }

    fn create_test_list(conn: &mut Connection, title: &str) -> ListId {
        create_list(
            conn,
            NewListInput {
                title: title.into(),
                color: None,
                icon_asset: None,
            },
            T0,
        )
        .expect("create report list")
        .id
    }

    fn create_test_task(
        conn: &mut Connection,
        list_id: ListId,
        title: &str,
        est: Option<u32>,
    ) -> TaskId {
        crate::persistence::tasks::create_task(
            conn,
            NewTaskInput {
                list_id,
                title: title.into(),
                manual_lane: PlanningLane::Today,
                est_seconds: est,
            },
            T0,
        )
        .expect("create report task")
        .id
    }

    fn insert_session(
        conn: &Connection,
        task_id: Option<TaskId>,
        kind: &str,
        started_at: &str,
        duration_seconds: i64,
    ) {
        conn.execute(
            "INSERT INTO sessions (
                id, task_id, kind, started_at, ended_at, duration_seconds,
                source, created_at, updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?4, ?5, 'focus', ?4, ?4)",
            params![
                SessionId::generate().to_string(),
                task_id.map(|id| id.to_string()),
                kind,
                started_at,
                duration_seconds,
            ],
        )
        .expect("insert report session");
    }

    #[test]
    fn report_range_and_list_filter_project_closed_history_without_mutating_state() {
        let mut conn = migrated();
        let alpha = create_test_list(&mut conn, "Alpha");
        let beta = create_test_list(&mut conn, "Beta");
        let alpha_task = create_test_task(&mut conn, alpha, "Alpha task", Some(900));
        let beta_task = create_test_task(&mut conn, beta, "Beta task", None);

        insert_session(&conn, Some(alpha_task), "work", T1, 600);
        insert_session(&conn, Some(alpha_task), "break", T2, 120);
        insert_session(&conn, None, "break", T3, 60);
        insert_session(&conn, Some(beta_task), "work", T4, 300);
        insert_session(&conn, Some(alpha_task), "work", "2026-09-29T23:59:59Z", 30);

        conn.execute(
            "UPDATE tasks SET completed_at = ?1 WHERE id IN (?2, ?3)",
            params![T4, alpha_task.to_string(), beta_task.to_string()],
        )
        .expect("complete report tasks");

        let all = report_history_snapshot(
            &conn,
            ReportRange {
                start_at: START.into(),
                end_at: END.into(),
                list_ids: Vec::new(),
            },
        )
        .expect("all-list report");
        assert_eq!(all.sessions.len(), 4);
        assert_eq!(all.completed_tasks.len(), 2);
        assert!(all.sessions.iter().any(|row| row.task_id.is_none()));

        let alpha_only = report_history_snapshot(
            &conn,
            ReportRange {
                start_at: START.into(),
                end_at: END.into(),
                list_ids: vec![alpha],
            },
        )
        .expect("alpha report");
        assert_eq!(alpha_only.sessions.len(), 2);
        assert!(alpha_only
            .sessions
            .iter()
            .all(|row| row.list_id == Some(alpha)));
        assert_eq!(alpha_only.completed_tasks.len(), 1);
        assert_eq!(alpha_only.completed_tasks[0].task_id, alpha_task);

        let alpha_and_beta = report_history_snapshot(
            &conn,
            ReportRange {
                start_at: START.into(),
                end_at: END.into(),
                list_ids: vec![alpha, beta],
            },
        )
        .expect("multi-list report");
        assert_eq!(alpha_and_beta.sessions.len(), 3);
        assert!(alpha_and_beta
            .sessions
            .iter()
            .all(|row| row.list_id == Some(alpha) || row.list_id == Some(beta)));
        assert_eq!(alpha_and_beta.completed_tasks.len(), 2);
    }

    #[test]
    fn archived_history_remains_reportable_and_permanent_task_delete_removes_it() {
        let mut conn = migrated();
        let list_id = create_test_list(&mut conn, "Archived");
        let task_id = create_test_task(&mut conn, list_id, "Historical", Some(600));
        insert_session(&conn, Some(task_id), "work", T1, 480);
        conn.execute(
            "UPDATE tasks SET completed_at = ?1 WHERE id = ?2",
            params![T2, task_id.to_string()],
        )
        .expect("complete historical task");

        archive_task(&mut conn, task_id, T3).expect("archive historical task");
        conn.execute(
            "UPDATE lists SET archived_at = ?1 WHERE id = ?2",
            params![T3, list_id.to_string()],
        )
        .expect("archive historical list");

        let archived = report_history_snapshot(
            &conn,
            ReportRange {
                start_at: START.into(),
                end_at: END.into(),
                list_ids: Vec::new(),
            },
        )
        .expect("archived report");
        assert_eq!(archived.sessions.len(), 1);
        assert_eq!(archived.completed_tasks.len(), 1);
        assert!(archived.sessions[0].task_archived);
        assert!(archived.sessions[0].list_archived);
        assert!(archived.completed_tasks[0].task_archived);
        assert!(archived.completed_tasks[0].list_archived);

        permanently_delete_task(&mut conn, task_id).expect("permanently delete task");
        let after_delete = report_history_snapshot(
            &conn,
            ReportRange {
                start_at: START.into(),
                end_at: END.into(),
                list_ids: Vec::new(),
            },
        )
        .expect("post-delete report");
        assert!(after_delete.sessions.is_empty());
        assert!(after_delete.completed_tasks.is_empty());
    }

    #[test]
    fn time_basis_includes_crossing_observed_interval_and_dated_adjustment_once() {
        use crate::domain::tasks::SetTaskTimeTakenInput;
        use crate::persistence::sessions::create_manual_work_session;
        use crate::persistence::task_metadata::set_task_time_taken;
        let mut conn = migrated();
        let list_id = create_test_list(&mut conn, "Crossing");
        let task_id = create_test_task(&mut conn, list_id, "Midnight", Some(600));
        let span = create_manual_work_session(
            &mut conn,
            task_id,
            "2026-09-29T23:59:50Z",
            "2026-09-30T00:00:10Z",
            20,
            T0,
        )
        .unwrap();
        // Old unknown allocation before the selected day remains a lifetime balance.
        conn.execute(
            "UPDATE tasks SET manual_time_adjustment_seconds = -5 WHERE id = ?1",
            [task_id.to_string()],
        )
        .unwrap();
        set_task_time_taken(
            &mut conn,
            task_id,
            SetTaskTimeTakenInput { total_seconds: 30 },
            T1,
        )
        .unwrap();
        let zero = create_manual_work_session(&mut conn, task_id, T1, T1, 0, T1).unwrap();
        let history = report_history_snapshot(
            &conn,
            ReportRange {
                start_at: START.into(),
                end_at: END.into(),
                list_ids: vec![list_id],
            },
        )
        .unwrap();
        assert!(
            history.sessions.is_empty(),
            "compatibility view omits crossing start and zero credit"
        );
        assert_eq!(history.time_basis.sessions.len(), 1);
        let row = &history.time_basis.sessions[0];
        assert_eq!(row.session.id, span.id);
        assert!(!row.start_in_range);
        assert_eq!(row.history.unallocated_seconds, 0);
        assert_eq!(row.history.intervals[0].credited_seconds, 20);
        assert_eq!(history.time_basis.adjustments.len(), 1);
        assert_eq!(history.time_basis.adjustments[0].delta_seconds, "15");
        let credit = history.period_credit().unwrap();
        assert_eq!(credit.observed_work_seconds, 10);
        assert_eq!(credit.unallocated_work_seconds, 0);
        assert_eq!(credit.adjustment_seconds, 15);
        assert_eq!(credit.corrected_work_seconds().unwrap(), 25);
        let attribution = history.period_attribution("UTC").unwrap();
        assert_eq!(attribution.totals, credit);
        assert_eq!(attribution.days["2026-09-30"].credit, credit);
        assert_eq!(attribution.work_by_hour[0], 10);
        assert_eq!(attribution.work_starts_by_hour.iter().sum::<u64>(), 0);
        assert_eq!(
            attribution.sessions,
            vec![ReportSessionPeriodCredit {
                session_id: span.id,
                observed_seconds: 10,
                unallocated_seconds: 0,
            }]
        );
        let overview = overview_from_history(&history, "UTC").unwrap();
        let sessions =
            crate::session_reporting::load_sessions_report(&conn, history.range.clone(), true)
                .unwrap();
        let hidden =
            crate::session_reporting::load_sessions_report(&conn, history.range.clone(), false)
                .unwrap();
        assert_eq!(overview.period_credit, credit);
        assert_eq!(sessions.period_credit, credit);
        assert_eq!(hidden.period_credit, credit);
        assert_eq!(overview.summary.total_time_seconds, 10);
        assert_eq!(overview.daily_series[0].task_seconds, 10);
        assert_eq!(sessions.summary.total_focus_seconds, 10);
        assert_eq!(sessions.rows[0].session.id, span.id);
        assert_eq!(sessions.rows[0].session.duration_seconds, 20);
        assert_eq!(sessions.rows[0].period_seconds, Some(10));
        assert_eq!(sessions.adjustments.len(), 1);
        assert!(!history
            .time_basis
            .sessions
            .iter()
            .any(|row| row.session.id == zero.id));
    }

    #[test]
    fn current_classification_filters_once_and_tag_groups_each_receive_full_work() {
        let mut conn = migrated();
        let list = create_test_list(&mut conn, "Selected");
        let other = create_test_list(&mut conn, "Other");
        let task = create_test_task(&mut conn, list, "Two tags", None);
        let excluded = create_test_task(&mut conn, other, "One tag", None);
        for (id, name) in [("a", "Alpha"), ("b", "Beta")] {
            conn.execute(
                "INSERT INTO tags(id,name,name_key,color) VALUES(?1,?2,?1,'#123456')",
                rusqlite::params![id, name],
            )
            .unwrap();
        }
        for (task, tag) in [(task, "a"), (task, "b"), (excluded, "a")] {
            conn.execute(
                "INSERT INTO task_tags(task_id,tag_id) VALUES(?1,?2)",
                rusqlite::params![task.to_string(), tag],
            )
            .unwrap();
        }
        conn.execute(
            "INSERT INTO home_folders(id,revision,title) VALUES('f','1','Folder')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO home_folder_lists(list_id,folder_id) VALUES(?1,'f')",
            [list.to_string()],
        )
        .unwrap();
        for (task, seconds, end) in [
            (task, 110, "2026-09-30T09:01:50Z"),
            (excluded, 60, "2026-09-30T09:01:00Z"),
        ] {
            crate::persistence::sessions::create_manual_work_session(
                &mut conn, task, T0, end, seconds, T2,
            )
            .unwrap();
        }
        let range = ReportRange {
            start_at: START.into(),
            end_at: END.into(),
            list_ids: vec![],
        };
        let classification = ReportClassification {
            tag_ids: vec!["a".into(), "b".into()],
            folder_ids: vec!["f".into()],
        };
        let report =
            report_overview_scoped(&conn, range.clone(), "UTC", classification.clone()).unwrap();
        assert_eq!(report.summary.total_time_seconds, 110);
        assert_eq!(report.classified_time.tags.len(), 2);
        assert!(report
            .classified_time
            .tags
            .iter()
            .all(|row| row.work_seconds == "110"));
        assert_eq!(report.classified_time.folders[0].work_seconds, "110");
        let sessions = crate::session_reporting::load_sessions_report_scoped(
            &conn,
            range.clone(),
            true,
            classification.clone(),
        )
        .unwrap();
        assert_eq!(sessions.rows.len(), 1);
        assert_eq!(sessions.summary.total_focus_seconds, 110);
        let empty = report_overview_scoped(
            &conn,
            ReportRange {
                list_ids: vec![other],
                ..range.clone()
            },
            "UTC",
            classification,
        )
        .unwrap();
        assert_eq!(empty.summary.total_time_seconds, 0);
        conn.execute(
            "DELETE FROM home_folder_lists WHERE list_id=?1",
            [list.to_string()],
        )
        .unwrap();
        let moved = report_overview_scoped(
            &conn,
            range,
            "UTC",
            ReportClassification {
                tag_ids: vec![],
                folder_ids: vec!["f".into()],
            },
        )
        .unwrap();
        assert_eq!(moved.summary.total_time_seconds, 0);
    }

    #[test]
    fn habit_analytics_uses_original_slots_and_real_time_with_scheduled_day_streaks() {
        let mut conn = migrated();
        let list = create_test_list(&mut conn, "Habit report");
        let task = create_test_task(&mut conn, list, "Timer habit", None);
        conn.execute("INSERT INTO habits(id,list_id,name,config,deleted,next_day) VALUES('habit',?1,'Read','{}',1,'2026-09-30')", [list.to_string()]).unwrap();
        for (day, slot, target, checked, unit, task_id) in [
            ("2026-09-21", "", 1, 1, "count", None),
            ("2026-09-23", "", 1, 0, "count", None),
            ("2026-09-25", "", 1, 1, "count", None),
            (
                "2026-09-28",
                "09:00",
                60,
                0,
                "seconds",
                Some(task.to_string()),
            ),
            ("2026-09-28", "10:00", 1, 1, "count", None),
        ] {
            conn.execute("INSERT INTO habit_periods(habit_id,day,slot,timezone,name,label,unit,target,timer,in_focus,on_calendar,task_id,checked)
                VALUES('habit',?1,?2,'UTC','Original','',''||?5,?3,1,0,0,?6,?4)",
                rusqlite::params![day,slot,target,checked,unit,task_id]).unwrap();
        }
        crate::persistence::sessions::create_manual_work_session(
            &mut conn,
            task,
            "2026-09-28T09:00:00Z",
            "2026-09-28T09:01:00Z",
            60,
            T2,
        )
        .unwrap();
        let report = report_overview(
            &conn,
            ReportRange {
                start_at: "2026-09-25T00:00:00Z".into(),
                end_at: "2026-09-30T00:00:00Z".into(),
                list_ids: vec![list],
            },
            "UTC",
        )
        .unwrap();
        let habit = &report.habits[0];
        assert_eq!(habit.completed, "3");
        assert_eq!(habit.scheduled, "3");
        assert_eq!(habit.consistency_percent, Some(100.0));
        assert_eq!(habit.current_streak, "2");
        assert_eq!(habit.longest_streak, "2");
        assert_eq!(habit.recorded_work_seconds, "60");
        assert_eq!(habit.weeks.len(), 2);
        assert_eq!(habit.months.len(), 1);
        assert!(habit.retired);
    }

    #[test]
    fn comparison_equal_local_days_and_undefined_samples() {
        let range = ReportRange {
            start_at: "2026-03-28T22:00:00Z".into(),
            end_at: "2026-03-29T21:00:00Z".into(),
            list_ids: vec![ListId::generate()],
        };
        let previous = previous_report_range(&range, "Europe/Athens").unwrap();
        assert_eq!(
            parse_stored_timestamp("start", &previous.start_at).unwrap(),
            parse_stored_timestamp("start", "2026-03-27T22:00:00Z").unwrap()
        );
        assert_eq!(previous.end_at, range.start_at);
        assert_eq!(previous.list_ids, range.list_ids);
        let mut current =
            attribution_snapshot("2026-03-29T08:00:00Z", "2026-03-29T08:01:00Z", 60, 20);
        current.range = range;
        let empty = ReportHistorySnapshot {
            range: previous,
            sessions: vec![],
            completed_tasks: vec![],
            time_basis: ReportTimeBasis::default(),
        };
        let result = compare_periods(&current, &empty).unwrap();
        assert_eq!(result.work_delta_seconds, "80");
        assert_eq!(result.current.mean_observed_session_seconds, Some(60.0));
        assert_eq!(result.previous.mean_observed_session_seconds, None);
        assert_eq!(result.mean_session_delta_seconds, None);
        assert_eq!(result.accuracy_delta_pp, None);
        let list = ListId::generate();
        current.completed_tasks = vec![completed_snapshot_task(
            TaskId::generate(),
            list,
            "Within",
            Some(100),
            110,
            T1,
        )];
        let mut before = empty;
        before.completed_tasks = vec![
            completed_snapshot_task(TaskId::generate(), list, "Within", Some(100), 90, T1),
            completed_snapshot_task(TaskId::generate(), list, "Late", Some(100), 111, T1),
        ];
        let result = compare_periods(&current, &before).unwrap();
        assert_eq!(result.accuracy_delta_pp, Some(50.0));
        assert_eq!(result.completed_delta, "-1");
    }

    #[test]
    fn planned_actual_counts_demand_and_union_without_inventing_observed_time() {
        use crate::persistence::sessions::create_manual_work_session;
        let mut conn = migrated();
        let list = create_test_list(&mut conn, "Plan");
        let other = create_test_list(&mut conn, "Excluded");
        let task = create_test_task(&mut conn, list, "Work", Some(900));
        let excluded = create_test_task(&mut conn, other, "Other", Some(900));
        let ms = |value: &str| {
            DateTime::parse_from_rfc3339(value)
                .unwrap()
                .timestamp_millis()
        };
        // Two overlapping reservations, plus one that crosses local midnight.
        for (id, task, start, end) in [
            ("a", task, "2026-09-30T09:00:00Z", "2026-09-30T10:00:00Z"),
            ("b", task, "2026-09-30T09:30:00Z", "2026-09-30T10:30:00Z"),
            ("c", task, "2026-09-30T20:30:00Z", "2026-09-30T21:30:00Z"),
            (
                "d",
                excluded,
                "2026-09-30T09:00:00Z",
                "2026-09-30T11:00:00Z",
            ),
        ] {
            conn.execute(
                "INSERT INTO calendar_blocks(id,task_id,start_ms,end_ms) VALUES(?1,?2,?3,?4)",
                rusqlite::params![id, task.to_string(), ms(start), ms(end)],
            )
            .unwrap();
        }
        create_manual_work_session(
            &mut conn,
            task,
            "2026-09-30T09:00:00Z",
            "2026-09-30T09:01:00Z",
            60,
            T2,
        )
        .unwrap();
        let report = report_overview(
            &conn,
            ReportRange {
                start_at: "2026-09-29T21:00:00Z".into(),
                end_at: "2026-10-01T21:00:00Z".into(),
                list_ids: vec![list],
            },
            "Europe/Athens",
        )
        .unwrap();
        assert_eq!(report.planned_actual.len(), 2);
        let day = &report.planned_actual[0];
        assert_eq!(day.local_date, "2026-09-30");
        assert_eq!(day.planned_ms, 9_000_000);
        assert_eq!(day.covered_ms, 7_200_000);
        assert_eq!(day.observed_work_seconds, 60);
        assert_eq!(day.difference_ms, -8_940_000);
        assert_eq!(report.planned_actual[1].planned_ms, 1_800_000);
        assert_eq!(report.planned_actual[1].covered_ms, 1_800_000);
        assert_eq!(report.planned_actual[1].observed_work_seconds, 0);
    }

    #[test]
    fn planned_actual_uses_real_dst_day_lengths_and_separate_unknown_credit() {
        let mut conn = migrated();
        let list = create_test_list(&mut conn, "Fold");
        let task = create_test_task(&mut conn, list, "Fold", None);
        let ms = |value: &str| {
            DateTime::parse_from_rfc3339(value)
                .unwrap()
                .timestamp_millis()
        };
        conn.execute(
            "INSERT INTO calendar_blocks(id,task_id,start_ms,end_ms) VALUES('fold',?1,?2,?3)",
            rusqlite::params![
                task.to_string(),
                ms("2026-10-25T00:30:00Z"),
                ms("2026-10-25T02:30:00Z")
            ],
        )
        .unwrap();
        let range = ReportRange {
            start_at: "2026-10-24T21:00:00Z".into(),
            end_at: "2026-10-25T22:00:00Z".into(),
            list_ids: vec![list],
        };
        let daily = vec![ReportDailySeriesPoint {
            local_date: "2026-10-25".into(),
            task_seconds: 35,
            break_seconds: 0,
            total_seconds: 35,
            period_credit: ReportPeriodCredit {
                observed_work_seconds: 10,
                unallocated_work_seconds: 25,
                adjustment_seconds: -5,
                ..Default::default()
            },
        }];
        let days = planned_actual(
            &conn,
            &range,
            "Europe/Athens",
            &daily,
            &ResolvedReportScope::default(),
        )
        .unwrap();
        assert_eq!(days[0].planned_ms, 7_200_000);
        assert_eq!(days[0].covered_ms, 7_200_000);
        assert_eq!(days[0].observed_work_seconds, 10);
        assert_eq!(days[0].unallocated_work_seconds, 25);
        assert_eq!(days[0].adjustment_seconds, -5);
        assert_eq!(days[0].difference_ms, -7_190_000);
    }

    #[test]
    fn annual_activity_preserves_local_year_list_scope_and_historic_habit_goals() {
        use crate::persistence::sessions::create_manual_work_session;
        let mut conn = migrated();
        let list = create_test_list(&mut conn, "Annual");
        let other = create_test_list(&mut conn, "Other");
        let task = create_test_task(&mut conn, list, "Crossing", Some(60));
        let habit_task = create_test_task(&mut conn, list, "Habit duration", None);
        let excluded = create_test_task(&mut conn, other, "Other list", None);
        // Athens local midnight at the start of leap year 2028.
        create_manual_work_session(
            &mut conn,
            task,
            "2027-12-31T21:59:50Z",
            "2027-12-31T22:00:10Z",
            20,
            "2028-01-01T10:00:00Z",
        )
        .unwrap();
        create_manual_work_session(
            &mut conn,
            habit_task,
            "2028-01-01T09:00:00Z",
            "2028-01-01T09:01:00Z",
            60,
            "2028-01-01T10:00:00Z",
        )
        .unwrap();
        create_manual_work_session(
            &mut conn,
            excluded,
            "2028-01-01T10:00:00Z",
            "2028-01-01T10:01:00Z",
            60,
            "2028-01-01T11:00:00Z",
        )
        .unwrap();
        conn.execute(
            "UPDATE tasks SET completed_at='2028-01-01T10:00:00Z' WHERE id=?1",
            [task.to_string()],
        )
        .unwrap();
        conn.execute("INSERT INTO habits(id,list_id,name,config,deleted,next_day) VALUES('retired',?1,'Habit','{}',1,'2028-01-02')", [list.to_string()]).unwrap();
        conn.execute("INSERT INTO habit_periods(habit_id,day,slot,timezone,name,label,unit,target,timer,in_focus,on_calendar,task_id,checked)
            VALUES('retired','2028-01-01','09:00','Europe/Athens','Old goal','','seconds',60,1,0,0,?1,0),
                  ('retired','2028-01-01','10:00','Europe/Athens','Old goal','','count',2,0,0,0,NULL,1)", [habit_task.to_string()]).unwrap();
        let result = report_overview(
            &conn,
            ReportRange {
                start_at: "2027-12-31T22:00:00Z".into(),
                end_at: "2028-01-01T22:00:00Z".into(),
                list_ids: vec![list],
            },
            "Europe/Athens",
        )
        .unwrap();
        let calendar = result.activity_calendar.unwrap();
        assert_eq!(calendar.year, 2028);
        assert_eq!(calendar.days.len(), 366);
        assert_eq!(
            calendar.days[0],
            ReportActivityDay {
                local_date: "2028-01-01".into(),
                work_seconds: 70,
                completed_tasks: 1,
                work_starts: 1,
                habit_completed: 1,
                habit_scheduled: 2,
            }
        );
        assert_eq!(calendar.days.last().unwrap().local_date, "2028-12-31");
        assert_eq!(calendar.days[1].habit_scheduled, 0);
        assert_eq!(calendar.days[1].work_seconds, 0);
    }

    #[test]
    fn period_credit_partitions_fractional_spans_without_rounding_loss() {
        use crate::persistence::session_intervals::SessionInterval;
        let span = SessionInterval {
            id: 1,
            started_at: Some("2026-09-29T23:59:58.500Z".into()),
            ended_at: Some("2026-09-30T00:00:01.500Z".into()),
            elapsed_ms: Some(3000),
            credited_seconds: 3,
            observed: true,
        };
        let range = |start: &str, end: &str| {
            validate_range(&ReportRange {
                start_at: start.into(),
                end_at: end.into(),
                list_ids: vec![],
            })
            .unwrap()
        };
        let before = range("2026-09-29T00:00:00Z", "2026-09-30T00:00:00Z");
        let after = range("2026-09-30T00:00:00Z", "2026-10-01T00:00:00Z");
        assert_eq!(observed_span_credit(&span, &before).unwrap(), 1);
        assert_eq!(observed_span_credit(&span, &after).unwrap(), 2);
        let full = range("2026-09-29T00:00:00Z", "2026-10-01T00:00:00Z");
        assert_eq!(observed_span_credit(&span, &full).unwrap(), 3);
    }

    fn attribution_snapshot(
        start: &str,
        end: &str,
        observed: u64,
        unknown: u64,
    ) -> ReportHistorySnapshot {
        let session = ReportSessionRow {
            ended_at: end.into(),
            ..snapshot_session(
                Some(TaskId::generate()),
                Some(ListId::generate()),
                Some("Attribution"),
                SessionKind::Work,
                start,
                observed + unknown,
            )
        };
        ReportHistorySnapshot {
            range: ReportRange {
                start_at: start.into(),
                end_at: end.into(),
                list_ids: vec![],
            },
            sessions: vec![],
            completed_tasks: vec![],
            time_basis: ReportTimeBasis {
                sessions: vec![ReportTimeSession {
                    session,
                    history: SessionIntervalHistory {
                        original_source: "focus".into(),
                        legacy: false,
                        intervals: vec![crate::persistence::session_intervals::SessionInterval {
                            id: 1,
                            started_at: Some(start.into()),
                            ended_at: Some(end.into()),
                            elapsed_ms: None,
                            credited_seconds: observed,
                            observed: true,
                        }],
                        unallocated_seconds: unknown,
                    },
                    start_in_range: true,
                }],
                adjustments: vec![],
            },
        }
    }

    #[test]
    fn attribution_conserves_fractional_credit_and_does_not_invent_unknown_hours() {
        let history =
            attribution_snapshot("2026-09-29T23:59:58.500Z", "2026-09-30T00:00:01.500Z", 3, 7);
        let value = history.period_attribution("UTC").unwrap();
        assert_eq!(value.totals, history.period_credit().unwrap());
        assert_eq!(value.days["2026-09-29"].credit.observed_work_seconds, 1);
        assert_eq!(value.days["2026-09-29"].credit.unallocated_work_seconds, 7);
        assert_eq!(value.days["2026-09-30"].credit.observed_work_seconds, 2);
        assert_eq!(value.work_by_hour[23], 1);
        assert_eq!(value.work_by_hour[0], 2);
        assert_eq!(value.work_by_hour.iter().sum::<u64>(), 3);
        assert_eq!(value.work_starts_by_hour[23], 1);
        assert_eq!(value.sessions.len(), 1);
        let patterns = focus_patterns(&value).unwrap();
        assert_eq!(patterns.weekday_average_seconds[1], Some(8.0));
        assert_eq!(patterns.weekday_average_seconds[2], Some(2.0));
        assert_eq!(patterns.weekday_average_seconds[0], None);
        assert_eq!(patterns.observed_work_by_hour.iter().sum::<u64>(), 3);
        assert_eq!(patterns.work_starts_by_hour.iter().sum::<u64>(), 1);
    }

    #[test]
    fn attribution_splits_fall_back_and_spring_forward_without_double_starts() {
        let fall = attribution_snapshot("2026-11-01T04:30:00Z", "2026-11-01T08:30:00Z", 14_400, 0)
            .period_attribution("America/New_York")
            .unwrap();
        assert_eq!(&fall.work_by_hour[..4], &[1800, 7200, 3600, 1800]);
        assert_eq!(fall.days["2026-11-01"].credit.observed_work_seconds, 14_400);
        assert_eq!(fall.work_starts_by_hour.iter().sum::<u64>(), 1);

        let spring = attribution_snapshot("2026-03-08T06:30:00Z", "2026-03-08T07:30:00Z", 3600, 0)
            .period_attribution("America/New_York")
            .unwrap();
        assert_eq!(&spring.work_by_hour[1..4], &[1800, 0, 1800]);
        assert_eq!(spring.work_starts_by_hour.iter().sum::<u64>(), 1);
    }

    #[test]
    fn attribution_handles_half_hour_offset_and_break_without_work_hours() {
        let mut history =
            attribution_snapshot("2026-09-29T18:15:00Z", "2026-09-29T19:15:00Z", 3600, 0);
        let work = history.period_attribution("Asia/Kolkata").unwrap();
        assert_eq!(work.work_by_hour[23], 900);
        assert_eq!(work.work_by_hour[0], 2700);
        assert_eq!(work.days["2026-09-30"].credit.observed_work_seconds, 2700);
        history.time_basis.sessions[0].session.kind = SessionKind::Break;
        let rest = history.period_attribution("Asia/Kolkata").unwrap();
        assert_eq!(rest.totals.observed_break_seconds, 3600);
        assert_eq!(rest.work_by_hour.iter().sum::<u64>(), 0);
        assert_eq!(rest.work_starts_by_hour.iter().sum::<u64>(), 0);
    }

    #[test]
    fn attribution_does_not_fill_paused_gaps_or_allocate_adjustments_to_hours() {
        let mut history =
            attribution_snapshot("2026-09-29T09:00:00Z", "2026-09-29T12:00:00Z", 120, 0);
        let row = &mut history.time_basis.sessions[0];
        let first = &mut row.history.intervals[0];
        first.ended_at = Some("2026-09-29T09:01:00Z".into());
        first.credited_seconds = 60;
        row.history
            .intervals
            .push(crate::persistence::session_intervals::SessionInterval {
                id: 2,
                started_at: Some("2026-09-29T11:59:00Z".into()),
                ended_at: Some("2026-09-29T12:00:00Z".into()),
                elapsed_ms: None,
                credited_seconds: 60,
                observed: true,
            });
        history.time_basis.adjustments.push(ReportTimeAdjustment {
            id: 1,
            task_id: row.session.task_id.unwrap(),
            list_id: row.session.list_id.unwrap(),
            delta_seconds: "-150".into(),
            occurred_at: "2026-09-29T10:00:00Z".into(),
            provenance: "manual".into(),
        });
        let value = history.period_attribution("UTC").unwrap();
        assert_eq!(&value.work_by_hour[9..12], &[60, 0, 60]);
        assert_eq!(value.totals.corrected_work_seconds().unwrap(), -30);
        assert_eq!(value.days["2026-09-29"].credit, value.totals);
        assert_eq!(value.totals, history.period_credit().unwrap());
    }

    #[test]
    fn period_credit_keeps_negative_corrections_signed_and_breaks_separate() {
        let credit = ReportPeriodCredit {
            observed_work_seconds: 10,
            unallocated_work_seconds: 5,
            observed_break_seconds: 20,
            unallocated_break_seconds: 3,
            adjustment_seconds: -18,
        };
        assert_eq!(credit.corrected_work_seconds().unwrap(), -3);
    }

    #[test]
    fn completed_task_time_taken_uses_work_sessions_plus_manual_adjustment_and_excludes_breaks() {
        let mut conn = migrated();
        let list_id = create_test_list(&mut conn, "Metrics");
        let task_id = create_test_task(&mut conn, list_id, "Measured", Some(900));
        insert_session(&conn, Some(task_id), "work", T1, 300);
        insert_session(&conn, Some(task_id), "break", T2, 120);
        insert_session(&conn, Some(task_id), "work", T3, 420);
        conn.execute(
            "UPDATE tasks
             SET completed_at = ?1, manual_time_adjustment_seconds = -60
             WHERE id = ?2",
            params![T4, task_id.to_string()],
        )
        .expect("complete measured task");

        let report = report_history_snapshot(
            &conn,
            ReportRange {
                start_at: START.into(),
                end_at: END.into(),
                list_ids: Vec::new(),
            },
        )
        .expect("metrics report");
        assert_eq!(report.completed_tasks.len(), 1);
        let task = &report.completed_tasks[0];
        assert_eq!(task.est_seconds, Some(900));
        assert_eq!(task.original_est_seconds, Some(900));
        assert_eq!(task.original_est_state, "known");
        assert_eq!(task.time_taken_seconds, 660);
        assert_eq!(task.accuracy_actual_seconds, None); // undated correction
    }

    #[test]
    fn planning_accuracy_ignores_work_after_completion() {
        let mut conn = migrated();
        let list = create_test_list(&mut conn, "Cutoff");
        let task = create_test_task(&mut conn, list, "Original estimate", Some(100));
        insert_session(&conn, Some(task), "work", T1, 100);
        insert_session(&conn, Some(task), "work", T3, 300);
        conn.execute(
            "UPDATE tasks SET completed_at = ?1 WHERE id = ?2",
            params![T2, task.to_string()],
        )
        .unwrap();
        let report = report_history_snapshot(
            &conn,
            ReportRange {
                start_at: START.into(),
                end_at: END.into(),
                list_ids: vec![],
            },
        )
        .unwrap();
        assert_eq!(report.completed_tasks[0].time_taken_seconds, 400);
        assert_eq!(report.completed_tasks[0].accuracy_actual_seconds, Some(100));
        assert_eq!(
            planning_accuracy(&report.completed_tasks)
                .unwrap()
                .within_count,
            1
        );
    }

    #[test]
    fn invalid_or_reversed_ranges_fail_before_report_projection() {
        let conn = migrated();
        assert!(matches!(
            report_history_snapshot(
                &conn,
                ReportRange {
                    start_at: "not-a-date".into(),
                    end_at: END.into(),
                    list_ids: Vec::new(),
                },
            ),
            Err(ReportingError::InvalidRangeTimestamp("start_at"))
        ));
        assert!(matches!(
            report_history_snapshot(
                &conn,
                ReportRange {
                    start_at: END.into(),
                    end_at: START.into(),
                    list_ids: Vec::new(),
                },
            ),
            Err(ReportingError::EmptyOrReversedRange)
        ));
    }
}
