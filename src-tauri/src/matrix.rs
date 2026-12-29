//! Matrix commits operate on complete manual buckets. Filters select IDs,
//! never ranks. The transaction owns both revalidation and the Undo receipt.
use crate::domain::{
    ids::{ListId, TaskId},
    model::PlanningLane,
};
use crate::error::{CommandError, CommandResult};
use crate::persistence::{
    lists::active_lists, preferences::get_preferences, tasks::active_tasks_in_bucket,
};
use crate::scheduling::{local_date_at, task_planning_in_week, validate_timezone_identifier};
use jiff::Timestamp;
use rusqlite::{params, Connection, OptionalExtension, Transaction, TransactionBehavior};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fmt::Display;

fn failure(source: impl Display) -> CommandError {
    CommandError::new("MATRIX_FAILED", source.to_string())
}
fn stale() -> CommandError {
    CommandError::new(
        "MATRIX_STALE",
        "The Board, calendar or active task changed. Review the current tasks before applying.",
    )
}

// Mixing automatic Do Dates from different manual lanes creates equal ranks.
// Keep the prioritized prefix in front of those ties. Respect explicit Board
// reorders and top insertion by keeping the prefix in its stored rank order.
pub(crate) fn today_prefix(conn: &Connection) -> rusqlite::Result<HashSet<TaskId>> {
    let mut query = conn.prepare(
        "WITH boundary AS (
             SELECT t.list_id, MAX(t.sort_rank) AS last_rank
             FROM matrix_priority p JOIN tasks t ON t.id=p.task_id
             WHERE p.priority IN ('asap','later') AND t.manual_lane='today'
               AND t.completed_at IS NULL AND t.archived_at IS NULL GROUP BY t.list_id
         )
         SELECT t.id FROM tasks t JOIN boundary b ON b.list_id=t.list_id
         WHERE t.manual_lane='today' AND t.sort_rank<=b.last_rank
           AND t.completed_at IS NULL AND t.archived_at IS NULL",
    )?;
    let rows = query.query_map([], |r| {
        TaskId::parse_str(&r.get::<_, String>(0)?).map_err(|e| {
            rusqlite::Error::FromSqlConversionFailure(0, rusqlite::types::Type::Text, Box::new(e))
        })
    })?;
    rows.collect()
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
enum Priority {
    Asap,
    Later,
    Week,
    Backlog,
}
impl Priority {
    fn lane(self) -> PlanningLane {
        match self {
            Self::Asap | Self::Later => PlanningLane::Today,
            Self::Week => PlanningLane::ThisWeek,
            Self::Backlog => PlanningLane::Backlog,
        }
    }
    fn name(self) -> &'static str {
        match self {
            Self::Asap => "asap",
            Self::Later => "later",
            Self::Week => "week",
            Self::Backlog => "backlog",
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct Row {
    task_id: TaskId,
    list_id: ListId,
    updated_at: String,
    priority: Option<Priority>,
    manual_lane: PlanningLane,
    effective_lane: PlanningLane,
    protected_lane: bool,
    active: bool,
}

#[derive(Debug, Serialize)]
pub(crate) struct Snapshot {
    rows: Vec<Row>,
    version: String,
    undo: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Choice {
    task_id: TaskId,
    updated_at: String,
    priority: Option<Priority>,
    manual_only: bool,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
struct Position {
    id: TaskId,
    lane: PlanningLane,
    rank: u32,
    priority: Option<Priority>,
}

type Bucket = (ListId, PlanningLane);
struct Inventory {
    snapshot: Snapshot,
    positions: HashMap<TaskId, Position>,
    buckets: HashMap<Bucket, Vec<TaskId>>,
}

fn priority_map(conn: &Connection) -> CommandResult<HashMap<TaskId, Priority>> {
    let mut query = conn
        .prepare("SELECT task_id,priority FROM matrix_priority")
        .map_err(failure)?;
    let mut rows = query.query([]).map_err(failure)?;
    let mut map = HashMap::new();
    while let Some(row) = rows.next().map_err(failure)? {
        let id = TaskId::parse_str(&row.get::<_, String>(0).map_err(failure)?).map_err(failure)?;
        let value: String = row.get(1).map_err(failure)?;
        let priority = match value.as_str() {
            "asap" => Priority::Asap,
            "later" => Priority::Later,
            "week" => Priority::Week,
            "backlog" => Priority::Backlog,
            _ => return Err(failure("Unknown priority.")),
        };
        map.insert(id, priority);
    }
    Ok(map)
}

fn active_task(conn: &Connection) -> CommandResult<Option<String>> {
    conn.query_row(
        "SELECT (SELECT task_id FROM sessions WHERE ended_at IS NULL LIMIT 1)",
        [],
        |r| r.get(0),
    )
    .map_err(failure)
}

fn inventory(tx: &Transaction<'_>, zone: &str, now: Timestamp) -> CommandResult<Inventory> {
    let saved = get_preferences(tx)
        .map_err(failure)?
        .and_then(|r| r.payload.general.timezone)
        .filter(|s| !s.trim().is_empty());
    let zone = validate_timezone_identifier(saved.as_deref().unwrap_or(zone)).map_err(failure)?;
    let day = local_date_at(now, &zone).map_err(failure)?;
    let (version,calendar,week):(i64,i64,u8) = tx.query_row(
        "SELECT m.version,c.version,w.starts_on FROM matrix_revision m,calendar_revision c,calendar_week w",
        [],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))
    ).map_err(failure)?;
    let active = active_task(tx)?;
    let version = format!(
        "{version}:{calendar}:{week}:{zone}:{day}:{}",
        active.as_deref().unwrap_or_default()
    );
    let undo = tx
        .query_row(
            "SELECT token FROM matrix_undo WHERE version=?1",
            [&version],
            |r| r.get(0),
        )
        .optional()
        .map_err(failure)?;
    let priorities = priority_map(tx)?;
    let mut rows = Vec::new();
    let mut positions = HashMap::new();
    let mut buckets = HashMap::new();
    for list in active_lists(tx).map_err(failure)? {
        for lane in [
            PlanningLane::Today,
            PlanningLane::ThisWeek,
            PlanningLane::Backlog,
        ] {
            let tasks = active_tasks_in_bucket(tx, list.id, lane).map_err(failure)?;
            let mut ids = Vec::with_capacity(tasks.len());
            for task in tasks {
                let priority = priorities.get(&task.id).copied();
                positions.insert(
                    task.id,
                    Position {
                        id: task.id,
                        lane,
                        rank: task.sort_rank,
                        priority,
                    },
                );
                ids.push(task.id);
                if task.recurrence_rule_id.is_some() {
                    continue;
                }
                let effective_lane = task_planning_in_week(&task, now, &zone, week)
                    .map_err(failure)?
                    .lane;
                rows.push(Row {
                    task_id: task.id,
                    list_id: list.id,
                    manual_lane: lane,
                    effective_lane,
                    protected_lane: task.schedule_controls_lane(),
                    active: active.as_ref().is_some_and(|id| *id == task.id.to_string()),
                    priority,
                    updated_at: task.updated_at,
                });
            }
            buckets.insert((list.id, lane), ids);
        }
    }
    Ok(Inventory {
        snapshot: Snapshot {
            rows,
            version,
            undo,
        },
        positions,
        buckets,
    })
}

impl Inventory {
    fn plan(&self, choices: &[Choice]) -> CommandResult<Vec<Position>> {
        if choices.is_empty() {
            return Err(failure("Choose at least one task."));
        }
        let rows: HashMap<_, _> = self.snapshot.rows.iter().map(|r| (r.task_id, r)).collect();
        let mut selected = HashSet::new();
        let mut moving = HashSet::new();
        let mut affected = HashSet::new();
        let mut incoming = HashMap::<Bucket, Vec<TaskId>>::new();
        let mut next = self.positions.clone();
        for choice in choices {
            let id = choice.task_id;
            let row = rows.get(&id).ok_or_else(stale)?;
            if !selected.insert(id) || choice.updated_at != row.updated_at || row.active {
                return Err(stale());
            }
            let target = next.get_mut(&id).ok_or_else(stale)?;
            target.priority = choice.priority;
            if let Some(priority) = choice.priority {
                let lane = priority.lane();
                if row.protected_lane && row.effective_lane != lane && !choice.manual_only {
                    return Err(failure("Review the Do Date conflict or skip the task."));
                }
                target.lane = lane;
                moving.insert(id);
                affected.insert((row.list_id, row.manual_lane));
                affected.insert((row.list_id, lane));
                incoming.entry((row.list_id, lane)).or_default().push(id);
            }
        }
        // Never reorder the untouched subsequence. New ASAP choices lead,
        // Later choices follow the last urgent task. Other lanes append.
        for bucket in affected {
            let mut order: Vec<_> = self.buckets[&bucket]
                .iter()
                .copied()
                .filter(|id| !moving.contains(id))
                .collect();
            let arrivals = incoming.remove(&bucket).unwrap_or_default();
            if bucket.1 == PlanningLane::Today {
                let (urgent, later): (Vec<_>, Vec<_>) = arrivals
                    .into_iter()
                    .partition(|id| next[id].priority == Some(Priority::Asap));
                let at = order
                    .iter()
                    .rposition(|id| next[id].priority == Some(Priority::Asap))
                    .map_or(0, |i| i + 1);
                order.splice(at..at, later);
                order.splice(0..0, urgent);
            } else {
                order.extend(arrivals);
            }
            for (index, id) in order.into_iter().enumerate() {
                next.get_mut(&id).ok_or_else(stale)?.rank =
                    u32::try_from(index).map_err(failure)?;
            }
        }
        let mut changes: Vec<_> = next
            .into_values()
            .filter(|position| self.positions[&position.id] != *position)
            .collect();
        changes.sort_by_key(|position| position.id.to_string());
        Ok(changes)
    }

    fn write(
        &self,
        tx: &Transaction<'_>,
        positions: &[Position],
        now: Timestamp,
    ) -> CommandResult<()> {
        let timestamp = now.to_string();
        for position in positions {
            let old = self.positions.get(&position.id).ok_or_else(stale)?;
            let id = position.id.to_string();
            let changed = if old.lane != position.lane {
                tx.execute(
                    "UPDATE tasks SET manual_lane=?2,sort_rank=?3,updated_at=?4 WHERE id=?1
                    AND NOT EXISTS (SELECT 1 FROM sessions WHERE task_id=?1 AND ended_at IS NULL)",
                    params![id, position.lane.as_str(), position.rank, timestamp],
                )
            } else {
                // A bystander rank change is not an edit to its recurrence,
                // schedule or work session. Preserve the active task's CAS.
                tx.execute(
                    "UPDATE tasks SET sort_rank=?2,updated_at=CASE WHEN EXISTS
                    (SELECT 1 FROM sessions WHERE task_id=?1 AND ended_at IS NULL)
                    THEN updated_at ELSE ?3 END WHERE id=?1",
                    params![id, position.rank, timestamp],
                )
            }
            .map_err(failure)?;
            if changed != 1 {
                return Err(stale());
            }
            if old.priority != position.priority || old.lane != position.lane {
                if let Some(priority) = position.priority {
                    tx.execute(
                        "INSERT INTO matrix_priority(task_id,priority) VALUES(?1,?2)
                        ON CONFLICT(task_id) DO UPDATE SET priority=excluded.priority",
                        params![id, priority.name()],
                    )
                    .map_err(failure)?;
                } else {
                    tx.execute("DELETE FROM matrix_priority WHERE task_id=?1", [id])
                        .map_err(failure)?;
                }
            }
        }
        Ok(())
    }
}

enum Operation {
    Apply(Vec<Choice>),
    Undo(String),
}

fn mutate(
    conn: &mut Connection,
    zone: &str,
    version: &str,
    operation: Operation,
    now: Timestamp,
) -> CommandResult<Snapshot> {
    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(failure)?;
    let current = inventory(&tx, zone, now)?;
    if current.snapshot.version != version {
        return Err(stale());
    }
    let inverse = match operation {
        Operation::Apply(choices) => {
            let positions = current.plan(&choices)?;
            if positions.is_empty() {
                return Ok(current.snapshot);
            }
            let old: Vec<_> = positions.iter().map(|p| current.positions[&p.id]).collect();
            current.write(&tx, &positions, now)?;
            Some(old)
        }
        Operation::Undo(token) => {
            let data: String = tx
                .query_row(
                    "SELECT positions FROM matrix_undo WHERE token=?1 AND version=?2",
                    params![token, version],
                    |r| r.get(0),
                )
                .optional()
                .map_err(failure)?
                .ok_or_else(stale)?;
            let positions: Vec<Position> = serde_json::from_str(&data).map_err(failure)?;
            current.write(&tx, &positions, now)?;
            None
        }
    };
    tx.execute("DELETE FROM matrix_undo", []).map_err(failure)?;
    let mut snapshot = inventory(&tx, zone, now)?.snapshot;
    if let Some(old) = inverse {
        let token = uuid::Uuid::new_v4().to_string();
        tx.execute(
            "INSERT INTO matrix_undo(id,token,version,positions) VALUES(1,?1,?2,?3)",
            params![
                token,
                snapshot.version,
                serde_json::to_string(&old).map_err(failure)?
            ],
        )
        .map_err(failure)?;
        snapshot.undo = Some(token);
    }
    tx.commit().map_err(failure)?;
    Ok(snapshot)
}

#[tauri::command]
pub(crate) fn get_matrix(
    app_handle: tauri::AppHandle,
    display_timezone: String,
) -> CommandResult<Snapshot> {
    let mut conn = crate::board_task_editor::app_database(&app_handle)?;
    let tx = conn.transaction().map_err(failure)?;
    let snapshot = inventory(&tx, &display_timezone, Timestamp::now())?.snapshot;
    tx.commit().map_err(failure)?;
    Ok(snapshot)
}

#[tauri::command]
pub(crate) fn apply_matrix(
    app_handle: tauri::AppHandle,
    display_timezone: String,
    version: String,
    choices: Vec<Choice>,
) -> CommandResult<Snapshot> {
    mutate(
        &mut crate::board_task_editor::app_database(&app_handle)?,
        &display_timezone,
        &version,
        Operation::Apply(choices),
        Timestamp::now(),
    )
}

#[tauri::command]
pub(crate) fn undo_matrix(
    app_handle: tauri::AppHandle,
    display_timezone: String,
    version: String,
    token: String,
) -> CommandResult<Snapshot> {
    mutate(
        &mut crate::board_task_editor::app_database(&app_handle)?,
        &display_timezone,
        &version,
        Operation::Undo(token),
        Timestamp::now(),
    )
}

#[cfg(test)]
#[path = "matrix_tests.rs"]
mod tests;
