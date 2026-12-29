use super::*;
use crate::domain::{
    lists::NewListInput,
    tasks::{NewTaskInput, TaskRecord},
};
use crate::persistence::{
    lists::create_list,
    run_migrations,
    sessions::{get_open_session, open_focus_work_session},
    tasks::{create_task, get_task},
};

const CREATED: &str = "2026-12-29T08:00:00Z";
fn now() -> Timestamp {
    "2026-12-29T09:00:00Z".parse().unwrap()
}

fn fixture() -> (Connection, Vec<TaskRecord>) {
    let mut conn = Connection::open_in_memory().unwrap();
    run_migrations(&mut conn).unwrap();
    let list_id = create_list(
        &mut conn,
        NewListInput {
            title: "Work".into(),
            icon_asset: None,
            color: None,
        },
        CREATED,
    )
    .unwrap()
    .id;
    let tasks = (0..6)
        .map(|i| {
            create_task(
                &mut conn,
                NewTaskInput {
                    title: format!("Task {i}"),
                    list_id,
                    manual_lane: if i < 2 {
                        PlanningLane::Today
                    } else {
                        PlanningLane::Backlog
                    },
                    est_seconds: Some(600),
                },
                CREATED,
            )
            .unwrap()
        })
        .collect();
    (conn, tasks)
}

fn choose(task: &TaskRecord, priority: Priority) -> Choice {
    Choice {
        task_id: task.id,
        updated_at: task.updated_at.clone(),
        priority: Some(priority),
        manual_only: false,
    }
}
fn read(conn: &mut Connection) -> Snapshot {
    let tx = conn.transaction().unwrap();
    inventory(&tx, "UTC", now()).unwrap().snapshot
}

#[test]
fn full_buckets_preserve_hidden_order_and_focus_matches_board_after_batch_and_undo() {
    let (mut conn, tasks) = fixture();
    let before = read(&mut conn);
    let version = before.version;
    let applied = mutate(
        &mut conn,
        "UTC",
        &version,
        Operation::Apply(vec![
            choose(&tasks[2], Priority::Later),
            choose(&tasks[3], Priority::Asap),
            choose(&tasks[4], Priority::Week),
            choose(&tasks[5], Priority::Backlog),
        ]),
        now(),
    )
    .unwrap();
    let board = crate::list_board::load_at(&conn, None, now(), "UTC").unwrap();
    let today: Vec<_> = board.today.tasks.iter().map(|t| t.id).collect();
    assert_eq!(today, [tasks[3].id, tasks[2].id, tasks[0].id, tasks[1].id]);
    assert_eq!(board.this_week.tasks[0].id, tasks[4].id);
    assert_eq!(board.backlog.tasks[0].id, tasks[5].id);
    let plan = crate::focus_entry::select_start_plan_at(&conn, now(), "UTC")
        .unwrap()
        .unwrap();
    assert_eq!(plan.task_id, today[0]);
    let token = applied.undo.unwrap();
    let restored = mutate(
        &mut conn,
        "UTC",
        &applied.version,
        Operation::Undo(token.clone()),
        now(),
    )
    .unwrap();
    assert!(restored.undo.is_none());
    assert!(restored.rows.iter().all(|r| r.priority.is_none()));
    for task in tasks {
        let row = get_task(&conn, task.id).unwrap();
        assert_eq!(
            (row.manual_lane, row.sort_rank, row.est_seconds),
            (task.manual_lane, task.sort_rank, task.est_seconds)
        );
    }
    assert!(mutate(
        &mut conn,
        "UTC",
        &restored.version,
        Operation::Undo(token),
        now()
    )
    .is_err());
}

#[test]
fn invalid_final_id_and_late_storage_failure_both_roll_back_every_change() {
    let (mut conn, tasks) = fixture();
    let version = read(&mut conn).version;
    let first = || choose(&tasks[2], Priority::Asap);
    let mut invalid = choose(&tasks[3], Priority::Week);
    invalid.task_id = TaskId::generate();
    assert!(mutate(
        &mut conn,
        "UTC",
        &version,
        Operation::Apply(vec![first(), invalid]),
        now()
    )
    .is_err());
    assert!(mutate(
        &mut conn,
        "UTC",
        &version,
        Operation::Apply(vec![first(), first()]),
        now()
    )
    .is_err());
    conn.execute_batch("CREATE TRIGGER reject_second BEFORE INSERT ON matrix_priority
        WHEN EXISTS(SELECT 1 FROM matrix_priority) BEGIN SELECT RAISE(ABORT,'storage failure'); END;").unwrap();
    assert!(mutate(
        &mut conn,
        "UTC",
        &version,
        Operation::Apply(vec![first(), choose(&tasks[3], Priority::Week)]),
        now()
    )
    .is_err());
    assert_eq!(read(&mut conn).version, version);
    for task in tasks {
        assert_eq!(get_task(&conn, task.id).unwrap(), task);
    }
}

#[test]
fn protected_move_changes_only_manual_lane_and_active_session_survives() {
    let (mut conn, tasks) = fixture();
    let active = open_focus_work_session(&mut conn, tasks[1].id, CREATED).unwrap();
    conn.execute(
        "UPDATE tasks SET schedule_kind='date_only',scheduled_local_date='2026-12-29'
        WHERE id=?1",
        [tasks[0].id.to_string()],
    )
    .unwrap();
    let version = read(&mut conn).version;
    assert!(mutate(
        &mut conn,
        "UTC",
        &version,
        Operation::Apply(vec![choose(&tasks[1], Priority::Week)]),
        now()
    )
    .is_err());
    let conflict = || choose(&tasks[0], Priority::Backlog);
    assert!(mutate(
        &mut conn,
        "UTC",
        &version,
        Operation::Apply(vec![conflict()]),
        now()
    )
    .is_err());
    let mut accepted = conflict();
    accepted.manual_only = true;
    let applied = mutate(
        &mut conn,
        "UTC",
        &version,
        Operation::Apply(vec![accepted]),
        now(),
    )
    .unwrap();
    let row = applied
        .rows
        .iter()
        .find(|r| r.task_id == tasks[0].id)
        .unwrap();
    assert_eq!(
        (row.manual_lane, row.effective_lane),
        (PlanningLane::Backlog, PlanningLane::Today)
    );
    assert_eq!(get_open_session(&conn).unwrap(), Some(active.clone()));
    mutate(
        &mut conn,
        "UTC",
        &applied.version,
        Operation::Undo(applied.undo.unwrap()),
        now(),
    )
    .unwrap();
    assert_eq!(get_open_session(&conn).unwrap(), Some(active));
    assert_eq!(
        get_task(&conn, tasks[0].id)
            .unwrap()
            .scheduled_local_date
            .as_deref(),
        Some("2026-12-29")
    );
}

#[test]
fn block_change_or_day_rollover_invalidates_review_and_undo() {
    let (mut conn, tasks) = fixture();
    let version = read(&mut conn).version;
    let operation = || Operation::Apply(vec![choose(&tasks[3], Priority::Week)]);
    assert!(mutate(
        &mut conn,
        "UTC",
        &version,
        operation(),
        "2026-12-30T00:00:00Z".parse().unwrap()
    )
    .is_err());
    let applied = mutate(&mut conn, "UTC", &version, operation(), now()).unwrap();
    conn.execute(
        "INSERT INTO calendar_blocks VALUES('b',?1,60000,120000)",
        [tasks[3].id.to_string()],
    )
    .unwrap();
    assert!(mutate(
        &mut conn,
        "UTC",
        &applied.version,
        Operation::Undo(applied.undo.unwrap()),
        now()
    )
    .is_err());
    assert!(read(&mut conn).undo.is_none());
    assert_eq!(
        get_task(&conn, tasks[3].id).unwrap().manual_lane,
        PlanningLane::ThisWeek
    );
}
