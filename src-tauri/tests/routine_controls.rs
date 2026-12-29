use narro_lib::domain::lists::NewListInput;
use narro_lib::domain::model::{PlanningLane, RecurrenceUnit};
use narro_lib::domain::recurrence::{
    NewRecurrenceRuleInput, RecurrenceLimits, RecurrenceRuleRecord,
};
use narro_lib::domain::tasks::NewTaskInput;
use narro_lib::persistence::lists::create_list;
use narro_lib::persistence::recurrence::{create_recurrence_rule, get_recurrence_rule};
use narro_lib::persistence::tasks::{complete_task, create_task, get_task};
use narro_lib::persistence::{configure_connection, run_migrations};
use narro_lib::recurrence::{
    control_routine, materialize_recurrence_week, next_local_date, RecurrenceError, RoutineAction,
};
use rusqlite::Connection;

const MON: &str = "2026-09-07";
const T0: &str = "2026-09-07T06:00:00Z";
const T1: &str = "2026-09-07T06:01:00Z";
const T2: &str = "2026-09-07T06:02:00Z";
const T3: &str = "2026-09-09T06:00:00Z";

fn fixture(conn: &mut Connection, limits: RecurrenceLimits) -> RecurrenceRuleRecord {
    run_migrations(conn).unwrap();
    let list = create_list(
        conn,
        NewListInput {
            title: "Work".into(),
            color: None,
            icon_asset: None,
        },
        T0,
    )
    .unwrap();
    let task = create_task(
        conn,
        NewTaskInput {
            list_id: list.id,
            title: "Plan".into(),
            manual_lane: PlanningLane::Backlog,
            est_seconds: None,
        },
        T0,
    )
    .unwrap();
    create_recurrence_rule(
        conn,
        NewRecurrenceRuleInput {
            parent_task_id: task.id,
            interval_count: 1,
            unit: RecurrenceUnit::Day,
            weekday_mask: 0,
            month_day: None,
            month_weekday_ordinal: None,
            starts_local_date: MON.into(),
            local_time: Some("12:30".into()),
            timezone: Some("Europe/Athens".into()),
            limits,
            replace_existing: false,
        },
        T0,
    )
    .unwrap()
}

#[test]
fn skip_keeps_the_nominal_slot_across_two_connections_and_relaunch() {
    let path = std::env::temp_dir().join(format!("narro-routine-{}.db", uuid::Uuid::new_v4()));
    let mut conn = Connection::open(&path).unwrap();
    let rule = fixture(
        &mut conn,
        RecurrenceLimits {
            max_occurrences: Some(3),
            ..Default::default()
        },
    );
    let mut other = Connection::open(&path).unwrap();
    configure_connection(&other).unwrap();
    assert_eq!(
        next_local_date(&other, &rule, MON).unwrap().as_deref(),
        Some(MON)
    );
    assert_eq!(
        other
            .query_row("SELECT count(*) FROM recurrence_occurrences", [], |row| row
                .get::<_, i64>(0))
            .unwrap(),
        0
    );
    let first = materialize_recurrence_week(&mut conn, rule.id, MON, T1).unwrap();
    assert_eq!(first.created_child_ids.len(), 3);
    let current = get_recurrence_rule(&other, rule.id).unwrap();
    control_routine(
        &mut other,
        rule.id,
        &current.updated_at,
        RoutineAction::Skip,
        Some(MON),
        MON,
        T2,
    )
    .unwrap();
    assert!(matches!(
        control_routine(
            &mut conn,
            rule.id,
            &current.updated_at,
            RoutineAction::Skip,
            Some(MON),
            MON,
            T3
        ),
        Err(RecurrenceError::StaleRoutine)
    ));
    drop(conn);
    drop(other);
    let mut reopened = Connection::open(&path).unwrap();
    run_migrations(&mut reopened).unwrap();
    let scan = materialize_recurrence_week(&mut reopened, rule.id, MON, T3).unwrap();
    assert_eq!(scan.existing_child_ids.len(), 2);
    assert!(scan.created_child_ids.is_empty());
    assert!(
        materialize_recurrence_week(&mut reopened, rule.id, "2026-09-14", T3)
            .unwrap()
            .created_child_ids
            .is_empty()
    );
    drop(reopened);
    std::fs::remove_file(path).unwrap();
}

#[test]
fn paused_days_create_no_debt_and_user_edits_are_protected() {
    let mut conn = Connection::open_in_memory().unwrap();
    let rule = fixture(
        &mut conn,
        RecurrenceLimits {
            end_local_date: Some("2026-09-10".into()),
            ..Default::default()
        },
    );
    let first = materialize_recurrence_week(&mut conn, rule.id, MON, T1).unwrap();
    assert_eq!(first.created_child_ids.len(), 4);
    let edited_id = first.created_child_ids[1];
    conn.execute(
        "UPDATE tasks SET title='Edited' WHERE id=?1",
        [edited_id.to_string()],
    )
    .unwrap();
    let rule = get_recurrence_rule(&conn, rule.id).unwrap();
    assert!(matches!(
        control_routine(
            &mut conn,
            rule.id,
            &rule.updated_at,
            RoutineAction::Skip,
            Some("2026-09-08"),
            "2026-09-08",
            T2
        ),
        Err(RecurrenceError::ProtectedOccurrence)
    ));
    let paused = control_routine(
        &mut conn,
        rule.id,
        &rule.updated_at,
        RoutineAction::Pause,
        None,
        MON,
        T2,
    )
    .unwrap();
    assert_eq!(get_task(&conn, edited_id).unwrap().title, "Edited");
    assert!(get_task(&conn, first.created_child_ids[0]).is_ok());
    assert!(get_task(&conn, first.created_child_ids[2]).is_err());
    assert!(next_local_date(&conn, &paused, MON).unwrap().is_none());
    control_routine(
        &mut conn,
        rule.id,
        &paused.updated_at,
        RoutineAction::Resume,
        None,
        "2026-09-10",
        "2026-09-10T10:00:00Z",
    )
    .unwrap();
    let resumed =
        materialize_recurrence_week(&mut conn, rule.id, "2026-09-10", "2026-09-10T10:01:00Z")
            .unwrap();
    assert_eq!(resumed.created_child_ids.len(), 1);
    assert_eq!(resumed.evaluated_occurrences[0].local_date, "2026-09-10");
}

#[test]
fn actual_done_in_rule_timezone_owns_exactly_one_successor() {
    let mut conn = Connection::open_in_memory().unwrap();
    let rule = fixture(
        &mut conn,
        RecurrenceLimits {
            from_completion: true,
            max_occurrences: Some(2),
            end_local_date: None,
        },
    );
    let first = materialize_recurrence_week(&mut conn, rule.id, MON, T1).unwrap();
    assert_eq!(first.created_child_ids.len(), 1);
    assert!(materialize_recurrence_week(&mut conn, rule.id, MON, T2)
        .unwrap()
        .created_child_ids
        .is_empty());
    complete_task(
        &mut conn,
        first.created_child_ids[0],
        "2026-09-08T22:00:00Z",
    )
    .unwrap();
    assert_eq!(
        next_local_date(&conn, &rule, "2026-09-09")
            .unwrap()
            .as_deref(),
        Some("2026-09-10")
    );
    let successor = materialize_recurrence_week(&mut conn, rule.id, "2026-09-09", T3).unwrap();
    assert_eq!(successor.created_child_ids.len(), 1);
    assert_eq!(successor.evaluated_occurrences[0].local_date, "2026-09-10");
    complete_task(
        &mut conn,
        successor.created_child_ids[0],
        "2026-09-10T10:00:00Z",
    )
    .unwrap();
    assert!(next_local_date(&conn, &rule, "2026-09-10")
        .unwrap()
        .is_none());
}

#[test]
fn incidental_reordering_after_done_does_not_count_as_editing_the_next_day() {
    let mut conn = Connection::open_in_memory().unwrap();
    let rule = fixture(&mut conn, Default::default());
    let first = materialize_recurrence_week(&mut conn, rule.id, MON, T1).unwrap();
    complete_task(&mut conn, first.created_child_ids[0], T2).unwrap();
    let current = get_recurrence_rule(&conn, rule.id).unwrap();
    control_routine(
        &mut conn,
        rule.id,
        &current.updated_at,
        RoutineAction::Skip,
        Some("2026-09-08"),
        MON,
        T3,
    )
    .unwrap();
    assert!(get_task(&conn, first.created_child_ids[1]).is_err());
    assert!(get_task(&conn, first.created_child_ids[0])
        .unwrap()
        .completed_at
        .is_some());
}

#[test]
fn an_existing_calendar_block_protects_the_generated_child() {
    let mut conn = Connection::open_in_memory().unwrap();
    let rule = fixture(&mut conn, Default::default());
    let first = materialize_recurrence_week(&mut conn, rule.id, MON, T1).unwrap();
    let current = get_recurrence_rule(&conn, rule.id).unwrap();
    conn.execute(
        "INSERT INTO calendar_blocks(id,task_id,start_ms,end_ms) VALUES('block',?1,0,60000)",
        [first.created_child_ids[0].to_string()],
    )
    .unwrap();
    assert!(matches!(
        control_routine(
            &mut conn,
            rule.id,
            &current.updated_at,
            RoutineAction::Skip,
            Some(MON),
            MON,
            T2
        ),
        Err(RecurrenceError::ProtectedOccurrence)
    ));
    assert!(get_task(&conn, first.created_child_ids[0]).is_ok());
}
