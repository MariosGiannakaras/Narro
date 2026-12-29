use super::*;
use crate::domain::lists::NewListInput;
use crate::persistence::{lists::create_list, run_migrations};

const DAY: &str = "2026-12-28";

fn daily() -> Config {
    Config {
        name: "Read".into(),
        start: DAY.parse().unwrap(),
        slots: (0..7)
            .map(|weekday| Slot {
                weekday,
                time: String::new(),
                label: String::new(),
            })
            .collect(),
        unit: "count".into(),
        target: 3,
        timer: false,
        in_focus: false,
        on_calendar: true,
    }
}

fn fixture(config: Config) -> (Connection, Connection, String, String) {
    let uri = format!(
        "file:habits-{}?mode=memory&cache=shared",
        uuid::Uuid::new_v4()
    );
    let mut conn = Connection::open(&uri).unwrap();
    run_migrations(&mut conn).unwrap();
    let list_id = create_list(
        &mut conn,
        NewListInput {
            title: "Work".into(),
            icon_asset: None,
            color: None,
        },
        "2026-12-28T07:00:00Z",
    )
    .unwrap()
    .id
    .to_string();
    let tx = conn.transaction().unwrap();
    let day = DAY.parse().unwrap();
    apply(
        &tx,
        Change {
            list_id: list_id.clone(),
            id: String::new(),
            day,
            version: 0,
            action: Action::Create { config },
        },
        day,
    )
    .unwrap();
    let id = rules(&tx, &list_id).unwrap().remove(0).id;
    tx.commit().unwrap();
    let mut second = Connection::open(&uri).unwrap();
    run_migrations(&mut second).unwrap();
    (conn, second, list_id, id)
}

fn scan(conn: &mut Connection, list: &str, day: &str) -> Vec<Period> {
    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .unwrap();
    ensure_today(&tx, list, "UTC", day).unwrap();
    let rows = periods(&tx, list, day).unwrap();
    tx.commit().unwrap();
    rows
}

fn change(
    conn: &mut Connection,
    list: &str,
    id: &str,
    day: &str,
    version: i64,
    action: Action,
) -> CommandResult<()> {
    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .unwrap();
    let day = day.parse().unwrap();
    materialize(&tx, list, "UTC", day)?;
    apply(
        &tx,
        Change {
            list_id: list.into(),
            id: id.into(),
            day,
            version,
            action,
        },
        day,
    )?;
    ensure_today(&tx, list, "UTC", &day.to_string())?;
    tx.commit().unwrap();
    Ok(())
}

#[test]
fn two_connections_catch_up_without_debt_and_reject_duplicate_increment() {
    let (mut a, mut b, list, id) = fixture(daily());
    let today = "2026-12-31";
    assert_eq!(scan(&mut a, &list, today)[0].checked, 0);
    assert_eq!(scan(&mut b, &list, today).len(), 1);
    let check = || Action::Check {
        slot: String::new(),
        revision: 0,
    };
    change(&mut a, &list, &id, today, 1, check()).unwrap();
    assert!(change(&mut b, &list, &id, today, 1, check()).is_err());
    let current = scan(&mut b, &list, today);
    assert_eq!(current[0].checked, 1);
    assert_eq!(current[0].seconds, 0);
    assert_eq!(
        a.query_row(
            "SELECT COUNT(*) FROM habit_periods WHERE day<?1 AND checked=0",
            [today],
            |r| r.get::<_, i64>(0)
        )
        .unwrap(),
        3
    );
    assert_eq!(
        a.query_row("SELECT COUNT(*) FROM tasks", [], |r| r.get::<_, i64>(0))
            .unwrap(),
        0
    );
    let tx = a.transaction().unwrap();
    let stale_day = Change {
        list_id: list.clone(),
        id,
        day: today.parse().unwrap(),
        version: 1,
        action: Action::Check {
            slot: String::new(),
            revision: 1,
        },
    };
    assert!(apply(&tx, stale_day, "2027-01-01".parse().unwrap()).is_err());
}

#[test]
fn two_named_slots_are_independent_and_session_time_is_not_synthesized() {
    let mut config = daily();
    config.unit = "seconds".into();
    config.timer = true;
    config.in_focus = true;
    config.target = 900;
    config.slots = ["08:00", "16:00"]
        .into_iter()
        .map(|time| Slot {
            weekday: 0,
            time: time.into(),
            label: time.into(),
        })
        .collect();
    let (mut a, mut b, list, id) = fixture(config);
    let slots = scan(&mut a, &list, DAY);
    assert_eq!(slots.len(), 2);
    assert_ne!(slots[0].task_id, slots[1].task_id);
    assert_eq!(scan(&mut b, &list, DAY)[0].task_id, slots[0].task_id);
    change(
        &mut a,
        &list,
        &id,
        DAY,
        1,
        Action::Check {
            slot: "08:00".into(),
            revision: 0,
        },
    )
    .unwrap();
    let seen = scan(&mut b, &list, DAY);
    assert_eq!(
        (seen[0].checked, seen[0].seconds, seen[1].checked),
        (900, 0, 0)
    );
    assert_eq!(
        a.query_row("SELECT COUNT(*) FROM sessions", [], |r| r.get::<_, i64>(0))
            .unwrap(),
        0
    );
}

#[test]
fn edit_keeps_open_history_and_pause_creates_no_debt() {
    let (mut a, mut b, list, id) = fixture(daily());
    let mut edited = daily();
    edited.target = 9;
    change(&mut a, &list, &id, DAY, 1, Action::Edit { config: edited }).unwrap();
    assert_eq!(scan(&mut b, &list, DAY)[0].target, 3);
    assert!(change(&mut b, &list, &id, DAY, 1, Action::Delete).is_err());
    change(&mut a, &list, &id, DAY, 2, Action::Pause).unwrap();
    assert!(scan(&mut b, &list, "2027-01-04").is_empty());
    change(&mut b, &list, &id, "2027-01-04", 3, Action::Resume).unwrap();
    assert_eq!(scan(&mut a, &list, "2027-01-04")[0].target, 9);
    change(&mut a, &list, &id, "2027-01-04", 4, Action::Delete).unwrap();
    assert!(scan(&mut b, &list, "2027-01-05").is_empty());
    assert_eq!(
        a.query_row("SELECT COUNT(*) FROM habit_periods", [], |r| r
            .get::<_, i64>(0))
            .unwrap(),
        2
    );
}

#[test]
fn invalid_rule_and_mixed_schedules_fail_before_persistence() {
    let mut config = daily();
    config.slots.push(config.slots[0].clone());
    assert!(config.validate().is_err());
    let mut config = daily();
    config.slots[0].time = "08:00".into();
    assert!(config.validate().is_err());
    let mut config = daily();
    config.in_focus = true;
    assert!(config.validate().is_err());
    config.timer = true;
    config.target = 0;
    assert!(config.validate().is_err());
}

#[test]
fn timer_period_has_one_ledger_identity_and_never_joins_planning_or_tomorrow() {
    use crate::domain::ids::{ListId, TaskId};
    use crate::persistence::sessions::create_manual_work_session;
    let mut config = daily();
    config.unit = "seconds".into();
    config.target = 300;
    config.timer = true;
    config.in_focus = true;
    let (mut a, mut b, list, _) = fixture(config);
    let list_id = ListId::parse_str(&list).unwrap();
    let now = "2026-12-28T12:00:00Z".parse::<Timestamp>().unwrap();
    let id = TaskId::parse_str(scan(&mut a, &list, DAY)[0].task_id.as_ref().unwrap()).unwrap();
    assert_eq!(
        crate::focus_entry::select_start_plan_at(&b, now, "UTC")
            .unwrap()
            .unwrap()
            .task_id,
        id
    );
    let board = crate::list_board::load_at(&b, Some(list_id), now, "UTC").unwrap();
    assert!(board.today.tasks.is_empty() && board.order_version.is_empty());
    assert!(crate::habit_focus::queue(&a, list_id, "2026-12-29", false)
        .unwrap()
        .is_empty());
    create_manual_work_session(
        &mut a,
        id,
        "2026-12-28T11:55:00Z",
        "2026-12-28T12:00:00Z",
        300,
        "2026-12-28T12:00:00Z",
    )
    .unwrap();
    assert_eq!(scan(&mut b, &list, DAY)[0].seconds, 300);
    assert!(crate::focus_entry::select_start_plan_at(&b, now, "UTC")
        .unwrap()
        .is_none());
    assert_eq!(scan(&mut b, &list, "2026-12-29")[0].seconds, 0);
}

#[test]
fn timer_only_is_not_queued_and_explicit_done_does_not_invent_time() {
    let mut config = daily();
    config.timer = true;
    let (mut a, mut b, list, _) = fixture(config);
    let row = scan(&mut a, &list, DAY).remove(0);
    let id = crate::domain::ids::TaskId::parse_str(row.task_id.as_ref().unwrap()).unwrap();
    let now = "2026-12-28T12:00:00Z";
    assert!(
        crate::focus_entry::select_start_plan_at(&b, now.parse().unwrap(), "UTC")
            .unwrap()
            .is_none()
    );
    crate::persistence::tasks::complete_task(&mut a, id, now).unwrap();
    let result = scan(&mut b, &list, DAY).remove(0);
    assert_eq!((result.checked, result.seconds), (3, 0));
}
