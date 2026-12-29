//! Process-local, exact-session short-credit undo. The Timer transition has
//! already committed. Undo only removes the closed receipt and never invokes
//! a task or Timer lifecycle transition.
use crate::domain::ids::SessionId;
use crate::domain::sessions::{SessionKind, SessionRecord, SessionSource};
use crate::persistence::sessions::{
    delete_closed_session_in_transaction, get_session, SessionStoreError,
};
use rusqlite::{Connection, TransactionBehavior};
use serde::Serialize;
use std::time::{Duration, Instant};

const WINDOW: Duration = Duration::from_secs(5);

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShortSessionNotice {
    pub session_id: SessionId,
    pub kind: SessionKind,
    pub duration_seconds: u64,
    pub remaining_ms: u64,
}

struct Receipt {
    session: SessionRecord,
    deadline: Instant,
}

#[derive(Default)]
pub(crate) struct ShortSessionUndo {
    receipts: Vec<Receipt>,
}

#[derive(Debug)]
pub enum ShortUndoError {
    Expired,
    Changed,
    Store(SessionStoreError),
}
impl std::fmt::Display for ShortUndoError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Expired => f.write_str("Short-session Undo has expired"),
            Self::Changed => f.write_str("Session has changed; refresh its history"),
            Self::Store(error) => write!(f, "{error}"),
        }
    }
}
impl std::error::Error for ShortUndoError {}
impl From<SessionStoreError> for ShortUndoError {
    fn from(error: SessionStoreError) -> Self {
        Self::Store(error)
    }
}
impl From<rusqlite::Error> for ShortUndoError {
    fn from(error: rusqlite::Error) -> Self {
        Self::Store(SessionStoreError::Sqlite(error))
    }
}

impl ShortSessionUndo {
    fn prune(&mut self, now: Instant) {
        self.receipts.retain(|receipt| receipt.deadline > now);
    }

    pub(crate) fn record(&mut self, session: SessionRecord, now: Instant) {
        self.prune(now);
        if session.is_open()
            || session.source != SessionSource::Focus
            || !(1..60).contains(&session.duration_seconds)
            || self
                .receipts
                .iter()
                .any(|receipt| receipt.session.id == session.id)
        {
            return;
        }
        self.receipts.push(Receipt {
            session,
            deadline: now + WINDOW,
        });
    }

    pub(crate) fn notices(&mut self, now: Instant) -> Vec<ShortSessionNotice> {
        self.prune(now);
        self.receipts
            .iter()
            .map(|receipt| ShortSessionNotice {
                session_id: receipt.session.id,
                kind: receipt.session.kind,
                duration_seconds: receipt.session.duration_seconds,
                remaining_ms: receipt.deadline.saturating_duration_since(now).as_millis() as u64,
            })
            .collect()
    }

    /// Check the monotonic deadline *after* obtaining the SQLite writer lock.
    /// The caller serializes access with Timer transitions. A failed
    /// transaction does not consume the receipt or mutate the live engine.
    pub(crate) fn undo(
        &mut self,
        conn: &mut Connection,
        id: SessionId,
        now: impl Fn() -> Instant,
        wall_time: &str,
    ) -> Result<(), ShortUndoError> {
        self.prune(now());
        let index = self
            .receipts
            .iter()
            .position(|receipt| receipt.session.id == id)
            .ok_or(ShortUndoError::Expired)?;
        let receipt = &self.receipts[index];
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        if now() >= receipt.deadline {
            return Err(ShortUndoError::Expired);
        }
        let current = match get_session(&tx, id) {
            Ok(session) => session,
            Err(SessionStoreError::NotFound(_)) => return Err(ShortUndoError::Changed),
            Err(error) => return Err(error.into()),
        };
        if current != receipt.session || current.is_open() {
            return Err(ShortUndoError::Changed);
        }
        delete_closed_session_in_transaction(&tx, id, &receipt.session.updated_at, wall_time)?;
        tx.commit()?;
        self.receipts.remove(index);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::{lists::NewListInput, model::PlanningLane, tasks::NewTaskInput};
    use crate::persistence::{
        lists::create_list,
        run_migrations,
        sessions::{close_session, edit_closed_session_if_expected, open_focus_work_session},
        tasks::create_task,
    };
    const START: &str = "2026-09-05T12:00:00Z";
    const END: &str = "2026-09-05T12:00:01Z";

    fn fixture() -> (Connection, SessionRecord) {
        let mut conn = Connection::open_in_memory().unwrap();
        run_migrations(&mut conn).unwrap();
        let list = create_list(
            &mut conn,
            NewListInput {
                title: "Work".into(),
                color: None,
                icon_asset: None,
            },
            START,
        )
        .unwrap();
        let task = create_task(
            &mut conn,
            NewTaskInput {
                list_id: list.id,
                title: "Short".into(),
                manual_lane: PlanningLane::Today,
                est_seconds: None,
            },
            START,
        )
        .unwrap();
        let opened = open_focus_work_session(&mut conn, task.id, START).unwrap();
        let closed = close_session(&mut conn, opened.id, 1, END).unwrap();
        (conn, closed)
    }

    #[test]
    fn deadline_is_checked_after_writer_admission_and_restart_has_no_receipt() {
        use std::cell::Cell;
        let (mut conn, session) = fixture();
        let start = Instant::now();
        let mut registry = ShortSessionUndo::default();
        registry.record(session.clone(), start);
        assert_eq!(registry.notices(start)[0].remaining_ms, 5000);
        let calls = Cell::new(0);
        assert!(matches!(
            registry.undo(
                &mut conn,
                session.id,
                || {
                    calls.set(calls.get() + 1);
                    if calls.get() == 1 {
                        start
                    } else {
                        start + WINDOW
                    }
                },
                END
            ),
            Err(ShortUndoError::Expired)
        ));
        assert_eq!(get_session(&conn, session.id).unwrap(), session);
        assert!(registry.notices(start + WINDOW).is_empty());
        let mut restarted = ShortSessionUndo::default();
        assert!(matches!(
            restarted.undo(&mut conn, session.id, || start, END),
            Err(ShortUndoError::Expired)
        ));
    }

    #[test]
    fn changed_session_is_not_deleted_by_old_receipt() {
        let (mut conn, session) = fixture();
        let start = Instant::now();
        let mut registry = ShortSessionUndo::default();
        registry.record(session.clone(), start);
        let edited = edit_closed_session_if_expected(
            &mut conn,
            session.id,
            &session.updated_at,
            START,
            "2026-09-05T12:00:02Z",
            2,
            "2026-09-05T12:00:02Z",
        )
        .unwrap();
        assert!(matches!(
            registry.undo(&mut conn, session.id, || start, END),
            Err(ShortUndoError::Changed)
        ));
        assert_eq!(get_session(&conn, session.id).unwrap(), edited);
    }
}
