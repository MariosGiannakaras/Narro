use narro_lib::domain::ids::{ListId, TaskId};
use narro_lib::domain::lists::NewListInput;
use narro_lib::domain::model::PlanningLane;
use narro_lib::domain::tasks::NewTaskInput;
use narro_lib::persistence::lists::create_list;
use narro_lib::persistence::run_migrations;
use narro_lib::persistence::sessions::get_open_session;
use narro_lib::persistence::task_metadata::task_time_taken_seconds;
use narro_lib::persistence::tasks::create_task;
use narro_lib::timer::runtime::TimerRuntime;
use narro_lib::timer::{TimerMode, TimerStateKind};
use rusqlite::Connection;

const T0: &str = "2026-09-05T10:00:00Z";
const T5: &str = "2026-09-05T10:05:00Z";
const T20: &str = "2026-09-05T10:20:00Z";
const T25: &str = "2026-09-05T10:25:00Z";

fn task(conn: &mut Connection, list_id: ListId, title: &str) -> TaskId {
    create_task(
        conn,
        NewTaskInput {
            list_id,
            title: title.into(),
            manual_lane: PlanningLane::Today,
            est_seconds: Some(1_800),
        },
        T0,
    )
    .expect("create task")
    .id
}

#[test]
fn crash_recovery() {
    if let Ok(token) = std::env::var("NARRO_M10_CHILD_DB") {
        let id = uuid::Uuid::parse_str(&token).unwrap();
        let path = std::env::temp_dir().join(format!("narro-m10-{id}.db"));
        std::fs::File::create_new(&path).unwrap();
        let mut conn = Connection::open(path).unwrap();
        run_migrations(&mut conn).unwrap();
        let list = create_list(
            &mut conn,
            NewListInput {
                title: "M10".into(),
                color: None,
                icon_asset: None,
            },
            T0,
        )
        .unwrap();
        let id = task(&mut conn, list.id, "Recovery");
        let mut runtime = TimerRuntime::new();
        runtime
            .start_task(&mut conn, id, TimerMode::CountUp, 0, T0)
            .unwrap();
        runtime.checkpoint(&mut conn, 300_000, T5).unwrap();
        conn.execute_batch("BEGIN IMMEDIATE; UPDATE tasks SET title='uncommitted';")
            .unwrap();
        std::process::exit(73);
    }
    let token = uuid::Uuid::new_v4();
    let path = std::env::temp_dir().join(format!("narro-m10-{token}.db"));
    let status = std::process::Command::new(std::env::current_exe().unwrap())
        .args(["--exact", "crash_recovery"])
        .env("NARRO_M10_CHILD_DB", token.to_string())
        .status()
        .unwrap();
    assert_eq!(status.code(), Some(73));
    {
        let mut conn = Connection::open(&path).unwrap();
        run_migrations(&mut conn).unwrap();
        let title: String = conn
            .query_row("SELECT title FROM tasks", [], |r| r.get(0))
            .unwrap();
        assert_eq!(title, "Recovery");
        let open = get_open_session(&conn).unwrap().unwrap();
        let id = open.task_id.unwrap();
        let mut runtime = TimerRuntime::recover(&mut conn, 0, T20).unwrap();
        let state = runtime.snapshot(0).unwrap();
        assert_eq!(state.timer.state, TimerStateKind::Paused);
        assert_eq!(state.timer.task_id, Some(id));
        assert_eq!(state.open_session_id, Some(open.id));
        assert_eq!(state.timer.work_elapsed_ms, 300_000);
        for i in 0..100 {
            let time = chrono::DateTime::parse_from_rfc3339(T20).unwrap()
                + chrono::Duration::seconds(i * 3);
            runtime
                .resume(&mut conn, (i * 3000) as u64, &time.to_rfc3339())
                .unwrap();
            runtime
                .pause(
                    &mut conn,
                    ((i + 1) * 3000) as u64,
                    &(time + chrono::Duration::seconds(3)).to_rfc3339(),
                )
                .unwrap();
        }
        let done = runtime.complete_task(&mut conn, 300_000, T25).unwrap();
        assert_eq!(done.closed_session.duration_seconds, 600);
        assert_eq!(task_time_taken_seconds(&conn, id).unwrap(), 600);
        assert!(get_open_session(&conn).unwrap().is_none());
        let check: String = conn
            .query_row("PRAGMA quick_check", [], |r| r.get(0))
            .unwrap();
        assert_eq!(check, "ok");
        assert!(!conn
            .prepare("PRAGMA foreign_key_check")
            .unwrap()
            .exists([])
            .unwrap());
    }
    std::fs::remove_file(path).unwrap();
}
