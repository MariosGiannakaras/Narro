-- Task IDs already identify individual occurrences. A rule survives a missing
-- anchor, with no pending instant. A change to one anchor invalidates only its owners.
CREATE TABLE task_alert_rules (
    task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    rule TEXT NOT NULL,
    basis TEXT NOT NULL CHECK(basis IN ('absolute','do_date','deadline')),
    position INTEGER NOT NULL,
    next_ms INTEGER,
    fired INTEGER NOT NULL DEFAULT 0 CHECK(fired IN (0,1)),
    PRIMARY KEY(task_id,rule)
);
CREATE INDEX task_alert_pending ON task_alert_rules(fired,task_id);
-- One durable receipt per real instant, shared by explicit, legacy and preference sources.
CREATE TABLE task_alert_events (
    task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    due_ms INTEGER NOT NULL,
    token TEXT NOT NULL UNIQUE DEFAULT (lower(hex(randomblob(16)))),
    visible INTEGER NOT NULL DEFAULT 1,
    retry INTEGER NOT NULL DEFAULT 1,
    snooze_ms INTEGER,
    PRIMARY KEY(task_id,due_ms)
);
CREATE INDEX task_alert_retry ON task_alert_events(retry,due_ms);
CREATE INDEX task_alert_snooze ON task_alert_events(snooze_ms) WHERE snooze_ms IS NOT NULL;
CREATE TABLE task_alert_owners (
    task_id TEXT NOT NULL,
    due_ms INTEGER NOT NULL,
    owner TEXT NOT NULL,
    basis TEXT NOT NULL,
    PRIMARY KEY(task_id,due_ms,owner),
    FOREIGN KEY(task_id,due_ms) REFERENCES task_alert_events(task_id,due_ms) ON DELETE CASCADE
);
CREATE TRIGGER alert_last_owner AFTER DELETE ON task_alert_owners
BEGIN
    UPDATE task_alert_events SET token=lower(hex(randomblob(16)))
      WHERE task_id=OLD.task_id AND due_ms=OLD.due_ms;
    UPDATE task_alert_events SET visible=0,retry=0,snooze_ms=NULL
      WHERE task_id=OLD.task_id AND due_ms=OLD.due_ms AND NOT EXISTS (
        SELECT 1 FROM task_alert_owners WHERE task_id=OLD.task_id AND due_ms=OLD.due_ms
      );
END;
CREATE TRIGGER alert_rule_removed AFTER DELETE ON task_alert_rules
BEGIN
    DELETE FROM task_alert_owners WHERE task_id=OLD.task_id AND owner=OLD.rule;
END;
CREATE TABLE task_alert_cancelled_preference (
    task_id TEXT PRIMARY KEY NOT NULL REFERENCES tasks(id) ON DELETE CASCADE
);
CREATE TRIGGER alert_do_changed AFTER UPDATE OF scheduled_local_date,scheduled_local_time,schedule_timezone ON tasks
WHEN OLD.scheduled_local_date IS NOT NEW.scheduled_local_date OR OLD.scheduled_local_time IS NOT NEW.scheduled_local_time
     OR OLD.schedule_timezone IS NOT NEW.schedule_timezone
BEGIN
    DELETE FROM task_alert_owners WHERE task_id=NEW.id AND basis='do_date';
    UPDATE task_alert_rules SET next_ms=NULL,fired=0 WHERE task_id=NEW.id AND basis='do_date';
    DELETE FROM schedule_preference_reminder_effects WHERE task_id=NEW.id;
    DELETE FROM task_alert_cancelled_preference WHERE task_id=NEW.id;
END;
CREATE TRIGGER alert_deadline_changed AFTER UPDATE OF deadline_local_date,deadline_local_time,deadline_timezone ON tasks
WHEN OLD.deadline_local_date IS NOT NEW.deadline_local_date OR OLD.deadline_local_time IS NOT NEW.deadline_local_time
     OR OLD.deadline_timezone IS NOT NEW.deadline_timezone
BEGIN
    DELETE FROM task_alert_owners WHERE task_id=NEW.id AND basis='deadline';
    UPDATE task_alert_rules SET next_ms=NULL,fired=0 WHERE task_id=NEW.id AND basis='deadline';
END;
CREATE TRIGGER alert_occurrence_completed AFTER UPDATE OF completed_at ON tasks
WHEN NEW.completed_at IS NOT NULL AND OLD.completed_at IS NULL
BEGIN
    DELETE FROM task_alert_owners WHERE task_id=NEW.id;
    DELETE FROM task_alert_rules WHERE task_id=NEW.id;
    UPDATE reminders SET dismissed_at=NEW.completed_at, updated_at=NEW.completed_at
        WHERE task_id=NEW.id AND fired_at IS NULL AND dismissed_at IS NULL;
    INSERT OR IGNORE INTO task_alert_cancelled_preference(task_id) SELECT NEW.id
        WHERE NEW.schedule_kind='local_datetime';
END;
