pub mod floating_placement;
pub mod history_mutations;
pub mod history_undo;
pub mod lists;
pub mod live_completion;
pub mod live_estimate_error_conversions;
pub mod live_time_taken;
pub mod live_time_taken_projection;
pub mod note_board;
pub mod notes;
pub mod pomodoro_effects;
pub mod preferences;
pub mod recurrence;
pub mod recurrence_replace;
pub mod reminders;
pub mod schedule_reminder_effects;
pub mod session_intervals;
pub mod sessions;
pub mod short_session_undo;
pub mod sleep_accounting;
pub mod subtask_board;
pub mod subtasks;
pub mod task_estimate_edit;
pub mod task_identity;
pub mod task_metadata;
pub mod task_schedule_edit;
pub mod task_time_history;
pub mod task_time_taken_edit;
pub mod task_title_edit;
#[cfg(test)]
mod task_writer_contention;
pub mod tasks;
pub mod time_adjustments;
pub mod timed_alert_effects;
pub mod timer_controller;
pub mod timer_runtime;

use rusqlite::Connection;
use rusqlite_migration::{Migrations, M};
use std::fmt::{Display, Formatter};

#[derive(Debug)]
pub enum PersistenceError {
    Sqlite(rusqlite::Error),
    Migration(rusqlite_migration::Error),
    Backup(String),
}

impl Display for PersistenceError {
    fn fmt(&self, formatter: &mut Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Sqlite(error) => write!(formatter, "SQLite configuration failed: {error}"),
            Self::Migration(error) => write!(formatter, "database migration failed: {error}"),
            Self::Backup(error) => write!(formatter, "database upgrade backup failed: {error}"),
        }
    }
}

impl std::error::Error for PersistenceError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Sqlite(error) => Some(error),
            Self::Migration(error) => Some(error),
            Self::Backup(_) => None,
        }
    }
}

impl From<rusqlite::Error> for PersistenceError {
    fn from(value: rusqlite::Error) -> Self {
        Self::Sqlite(value)
    }
}

impl From<rusqlite_migration::Error> for PersistenceError {
    fn from(value: rusqlite_migration::Error) -> Self {
        Self::Migration(value)
    }
}

// Update alongside the migration registry. The fresh-schema test checks it.
const LATEST_SCHEMA_VERSION: i64 = 25;

fn migrations() -> Migrations<'static> {
    Migrations::new(vec![
        M::up(include_str!("../../migrations/0001_initial.sql")),
        M::up(include_str!("../../migrations/0002_domain_foundation.sql")),
        M::up(include_str!("../../migrations/0003_session_runtime.sql")),
        M::up(include_str!(
            "../../migrations/0004_timer_runtime_checkpoint.sql"
        )),
        M::up(include_str!(
            "../../migrations/0005_pomodoro_boundary_effects.sql"
        )),
        M::up(include_str!(
            "../../migrations/0006_sleep_accounting_policy.sql"
        )),
        M::up(include_str!(
            "../../migrations/0007_floating_timer_placement.sql"
        )),
        M::up(include_str!(
            "../../migrations/0008_schedule_preference_reminder_effects.sql"
        )),
        M::up(include_str!(
            "../../migrations/0009_timed_alert_effects.sql"
        )),
        M::up(include_str!(
            "../../migrations/0010_month_weekday_ordinal.sql"
        )),
        M::up(include_str!("../../migrations/0011_builtin_list_icons.sql")),
        M::up(include_str!(
            "../../migrations/0012_post_completion_break.sql"
        )),
        M::up(include_str!("../../migrations/0013_original_estimate.sql")),
        M::up(include_str!("../../migrations/0014_time_adjustments.sql")),
        M::up(include_str!("../../migrations/0015_session_intervals.sql")),
        M::up(include_str!("../../migrations/0016_do_date_movement.sql")),
        M::up(include_str!("../../migrations/0017_task_deadline.sql")),
        M::up(include_str!("../../migrations/0018_task_alerts.sql")),
        M::up(include_str!("../../migrations/0019_task_tags.sql")),
        M::up(include_str!("../../migrations/0020_home_folders.sql")),
        M::up(include_str!("../../migrations/0021_recurrence_limits.sql")),
        M::up(include_str!("../../migrations/0022_habits.sql")),
        M::up(include_str!("../../migrations/0023_calendar.sql")),
        M::up(include_str!("../../migrations/0024_matrix.sql")),
        M::up(include_str!(
            "../../migrations/0025_interval_allocation_basis.sql"
        )),
    ])
}

pub fn configure_connection(conn: &Connection) -> Result<(), PersistenceError> {
    #[cfg(feature = "physical-observability")]
    crate::physical_trace::install_sqlite(conn);
    conn.pragma_update(None, "foreign_keys", "ON")?;
    Ok(())
}

pub fn run_migrations(conn: &mut Connection) -> Result<(), PersistenceError> {
    configure_connection(conn)?;
    migrations().to_latest(conn)?;
    Ok(())
}

/// Production startup must take a consistent SQLite snapshot before changing
/// an existing database, including committed WAL content. Do not copy the
/// live database file directly or overwrite a prior recovery copy.
/// A failed backup or verification prevents migration. A migration failure
/// retains both the original transactional database and verified backup.
pub fn run_migrations_with_backup(
    conn: &mut Connection,
    db_path: &std::path::Path,
) -> Result<Option<std::path::PathBuf>, PersistenceError> {
    configure_connection(conn)?;
    let version: i64 = conn.query_row("PRAGMA user_version", [], |row| row.get(0))?;
    let has_schema: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE name NOT LIKE 'sqlite_%')",
        [],
        |row| row.get(0),
    )?;
    let backup = if version < LATEST_SCHEMA_VERSION && (version > 0 || has_schema) {
        let path = db_path.with_extension(format!(
            "pre-v{version}-to-v{LATEST_SCHEMA_VERSION}-{}.sqlite",
            uuid::Uuid::new_v4()
        ));
        let temporary = path.with_extension("partial");
        let target = temporary.to_str().ok_or_else(|| {
            PersistenceError::Backup("backup path is not representable as UTF-8".into())
        })?;
        let verify = || -> Result<(), PersistenceError> {
            conn.execute("VACUUM INTO ?1", [target])
                .map_err(|error| PersistenceError::Backup(error.to_string()))?;
            let copy =
                Connection::open_with_flags(&temporary, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
                    .map_err(|error| PersistenceError::Backup(error.to_string()))?;
            let integrity: String = copy.query_row("PRAGMA quick_check", [], |row| row.get(0))?;
            let copied_version: i64 =
                copy.query_row("PRAGMA user_version", [], |row| row.get(0))?;
            let has_invalid_fk: bool = copy.query_row(
                "SELECT EXISTS(SELECT 1 FROM pragma_foreign_key_check)",
                [],
                |row| row.get(0),
            )?;
            if integrity != "ok" || copied_version != version || has_invalid_fk {
                return Err(PersistenceError::Backup(
                    "backup integrity, schema version or foreign keys failed verification".into(),
                ));
            }
            drop(copy);
            std::fs::OpenOptions::new()
                .read(true)
                .write(true)
                .open(&temporary)
                .and_then(|file| file.sync_all())
                .map_err(|error| PersistenceError::Backup(error.to_string()))?;
            std::fs::rename(&temporary, &path)
                .map_err(|error| PersistenceError::Backup(error.to_string()))?;
            Ok(())
        };
        // A partial copy is never advertised as a verified recovery image.
        verify()?;
        Some(path)
    } else {
        None
    };
    migrations().to_latest(conn)?;
    Ok(backup)
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::params;

    const NOW: &str = "2026-09-03T10:00:00Z";

    fn table_exists(conn: &Connection, table_name: &str) -> bool {
        conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name=?1)",
            [table_name],
            |row| row.get::<_, i64>(0),
        )
        .expect("query table existence")
            == 1
    }

    fn insert_list(conn: &Connection, id: &str) {
        conn.execute(
            "INSERT INTO lists (id, title, sort_rank, created_at, updated_at) VALUES (?1, 'Inbox', 0, ?2, ?2)",
            params![id, NOW],
        )
        .expect("insert list fixture");
    }

    fn insert_task(conn: &Connection, id: &str, list_id: &str) {
        conn.execute(
            "INSERT INTO tasks (id, list_id, title, manual_lane, sort_rank, created_at, updated_at) VALUES (?1, ?2, 'Task', 'backlog', 0, ?3, ?3)",
            params![id, list_id, NOW],
        )
        .expect("insert task fixture");
    }

    #[test]
    fn migrations_fresh_and_repeated_create_domain_schema() {
        let mut conn = Connection::open_in_memory().expect("open in-memory database");

        run_migrations(&mut conn).expect("fresh migration should succeed");
        assert_eq!(
            conn.query_row("PRAGMA user_version", [], |row| row.get::<_, i64>(0))
                .unwrap(),
            LATEST_SCHEMA_VERSION
        );

        for table in [
            "_diagnostic_startup",
            "lists",
            "tasks",
            "subtasks",
            "task_notes",
            "recurrence_rules",
            "recurrence_occurrences",
            "recurrence_skips",
            "habits",
            "habit_periods",
            "calendar_week",
            "calendar_blocks",
            "calendar_revision",
            "calendar_undo",
            "matrix_priority",
            "matrix_revision",
            "matrix_undo",
            "reminders",
            "sessions",
            "preferences",
            "timer_runtime_checkpoint",
            "pomodoro_boundary_effects",
            "task_timer_preferences",
            "floating_timer_placement",
            "schedule_preference_reminder_effects",
            "timed_alert_runs",
            "timed_alert_effects",
            "task_estimate_origin",
            "task_time_adjustments",
            "session_history_origin",
            "session_time_intervals",
        ] {
            assert!(
                table_exists(&conn, table),
                "{table} should exist after migration"
            );
        }

        let sleep_policy: String = conn
            .query_row(
                "SELECT dflt_value
                 FROM pragma_table_info('sessions')
                 WHERE name = 'sleep_accounting_policy'",
                [],
                |row| row.get(0),
            )
            .expect("query session sleep policy default");
        assert_eq!(sleep_policy, "'exclude'");

        let foreign_keys: i64 = conn
            .query_row("PRAGMA foreign_keys", [], |row| row.get(0))
            .expect("query foreign key pragma");
        assert_eq!(foreign_keys, 1, "foreign-key enforcement must be enabled");

        let count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM pragma_table_info('recurrence_rules') WHERE name = 'month_weekday_ordinal'",
                [],
                |row| row.get(0),
            )
            .expect("ordinal column");
        assert_eq!(count, 1);
        run_migrations(&mut conn).expect("repeated migration should succeed without errors");
    }

    #[test]
    fn deadline_migration_never_infers_deadlines_from_do_dates() {
        let mut conn = Connection::open_in_memory().unwrap();
        configure_connection(&conn).unwrap();
        migrations().to_version(&mut conn, 16).unwrap();
        insert_list(&conn, "inbox");
        insert_task(&conn, "legacy", "inbox");
        conn.execute(
            "UPDATE tasks SET schedule_kind='date_only', scheduled_local_date='2026-09-10',
            auto_move_do_date=0",
            [],
        )
        .unwrap();
        run_migrations(&mut conn).unwrap();
        assert!(conn
            .query_row(
                "SELECT deadline_local_date IS NULL AND auto_move_do_date=0
            AND scheduled_local_date='2026-09-10' FROM tasks",
                [],
                |row| row.get::<_, bool>(0)
            )
            .unwrap());
        assert!(conn
            .execute("UPDATE tasks SET deadline_local_time='09:00'", [])
            .is_err());
    }

    #[test]
    fn movement_migration_preserves_existing_schedule_and_manual_position() {
        let mut conn = Connection::open_in_memory().unwrap();
        configure_connection(&conn).unwrap();
        migrations().to_version(&mut conn, 15).unwrap();
        insert_list(&conn, "inbox");
        insert_task(&conn, "legacy", "inbox");
        conn.execute(
            "UPDATE tasks SET schedule_kind='date_only', scheduled_local_date='2026-09-10',
            sort_rank=12 WHERE id='legacy'",
            [],
        )
        .unwrap();
        run_migrations(&mut conn).unwrap();
        let state: (bool, i64, String) = conn.query_row(
            "SELECT auto_move_do_date, sort_rank, scheduled_local_date FROM tasks WHERE id='legacy'",
            [], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).unwrap();
        assert_eq!(state, (true, 12, "2026-09-10".into()));
        assert!(conn
            .execute("UPDATE tasks SET auto_move_do_date=2", [])
            .is_err());
    }

    #[test]
    fn allocation_basis_migration_preserves_existing_interval_credit() {
        use crate::domain::ids::{SessionId, TaskId};
        use crate::persistence::session_intervals::interval_history;
        use crate::persistence::sessions::get_session;
        let mut conn = Connection::open_in_memory().unwrap();
        configure_connection(&conn).unwrap();
        migrations().to_version(&mut conn, 24).unwrap();
        insert_list(&conn, "inbox");
        let task = TaskId::generate();
        let session = SessionId::generate();
        insert_task(&conn, &task.to_string(), "inbox");
        let start = "2026-09-03T23:59:58.500Z";
        let end = "2026-09-04T00:00:01.400Z";
        conn.execute(
            "INSERT INTO sessions (id, task_id, kind, started_at, ended_at, duration_seconds, source, created_at, updated_at)
             VALUES (?1,?2,'work',?3,?4,2,'manual',?3,?4)",
            params![session.to_string(), task.to_string(), start, end],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO session_time_intervals (session_id,started_at,ended_at,elapsed_ms,credited_seconds,placement)
             VALUES (?1,?2,?3,2900,2,'observed')",
            params![session.to_string(), start, end],
        )
        .unwrap();
        run_migrations(&mut conn).unwrap();
        let record = get_session(&conn, session).unwrap();
        let history = interval_history(&conn, &record).unwrap();
        assert_eq!(record.duration_seconds, 2);
        assert_eq!(history.intervals.len(), 1);
        let span = &history.intervals[0];
        assert_eq!(span.started_at.as_deref(), Some(start));
        assert_eq!(span.ended_at.as_deref(), Some(end));
        assert_eq!(span.elapsed_ms, Some(2900));
        assert_eq!(span.credited_seconds, 2);
        assert!(span.allocation_basis.is_none());
        assert_eq!(history.unallocated_seconds, 0);
        let parse = |value| chrono::DateTime::parse_from_rfc3339(value).unwrap();
        assert_eq!(
            span.credit_between(parse(start), parse("2026-09-04T00:00:00Z")),
            Some(1)
        );
        assert!(conn
            .execute(
                "UPDATE session_time_intervals SET allocation_seconds=2 WHERE session_id=?1",
                [session.to_string()],
            )
            .is_err());
        run_migrations(&mut conn).unwrap();
        assert_eq!(
            interval_history(&conn, &get_session(&conn, session).unwrap()).unwrap(),
            history
        );
    }

    #[test]
    fn interval_migration_retains_open_checkpoint_and_legacy_unallocated_credit() {
        use crate::domain::ids::{SessionId, TaskId};
        use crate::persistence::session_intervals::interval_history;
        use crate::persistence::sessions::get_session;
        let mut conn = Connection::open_in_memory().unwrap();
        configure_connection(&conn).unwrap();
        migrations().to_version(&mut conn, 12).unwrap();
        insert_list(&conn, "inbox");
        let task = TaskId::generate();
        let session = SessionId::generate();
        insert_task(&conn, &task.to_string(), "inbox");
        conn.execute("INSERT INTO sessions (id, task_id, kind, started_at, ended_at, duration_seconds, source, created_at, updated_at)
            VALUES (?1, ?2, 'work', ?3, NULL, 25, 'focus', ?3, ?3)",
            params![session.to_string(), task.to_string(), NOW]).unwrap();
        let payload = serde_json::json!({
            "version": 1, "closed_work_seconds": 0, "closed_break_seconds": 0, "committed_break_ms": 0,
            "state": { "kind": "work", "task_id": task.to_string(), "mode": {"kind":"count_up"},
                "phase": "running", "total_work_ms": 25000, "interval_work_ms": 25000 }
        }).to_string();
        conn.execute(
            "INSERT INTO timer_runtime_checkpoint (singleton, session_id, payload_json, updated_at)
            VALUES (1, ?1, ?2, ?3)",
            params![session.to_string(), payload, NOW],
        )
        .unwrap();
        run_migrations(&mut conn).unwrap();
        let original = get_session(&conn, session).unwrap();
        assert!(original.is_open());
        let history = interval_history(&conn, &original).unwrap();
        assert!(history.legacy);
        assert_eq!(history.unallocated_seconds, 25);
        assert!(history.intervals.is_empty());
        assert_eq!(
            conn.query_row(
                "SELECT payload_json FROM timer_runtime_checkpoint WHERE singleton = 1",
                [],
                |row| row.get::<_, String>(0)
            )
            .unwrap(),
            payload
        );
        run_migrations(&mut conn).unwrap();
        assert_eq!(
            interval_history(&conn, &get_session(&conn, session).unwrap()).unwrap(),
            history
        );
        let recovered =
            crate::timer::runtime::TimerRuntime::recover(&mut conn, 0, "2026-09-03T11:00:00Z")
                .unwrap();
        assert_eq!(recovered.open_session_id(), Some(session));
        assert_eq!(recovered.snapshot(0).unwrap().timer.work_elapsed_ms, 25000);
        assert_eq!(
            interval_history(&conn, &get_session(&conn, session).unwrap()).unwrap(),
            history
        );
    }

    #[test]
    fn adjustment_migration_keeps_undated_balance_and_signed_changes() {
        use crate::domain::ids::TaskId;
        use crate::persistence::time_adjustments::{adjustments_for_task, annotate_adjustment};
        let mut conn = Connection::open_in_memory().unwrap();
        configure_connection(&conn).unwrap();
        migrations().to_version(&mut conn, 12).unwrap();
        insert_list(&conn, "inbox");
        let task = TaskId::generate();
        insert_task(&conn, &task.to_string(), "inbox");
        conn.execute(
            "UPDATE tasks SET manual_time_adjustment_seconds = -60 WHERE id = ?1",
            [task.to_string()],
        )
        .unwrap();
        run_migrations(&mut conn).unwrap();
        let initial = adjustments_for_task(&conn, task).unwrap();
        assert_eq!(initial.len(), 1);
        assert_eq!(initial[0].delta_seconds(), -60);
        assert_eq!(initial[0].occurred_at, None);
        assert_eq!(initial[0].provenance, "legacy_balance");
        {
            let tx = conn.transaction().unwrap();
            tx.execute(
                "UPDATE tasks SET manual_time_adjustment_seconds = 30 WHERE id = ?1",
                [task.to_string()],
            )
            .unwrap();
            annotate_adjustment(&tx, task, -60, 30, NOW, "manual").unwrap();
            tx.commit().unwrap();
        }
        {
            let tx = conn.transaction().unwrap();
            tx.execute(
                "UPDATE tasks SET manual_time_adjustment_seconds = -5 WHERE id = ?1",
                [task.to_string()],
            )
            .unwrap();
            assert!(annotate_adjustment(&tx, task, 30, -5, "invalid", "manual").is_err());
            // Drop rolls back the task balance and event together.
        }
        run_migrations(&mut conn).unwrap();
        let history = adjustments_for_task(&conn, task).unwrap();
        assert_eq!(history.len(), 2);
        assert_eq!(history[1].delta_seconds(), 90);
        assert_eq!(history[1].occurred_at.as_deref(), Some(NOW));
        assert_eq!(
            history
                .iter()
                .map(|event| event.delta_seconds())
                .sum::<i128>(),
            30
        );
    }

    #[test]
    fn original_estimate_migration_preserves_unknown_and_first_prework_value() {
        let mut conn = Connection::open_in_memory().unwrap();
        configure_connection(&conn).unwrap();
        migrations().to_version(&mut conn, 12).unwrap();
        insert_list(&conn, "inbox");
        insert_task(&conn, "legacy", "inbox");
        conn.execute("UPDATE tasks SET est_seconds = 900 WHERE id = 'legacy'", [])
            .unwrap();
        run_migrations(&mut conn).unwrap();
        let origin = |conn: &Connection, id: &str| -> (Option<i64>, String) {
            conn.query_row(
                "SELECT original_est_seconds, state FROM task_estimate_origin WHERE task_id = ?1",
                [id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .unwrap()
        };
        assert_eq!(origin(&conn, "legacy"), (None, "legacy_unknown".into()));
        conn.execute(
            "UPDATE tasks SET est_seconds = 1200 WHERE id = 'legacy'",
            [],
        )
        .unwrap();
        assert_eq!(origin(&conn, "legacy"), (None, "legacy_unknown".into()));
        insert_task(&conn, "new", "inbox");
        conn.execute("UPDATE tasks SET est_seconds = 600 WHERE id = 'new'", [])
            .unwrap();
        conn.execute("UPDATE tasks SET est_seconds = NULL WHERE id = 'new'", [])
            .unwrap();
        conn.execute("UPDATE tasks SET est_seconds = 1800 WHERE id = 'new'", [])
            .unwrap();
        assert_eq!(origin(&conn, "new"), (Some(600), "known".into()));
        insert_task(&conn, "started", "inbox");
        conn.execute("INSERT INTO sessions (id, task_id, kind, started_at, ended_at, duration_seconds, source, created_at, updated_at)
            VALUES ('zero', 'started', 'work', ?1, ?1, 0, 'focus', ?1, ?1)", [NOW]).unwrap();
        conn.execute("DELETE FROM sessions WHERE id = 'zero'", [])
            .unwrap();
        conn.execute(
            "UPDATE tasks SET est_seconds = 300 WHERE id = 'started'",
            [],
        )
        .unwrap();
        assert_eq!(origin(&conn, "started"), (None, "unestimated".into()));
        insert_task(&conn, "done", "inbox");
        conn.execute(
            "UPDATE tasks SET completed_at = ?1 WHERE id = 'done'",
            [NOW],
        )
        .unwrap();
        conn.execute("UPDATE tasks SET est_seconds = 300 WHERE id = 'done'", [])
            .unwrap();
        assert_eq!(origin(&conn, "done"), (None, "unestimated".into()));
        run_migrations(&mut conn).unwrap();
        assert_eq!(origin(&conn, "new"), (Some(600), "known".into()));
        conn.execute("DELETE FROM tasks WHERE id = 'new'", [])
            .unwrap();
        assert_eq!(
            conn.query_row(
                "SELECT COUNT(*) FROM task_estimate_origin WHERE task_id = 'new'",
                [],
                |row| row.get::<_, i64>(0)
            )
            .unwrap(),
            0
        );
    }

    #[test]
    fn production_upgrade_creates_verified_wal_consistent_recovery_copy_once() {
        let dir = std::env::temp_dir().join(format!("narro-upgrade-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let db_path = dir.join("narro.db");
        {
            let mut conn = Connection::open(&db_path).unwrap();
            configure_connection(&conn).unwrap();
            migrations().to_version(&mut conn, 12).unwrap();
            conn.pragma_update(None, "journal_mode", "WAL").unwrap();
            insert_list(&conn, "inbox");
            insert_task(&conn, "preserve", "inbox");
            let backup = run_migrations_with_backup(&mut conn, &db_path)
                .unwrap()
                .unwrap();
            let copy =
                Connection::open_with_flags(&backup, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
                    .unwrap();
            assert_eq!(
                copy.query_row("PRAGMA user_version", [], |row| row.get::<_, i64>(0))
                    .unwrap(),
                12
            );
            assert_eq!(
                copy.query_row(
                    "SELECT COUNT(*) FROM tasks WHERE id = 'preserve'",
                    [],
                    |row| row.get::<_, i64>(0)
                )
                .unwrap(),
                1
            );
            assert_eq!(
                conn.query_row("PRAGMA user_version", [], |row| row.get::<_, i64>(0))
                    .unwrap(),
                LATEST_SCHEMA_VERSION
            );
            assert!(run_migrations_with_backup(&mut conn, &db_path)
                .unwrap()
                .is_none());
        }
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn interrupted_upgrade_preserves_tasks_and_retries_after_reopen() {
        let path = std::env::temp_dir().join(format!("narro-{}.db", uuid::Uuid::new_v4()));
        {
            let mut conn = Connection::open(&path).unwrap();
            configure_connection(&conn).unwrap();
            migrations().to_version(&mut conn, 10).unwrap();
            insert_list(&conn, "inbox");
            insert_task(&conn, "pending", "inbox");

            // Fail the second DDL statement of v11 after ALTER TABLE ran.
            conn.execute_batch("CREATE INDEX idx_lists_builtin_icon_id ON lists(title)")
                .unwrap();
            assert!(run_migrations(&mut conn).is_err());
        }
        {
            let mut conn = Connection::open(&path).unwrap();
            let version: i64 = conn
                .query_row("PRAGMA user_version", [], |r| r.get(0))
                .unwrap();
            assert_eq!(version, 10);
            conn.execute_batch("DROP INDEX idx_lists_builtin_icon_id")
                .unwrap();
            run_migrations(&mut conn).unwrap();
        }
        {
            let mut conn = Connection::open(&path).unwrap();
            run_migrations(&mut conn).unwrap();
            let retained: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM tasks t JOIN lists l ON l.id = t.list_id
                 WHERE t.id = 'pending' AND l.id = 'inbox' AND l.icon_id IS NULL",
                    [],
                    |r| r.get(0),
                )
                .unwrap();
            assert_eq!(retained, 1);
            let integrity: String = conn
                .query_row("PRAGMA quick_check", [], |r| r.get(0))
                .unwrap();
            assert_eq!(integrity, "ok");
            assert!(!conn
                .prepare("PRAGMA foreign_key_check")
                .unwrap()
                .exists([])
                .unwrap());
        }
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn existing_v1_database_upgrades_to_domain_schema() {
        let mut conn = Connection::open_in_memory().expect("open in-memory database");
        let legacy = Migrations::new(vec![M::up(include_str!(
            "../../migrations/0001_initial.sql"
        ))]);
        legacy
            .to_latest(&mut conn)
            .expect("create legacy v1 database");

        assert!(table_exists(&conn, "_diagnostic_startup"));
        assert!(!table_exists(&conn, "tasks"));

        run_migrations(&mut conn).expect("upgrade v1 database to latest");
        assert!(table_exists(&conn, "tasks"));
        assert!(table_exists(&conn, "sessions"));
        assert!(table_exists(&conn, "timer_runtime_checkpoint"));
        assert!(table_exists(&conn, "pomodoro_boundary_effects"));
        assert!(table_exists(&conn, "task_timer_preferences"));
    }

    #[test]
    fn pre_sleep_policy_database_upgrades_existing_session_to_safe_exclude_default() {
        let mut conn = Connection::open_in_memory().expect("open in-memory database");
        configure_connection(&conn).expect("configure database");
        let pre_sleep = Migrations::new(vec![
            M::up(include_str!("../../migrations/0001_initial.sql")),
            M::up(include_str!("../../migrations/0002_domain_foundation.sql")),
            M::up(include_str!("../../migrations/0003_session_runtime.sql")),
            M::up(include_str!(
                "../../migrations/0004_timer_runtime_checkpoint.sql"
            )),
            M::up(include_str!(
                "../../migrations/0005_pomodoro_boundary_effects.sql"
            )),
        ]);
        pre_sleep
            .to_latest(&mut conn)
            .expect("create pre-sleep-policy database");
        insert_list(&conn, "list-1");
        insert_task(&conn, "task-1", "list-1");
        conn.execute(
            "INSERT INTO sessions (
                id, task_id, kind, started_at, ended_at, duration_seconds,
                source, created_at, updated_at
             ) VALUES ('session-1', 'task-1', 'work', ?1, NULL, 42, 'focus', ?1, ?1)",
            [NOW],
        )
        .expect("insert legacy session");

        run_migrations(&mut conn).expect("upgrade to sleep policy schema");
        let policy: String = conn
            .query_row(
                "SELECT sleep_accounting_policy FROM sessions WHERE id = 'session-1'",
                [],
                |row| row.get(0),
            )
            .expect("read migrated sleep policy");
        assert_eq!(policy, "exclude");
    }

    #[test]
    fn schedule_shape_constraint_rejects_mixed_date_only_state() {
        let mut conn = Connection::open_in_memory().expect("open in-memory database");
        run_migrations(&mut conn).expect("migrate database");
        insert_list(&conn, "list-1");

        let result = conn.execute(
            "INSERT INTO tasks (
                id, list_id, title, manual_lane, sort_rank,
                schedule_kind, scheduled_local_date, scheduled_local_time,
                created_at, updated_at
            ) VALUES (?1, ?2, 'Bad schedule', 'today', 0, 'date_only', '2026-09-04', '09:00', ?3, ?3)",
            params!["task-bad-schedule", "list-1", NOW],
        );

        assert!(
            result.is_err(),
            "date-only task must not carry a local time"
        );
    }

    #[test]
    fn permanent_task_delete_cascades_task_owned_rows() {
        let mut conn = Connection::open_in_memory().expect("open in-memory database");
        run_migrations(&mut conn).expect("migrate database");
        insert_list(&conn, "list-1");
        insert_task(&conn, "task-1", "list-1");

        conn.execute(
            "INSERT INTO subtasks (id, task_id, title, sort_rank, created_at, updated_at) VALUES ('subtask-1', 'task-1', 'Subtask', 0, ?1, ?1)",
            [NOW],
        )
        .expect("insert subtask");
        conn.execute(
            "INSERT INTO task_notes (task_id, editor_format_version, content, updated_at) VALUES ('task-1', 1, '{}', ?1)",
            [NOW],
        )
        .expect("insert note");
        conn.execute(
            "INSERT INTO reminders (id, task_id, remind_local_date, remind_local_time, timezone, created_at, updated_at) VALUES ('reminder-1', 'task-1', '2026-09-04', '09:00', 'Europe/Athens', ?1, ?1)",
            [NOW],
        )
        .expect("insert reminder");
        conn.execute(
            "INSERT INTO sessions (id, task_id, kind, started_at, ended_at, duration_seconds, source, created_at, updated_at) VALUES ('session-1', 'task-1', 'work', ?1, ?1, 60, 'focus', ?1, ?1)",
            [NOW],
        )
        .expect("insert session");
        conn.execute(
            "INSERT INTO task_timer_preferences (task_id, sleep_accounting_override, updated_at)
             VALUES ('task-1', 'count', ?1)",
            [NOW],
        )
        .expect("insert task timer preference");
        conn.execute(
            "INSERT INTO schedule_preference_reminder_effects (
                task_id, scheduled_local_date, scheduled_local_time, timezone,
                reminder_lead_seconds, submitted_at
             ) VALUES ('task-1', '2026-09-04', '09:00', 'Europe/Athens', 600, ?1)",
            [NOW],
        )
        .expect("insert schedule reminder effect");
        conn.execute(
            "INSERT INTO timed_alert_runs (
                task_id, run_id, interval_seconds, next_boundary_seconds,
                last_observed_work_seconds, was_enabled, updated_at
             ) VALUES ('task-1', '20000000-0000-0000-0000-000000000001', 600, 600, 0, 1, ?1)",
            [NOW],
        )
        .expect("insert timed alert run");
        conn.execute(
            "INSERT INTO timed_alert_effects (
                run_id, task_id, boundary_seconds, decided_at, claimed_at
             ) VALUES ('20000000-0000-0000-0000-000000000001', 'task-1', 600, ?1, NULL)",
            [NOW],
        )
        .expect("insert timed alert effect");

        conn.execute("DELETE FROM tasks WHERE id = 'task-1'", [])
            .expect("delete task");

        for table in [
            "subtasks",
            "task_notes",
            "reminders",
            "sessions",
            "task_timer_preferences",
            "schedule_preference_reminder_effects",
            "timed_alert_runs",
            "timed_alert_effects",
        ] {
            let count: i64 = conn
                .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| {
                    row.get(0)
                })
                .expect("count task-owned rows");
            assert_eq!(
                count, 0,
                "{table} rows should cascade with permanent task delete"
            );
        }
    }

    #[test]
    fn date_only_recurrence_occurrence_identity_is_unique() {
        let mut conn = Connection::open_in_memory().expect("open in-memory database");
        run_migrations(&mut conn).expect("migrate database");
        insert_list(&conn, "list-1");
        insert_task(&conn, "parent-task", "list-1");
        insert_task(&conn, "child-1", "list-1");
        insert_task(&conn, "child-2", "list-1");

        conn.execute(
            "INSERT INTO recurrence_rules (
                id, parent_task_id, interval_count, unit, starts_local_date, created_at, updated_at
            ) VALUES ('rule-1', 'parent-task', 1, 'week', '2026-09-01', ?1, ?1)",
            [NOW],
        )
        .expect("insert recurrence rule");

        conn.execute(
            "INSERT INTO recurrence_occurrences (
                child_task_id, recurrence_rule_id, occurrence_local_date, occurrence_local_time, created_at
            ) VALUES ('child-1', 'rule-1', '2026-09-07', NULL, ?1)",
            [NOW],
        )
        .expect("insert first occurrence");

        let duplicate = conn.execute(
            "INSERT INTO recurrence_occurrences (
                child_task_id, recurrence_rule_id, occurrence_local_date, occurrence_local_time, created_at
            ) VALUES ('child-2', 'rule-1', '2026-09-07', NULL, ?1)",
            [NOW],
        );

        assert!(
            duplicate.is_err(),
            "same date-only occurrence must be idempotency-protected"
        );
    }
}
