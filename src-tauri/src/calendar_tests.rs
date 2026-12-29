use super::*;
use crate::domain::{lists::NewListInput, tasks::TaskRecord};
use crate::persistence::{
    lists::create_list,
    run_migrations,
    tasks::{create_task, get_task},
};

const NOW: &str = "2026-12-29T08:00:00Z";
const UTC: &str = "UTC";

fn fixture() -> (Connection, TaskRecord) {
    let mut conn = Connection::open_in_memory().unwrap();
    run_migrations(&mut conn).unwrap();
    let list_id = create_list(
        &mut conn,
        NewListInput {
            title: "Work".into(),
            icon_asset: None,
            color: None,
        },
        NOW,
    )
    .unwrap()
    .id;
    let task = create_task(
        &mut conn,
        NewTaskInput {
            title: "Prepare".into(),
            manual_lane: PlanningLane::Today,
            est_seconds: Some(3600),
            list_id,
        },
        NOW,
    )
    .unwrap();
    (conn, task)
}

fn place(time: &str, minutes: u32) -> Placement {
    Placement {
        day: "2026-12-29".into(),
        time: time.into(),
        minutes,
        offset: None,
    }
}

fn add(task: &TaskRecord, time: &str) -> Action {
    Action::Add {
        task_id: task.id.to_string(),
        updated_at: task.updated_at.clone(),
        placement: place(time, 60),
    }
}

fn change(conn: &mut Connection, action: Action) -> Outcome {
    let version = read(conn, UTC).unwrap().version;
    mutate(conn, UTC, &version, action, false).unwrap()
}

#[test]
fn shared_task_two_blocks_move_resize_remove_and_single_use_undo_preserve_estimate() {
    let (mut conn, task) = fixture();
    let first = change(&mut conn, add(&task, "09:00"));
    let id = first.snapshot.blocks[0].id.clone();
    let second = change(&mut conn, add(&task, "10:00"));
    assert!(!second.overlap);
    assert_eq!(second.snapshot.blocks.len(), 2);
    let mut placement = place("11:30", 45);
    placement.day = "2026-12-30".into();
    let moved = change(
        &mut conn,
        Action::Move {
            id: id.clone(),
            placement,
        },
    );
    assert_eq!(moved.snapshot.blocks[1].minutes, 45);
    assert_eq!(moved.snapshot.blocks[1].day, "2026-12-30");
    let token = moved.undo.unwrap();
    let restored = change(
        &mut conn,
        Action::Undo {
            token: token.clone(),
        },
    );
    assert_eq!(restored.snapshot.blocks[0].time, "09:00");
    assert_eq!(restored.snapshot.blocks[0].minutes, 60);
    assert!(mutate(
        &mut conn,
        UTC,
        &restored.snapshot.version,
        Action::Undo { token },
        false
    )
    .is_err());
    let removed = change(&mut conn, Action::Remove { id: id.clone() });
    let restored = change(
        &mut conn,
        Action::Undo {
            token: removed.undo.unwrap(),
        },
    );
    assert_eq!(restored.snapshot.blocks[0].id, id);
    let removed = change(&mut conn, Action::Remove { id });
    let last = removed.snapshot.blocks[0].id.clone();
    assert!(change(&mut conn, Action::Remove { id: last })
        .snapshot
        .blocks
        .is_empty());
    assert_eq!(get_task(&conn, task.id).unwrap(), task);
}

#[test]
fn confirmation_checks_all_lists_again_and_never_creates_a_partial_task() {
    let (mut conn, task) = fixture();
    let other = create_list(
        &mut conn,
        NewListInput {
            title: "Second".into(),
            color: None,
            icon_asset: None,
        },
        NOW,
    )
    .unwrap()
    .id;
    let first = change(&mut conn, add(&task, "09:00"));
    let create = || Action::Create {
        list_id: other.to_string(),
        title: "Call".into(),
        placement: place("09:30", 60),
    };
    let warning = change(&mut conn, create());
    assert!(warning.overlap);
    assert_eq!(first.snapshot.version, warning.snapshot.version);
    assert_eq!(
        conn.query_row("SELECT COUNT(*) FROM tasks", [], |r| r.get::<_, i64>(0))
            .unwrap(),
        1
    );
    let later = change(&mut conn, add(&task, "11:00"));
    assert!(mutate(&mut conn, UTC, &warning.snapshot.version, create(), true).is_err());
    let allowed = mutate(&mut conn, UTC, &later.snapshot.version, create(), true).unwrap();
    assert_eq!(allowed.snapshot.blocks.len(), 3);
    assert!(allowed.undo.is_none());
    assert_eq!(
        conn.query_row("SELECT COUNT(*) FROM tasks", [], |r| r.get::<_, i64>(0))
            .unwrap(),
        2
    );
    conn.execute_batch(
        "CREATE TRIGGER reject_reservation BEFORE INSERT ON calendar_blocks
                        BEGIN SELECT RAISE(ABORT,'storage failure'); END;",
    )
    .unwrap();
    assert!(mutate(&mut conn, UTC, &allowed.snapshot.version, create(), true).is_err());
    assert_eq!(
        conn.query_row("SELECT COUNT(*) FROM tasks", [], |r| r.get::<_, i64>(0))
            .unwrap(),
        2
    );
    assert_eq!(
        read(&mut conn, UTC).unwrap().version,
        allowed.snapshot.version
    );
}

#[test]
fn stale_task_or_zone_invalidates_pending_action_and_undo_even_after_last_removal() {
    let (mut conn, task) = fixture();
    let added = change(&mut conn, add(&task, "09:00"));
    let id = added.snapshot.blocks[0].id.clone();
    assert!(mutate(
        &mut conn,
        "Europe/Athens",
        &added.snapshot.version,
        Action::Remove { id: id.clone() },
        false
    )
    .is_err());
    let removed = change(&mut conn, Action::Remove { id });
    conn.execute(
        "UPDATE tasks SET updated_at='2026-12-29T11:00:00Z' WHERE id=?1",
        [task.id.to_string()],
    )
    .unwrap();
    let version = read(&mut conn, UTC).unwrap().version;
    assert_ne!(removed.snapshot.version, version);
    assert!(mutate(
        &mut conn,
        UTC,
        &version,
        Action::Undo {
            token: removed.undo.unwrap()
        },
        false
    )
    .is_err());
    assert!(mutate(&mut conn, UTC, &version, add(&task, "13:00"), false).is_err());
    assert!(read(&mut conn, UTC).unwrap().blocks.is_empty());
}

#[test]
fn daylight_gap_is_rejected_fold_requires_a_real_offset_and_duration_uses_elapsed_time() {
    let zone = TimeZone::get("America/New_York").unwrap();
    let mut slot = place("02:30", 60);
    slot.day = "2026-03-08".into();
    assert!(slot.resolve(&zone).is_err());
    slot.time = "01:30".into();
    let spring = slot.resolve(&zone).unwrap();
    assert_eq!(
        zone.to_datetime(Timestamp::from_millisecond(spring.end).unwrap())
            .hour(),
        3
    );
    slot.day = "2026-11-01".into();
    assert_eq!(slot.resolve(&zone).unwrap_err().code, "CALENDAR_AMBIGUOUS");
    slot.offset = Some("-04:00".into());
    let before = slot.resolve(&zone).unwrap();
    slot.offset = Some("-05:00".into());
    let after = slot.resolve(&zone).unwrap();
    assert_eq!(before.end, after.start);
    slot.offset = Some("+02:00".into());
    assert!(slot.resolve(&zone).is_err());
}

#[test]
fn renderer_action_contract_and_reread_do_not_write() {
    let (mut conn, task) = fixture();
    let action: Action = serde_json::from_value(serde_json::json!({
        "kind":"add", "taskId":task.id.to_string(), "updatedAt":task.updated_at,
        "day":"2026-12-30","time":"23:45","minutes":30
    }))
    .unwrap();
    let result = change(&mut conn, action);
    let snapshot = read(&mut conn, "Europe/Athens").unwrap();
    assert_eq!(snapshot.blocks[0].day, "2026-12-31");
    assert_eq!(snapshot.blocks[0].time, "01:45");
    assert_eq!(
        snapshot.blocks[0].start_ms,
        result.snapshot.blocks[0].start_ms
    );
    assert_eq!(
        read(&mut conn, UTC).unwrap().version,
        result.snapshot.version
    );
    let reversed = change(
        &mut conn,
        Action::Undo {
            token: result.undo.unwrap(),
        },
    );
    assert!(reversed.snapshot.blocks.is_empty());
}
