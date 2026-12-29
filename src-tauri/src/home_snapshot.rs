use crate::domain::ids::{ListId, TaskId};
use crate::domain::model::PlanningLane;
use crate::persistence::lists::{active_lists, ListStoreError};
use crate::persistence::tasks::{active_tasks_in_bucket, TaskStoreError};
use rusqlite::Connection;
use serde::Serialize;
use std::fmt::{Display, Formatter};

const PREVIEW_TASK_LIMIT: usize = 4;
const HOME_LANE_ORDER: [PlanningLane; 3] = [
    PlanningLane::Today,
    PlanningLane::ThisWeek,
    PlanningLane::Backlog,
];

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HomeTaskPreview {
    pub id: TaskId,
    pub title: String,
    pub est_seconds: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HomeListCard {
    pub id: ListId,
    pub title: String,
    pub color: Option<String>,
    pub icon_asset: Option<String>,
    pub icon_id: Option<String>,
    pub preview_tasks: Vec<HomeTaskPreview>,
    pub pending_count: u64,
    pub aggregate_est_seconds: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HomeSnapshot {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub startup_list_id: Option<ListId>,
    pub lists: Vec<HomeListCard>,
    pub folders: Vec<crate::folders::HomeFolder>,
    pub pending_count: u64,
    pub aggregate_est_seconds: u64,
}

#[derive(Debug)]
pub enum HomeSnapshotError {
    Lists(ListStoreError),
    Tasks(TaskStoreError),
    PendingCountOverflow,
    EstimateOverflow,
}

impl Display for HomeSnapshotError {
    fn fmt(&self, formatter: &mut Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Lists(error) => Display::fmt(error, formatter),
            Self::Tasks(error) => Display::fmt(error, formatter),
            Self::PendingCountOverflow => {
                formatter.write_str("Home pending-task count exceeded the supported range")
            }
            Self::EstimateOverflow => {
                formatter.write_str("Home aggregate estimate exceeded the supported range")
            }
        }
    }
}

impl std::error::Error for HomeSnapshotError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Lists(error) => Some(error),
            Self::Tasks(error) => Some(error),
            Self::PendingCountOverflow | Self::EstimateOverflow => None,
        }
    }
}

impl From<ListStoreError> for HomeSnapshotError {
    fn from(value: ListStoreError) -> Self {
        Self::Lists(value)
    }
}

impl From<TaskStoreError> for HomeSnapshotError {
    fn from(value: TaskStoreError) -> Self {
        Self::Tasks(value)
    }
}

fn checked_task_count(count: usize) -> Result<u64, HomeSnapshotError> {
    u64::try_from(count).map_err(|_| HomeSnapshotError::PendingCountOverflow)
}

fn add_estimate(total: &mut u64, seconds: Option<u32>) -> Result<(), HomeSnapshotError> {
    if let Some(seconds) = seconds {
        *total = total
            .checked_add(u64::from(seconds))
            .ok_or(HomeSnapshotError::EstimateOverflow)?;
    }
    Ok(())
}

pub fn load(conn: &Connection) -> Result<HomeSnapshot, HomeSnapshotError> {
    // A concurrent membership edit or archive must not split one Home projection.
    if !conn.is_autocommit() {
        return load_consistent(conn);
    }
    let transaction = conn
        .unchecked_transaction()
        .map_err(ListStoreError::Sqlite)?;
    let snapshot = load_consistent(&transaction)?;
    transaction.commit().map_err(ListStoreError::Sqlite)?;
    Ok(snapshot)
}

fn load_consistent(conn: &Connection) -> Result<HomeSnapshot, HomeSnapshotError> {
    let mut cards = Vec::new();
    let mut home_pending_count = 0_u64;
    let mut home_estimate = 0_u64;

    for list in active_lists(conn)? {
        let mut preview_tasks = Vec::with_capacity(PREVIEW_TASK_LIMIT);
        let mut pending_count = 0_u64;
        let mut aggregate_est_seconds = 0_u64;

        for lane in HOME_LANE_ORDER {
            // Rule templates are displayed on Board but are not actionable Home
            // pending tasks or EST; their materialized children are counted normally.
            let tasks = active_tasks_in_bucket(conn, list.id, lane)?;
            let actionable = tasks
                .into_iter()
                .filter(|task| task.recurrence_rule_id.is_none())
                .collect::<Vec<_>>();
            pending_count = pending_count
                .checked_add(checked_task_count(actionable.len())?)
                .ok_or(HomeSnapshotError::PendingCountOverflow)?;

            for task in actionable {
                add_estimate(&mut aggregate_est_seconds, task.est_seconds)?;
                if preview_tasks.len() < PREVIEW_TASK_LIMIT {
                    preview_tasks.push(HomeTaskPreview {
                        id: task.id,
                        title: task.title,
                        est_seconds: task.est_seconds,
                    });
                }
            }
        }

        home_pending_count = home_pending_count
            .checked_add(pending_count)
            .ok_or(HomeSnapshotError::PendingCountOverflow)?;
        home_estimate = home_estimate
            .checked_add(aggregate_est_seconds)
            .ok_or(HomeSnapshotError::EstimateOverflow)?;

        cards.push(HomeListCard {
            id: list.id,
            title: list.title,
            color: list.color,
            icon_asset: list.icon_asset,
            icon_id: list.icon_id,
            preview_tasks,
            pending_count,
            aggregate_est_seconds,
        });
    }

    // A missing or unreadable optional preference must never block Home.
    let startup_list_id = crate::persistence::preferences::get_preferences(conn)
        .ok()
        .flatten()
        .map(|record| record.payload.general)
        .filter(|general| general.reopen_last_list)
        .and_then(|general| general.last_list_id)
        .filter(|id| cards.iter().any(|card| card.id == *id));
    Ok(HomeSnapshot {
        startup_list_id,
        folders: crate::folders::project(conn, &cards).map_err(ListStoreError::Sqlite)?,
        lists: cards,
        pending_count: home_pending_count,
        aggregate_est_seconds: home_estimate,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::lists::NewListInput;
    use crate::domain::tasks::NewTaskInput;
    use crate::persistence::lists::{archive_list, create_list};
    use crate::persistence::run_migrations;
    use crate::persistence::tasks::{complete_task, create_task};

    const T0: &str = "2026-09-07T10:00:00Z";
    const T1: &str = "2026-09-07T10:01:00Z";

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

    #[test]
    fn empty_database_returns_empty_home_snapshot() {
        let conn = setup();
        let snapshot = load(&conn).expect("load empty Home snapshot");
        assert!(snapshot.lists.is_empty());
        assert_eq!(snapshot.pending_count, 0);
        assert_eq!(snapshot.aggregate_est_seconds, 0);
    }

    fn change(conn: &mut Connection, value: serde_json::Value) -> crate::error::CommandResult<()> {
        let edit = serde_json::from_value(value).expect("renderer folder contract");
        crate::folders::apply(conn, &std::env::temp_dir(), edit)
    }

    #[test]
    fn folders_are_optional_atomic_and_preserve_rank_counts_and_task_identity() {
        use crate::persistence::lists::restore_list;
        use serde_json::json;
        let mut conn = setup();
        let a = create_named_list(&mut conn, "A", None);
        let b = create_named_list(&mut conn, "B", None);
        let first = add_task(&mut conn, a, "Open", PlanningLane::Today, Some(360));
        let done = add_task(&mut conn, a, "Done", PlanningLane::Today, Some(400));
        complete_task(&mut conn, done, T1).unwrap();
        add_task(&mut conn, b, "Pending", PlanningLane::Backlog, Some(600));
        let plain = load(&conn).unwrap();
        assert!(plain.folders.is_empty());
        for title in ["Work", "Home"] {
            change(&mut conn, json!({"kind":"create", "request":{
                "title":title,"color":"#12ab34","iconSelection":{"kind":"builtin","id":"fa-folder"}
            }})).unwrap();
        }
        let folders = load(&conn).unwrap().folders;
        assert_eq!(folders[0].icon_id.as_deref(), Some("fa-folder"));
        let target =
            |folder: &crate::folders::HomeFolder| json!({"kind":"folder", "folder":folder});
        let root = json!({"kind":"root"});
        let into = json!({"kind":"move","list":b,"from":root,"to":target(&folders[0])});
        change(&mut conn, into.clone()).unwrap();
        assert!(change(&mut conn, into).is_err());
        assert!(change(&mut conn, json!({"kind":"delete","folder":folders[0]})).is_err());
        let current = load(&conn).unwrap().folders;
        change(
            &mut conn,
            json!({"kind":"move","list":a,"from":root,"to":target(&current[0])}),
        )
        .unwrap();
        let grouped = load(&conn).unwrap();
        assert_eq!(grouped.folders[0].list_ids, vec![a, b]);
        assert_eq!(grouped.folders[0].pending_count, 2);
        assert_eq!(grouped.pending_count, plain.pending_count);
        assert_eq!(grouped.lists, plain.lists);
        change(
            &mut conn,
            json!({"kind":"collapse","folder":grouped.folders[0],"collapsed":true}),
        )
        .unwrap();
        let collapsed = load(&conn).unwrap();
        assert!(collapsed.folders[0].collapsed);
        assert_eq!(collapsed.folders[0].pending_count, 2);
        change(
            &mut conn,
            json!({"kind":"move","list":a,"from":target(&collapsed.folders[0]),
            "to":target(&collapsed.folders[1])}),
        )
        .unwrap();
        let moved = load(&conn).unwrap();
        assert_eq!(moved.folders[0].list_ids, vec![b]);
        assert_eq!(moved.folders[1].list_ids, vec![a]);
        change(
            &mut conn,
            json!({"kind":"move","list":b,"from":target(&moved.folders[0]),"to":root}),
        )
        .unwrap();
        change(
            &mut conn,
            json!({"kind":"delete","folder":moved.folders[1]}),
        )
        .unwrap();
        let detached = load(&conn).unwrap();
        assert_eq!(detached.lists, plain.lists);
        assert_eq!(detached.lists[0].preview_tasks[0].id, first);
        assert!(detached.folders[0].list_ids.is_empty());
        assert_eq!(detached.aggregate_est_seconds, 960);
        change(
            &mut conn,
            json!({"kind":"move","list":a,"from":root,
            "to":target(&detached.folders[0])}),
        )
        .unwrap();
        archive_list(&mut conn, a, T1).unwrap();
        let hidden = load(&conn).unwrap();
        assert_eq!(hidden.folders[0].pending_count, 0);
        assert!(change(
            &mut conn,
            json!({"kind":"move","list":a,
            "from":target(&hidden.folders[0]),"to":root})
        )
        .is_err());
        change(
            &mut conn,
            json!({"kind":"delete","folder":hidden.folders[0]}),
        )
        .unwrap();
        restore_list(&mut conn, a, T1).unwrap();
        let restored = load(&conn).unwrap();
        assert!(restored.folders.is_empty());
        assert_eq!(restored.pending_count, 2);
    }

    #[test]
    fn invalid_or_stale_folder_edits_and_late_database_failure_leave_home_unchanged() {
        use serde_json::json;
        let mut conn = setup();
        let list = create_named_list(&mut conn, "List", None);
        assert!(change(&mut conn, json!({"kind":"create","request":{"title":" "}})).is_err());
        change(
            &mut conn,
            json!({"kind":"create","request":{"title":"Original"}}),
        )
        .unwrap();
        let first = load(&conn).unwrap().folders.remove(0);
        let edit =
            json!({"kind":"edit","folder":first,"request":{"title":"Changed","color":"#012345"}});
        change(&mut conn, edit.clone()).unwrap();
        assert!(change(&mut conn, edit).is_err());
        let before = load(&conn).unwrap();
        assert_eq!(before.folders[0].title, "Changed");
        assert!(change(
            &mut conn,
            json!({"kind":"edit","folder":before.folders[0],
            "request":{"title":"Bad","iconSelection":{"kind":"builtin","id":"../unsafe"}}})
        )
        .is_err());
        conn.execute_batch(
            "CREATE TRIGGER reject_revision BEFORE UPDATE ON home_folders
            BEGIN SELECT RAISE(ABORT,'rollback membership'); END;",
        )
        .unwrap();
        assert!(change(
            &mut conn,
            json!({"kind":"move","list":list,"from":{"kind":"root"},
            "to":{"kind":"folder","folder":before.folders[0]}})
        )
        .is_err());
        assert_eq!(load(&conn).unwrap(), before);
    }

    #[test]
    fn startup_is_opt_in_and_only_reopens_the_latest_active_list() {
        use crate::persistence::preferences::{get_preferences, mutate_preferences};
        use crate::preference_settings::remember_list;
        let mut conn = setup();
        let first = create_named_list(&mut conn, "First", None);
        let last = create_named_list(&mut conn, "Last", None);
        remember_list(&mut conn, first).unwrap();
        assert_eq!(load(&conn).unwrap().startup_list_id, None);
        mutate_preferences(&mut conn, T0, |p| {
            assert_eq!(p.general.last_list_id, None);
            p.general.reopen_last_list = true;
            p.general.last_list_id = Some(ListId::generate());
        })
        .unwrap();
        assert_eq!(load(&conn).unwrap().startup_list_id, None);
        remember_list(&mut conn, first).unwrap();
        remember_list(&mut conn, last).unwrap();
        assert_eq!(load(&conn).unwrap().startup_list_id, Some(last));
        archive_list(&mut conn, last, T1).unwrap();
        assert_eq!(load(&conn).unwrap().startup_list_id, None);
        remember_list(&mut conn, first).unwrap();
        remember_list(&mut conn, last).unwrap();
        assert_eq!(
            get_preferences(&conn)
                .unwrap()
                .unwrap()
                .payload
                .general
                .last_list_id,
            Some(first)
        );
    }

    #[test]
    fn snapshot_uses_active_lists_and_caps_preview_without_losing_totals() {
        let mut conn = setup();
        let work = create_named_list(&mut conn, "Work", Some("#39d6c7"));
        let personal = create_named_list(&mut conn, "Personal", None);
        let archived = create_named_list(&mut conn, "Archived", None);
        archive_list(&mut conn, archived, T1).expect("archive list");

        add_task(&mut conn, work, "Today one", PlanningLane::Today, Some(600));
        add_task(
            &mut conn,
            work,
            "Today two",
            PlanningLane::Today,
            Some(1200),
        );
        add_task(
            &mut conn,
            work,
            "This week one",
            PlanningLane::ThisWeek,
            Some(1800),
        );
        add_task(
            &mut conn,
            work,
            "This week two",
            PlanningLane::ThisWeek,
            Some(2400),
        );
        add_task(
            &mut conn,
            work,
            "Backlog one",
            PlanningLane::Backlog,
            Some(3000),
        );
        let completed = add_task(
            &mut conn,
            work,
            "Completed",
            PlanningLane::Today,
            Some(9999),
        );
        complete_task(&mut conn, completed, T1).expect("complete task");

        add_task(
            &mut conn,
            personal,
            "Personal backlog",
            PlanningLane::Backlog,
            None,
        );
        create_task(
            &mut conn,
            NewTaskInput {
                list_id: archived,
                title: "Archived task".to_owned(),
                manual_lane: PlanningLane::Today,
                est_seconds: Some(1234),
            },
            T0,
        )
        .expect_err("tasks cannot be created in archived lists");

        let snapshot = load(&conn).expect("load Home snapshot");
        assert_eq!(snapshot.lists.len(), 2);
        assert_eq!(snapshot.pending_count, 6);
        assert_eq!(snapshot.aggregate_est_seconds, 9000);

        let work_card = &snapshot.lists[0];
        assert_eq!(work_card.id, work);
        assert_eq!(work_card.title, "Work");
        assert_eq!(work_card.color.as_deref(), Some("#39d6c7"));
        assert_eq!(work_card.pending_count, 5);
        assert_eq!(work_card.aggregate_est_seconds, 9000);
        assert_eq!(work_card.preview_tasks.len(), 4);
        assert_eq!(
            work_card
                .preview_tasks
                .iter()
                .map(|task| task.title.as_str())
                .collect::<Vec<_>>(),
            vec!["Today one", "Today two", "This week one", "This week two"]
        );

        let personal_card = &snapshot.lists[1];
        assert_eq!(personal_card.id, personal);
        assert_eq!(personal_card.pending_count, 1);
        assert_eq!(personal_card.aggregate_est_seconds, 0);
        assert_eq!(personal_card.preview_tasks[0].title, "Personal backlog");
    }
}
