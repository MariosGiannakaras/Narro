-- Existing rules continue indefinitely on the original schedule.
ALTER TABLE recurrence_rules ADD COLUMN end_local_date TEXT;
ALTER TABLE recurrence_rules ADD COLUMN max_occurrences INTEGER
    CHECK(max_occurrences IS NULL OR (max_occurrences > 0 AND end_local_date IS NULL));
ALTER TABLE recurrence_rules ADD COLUMN from_completion INTEGER NOT NULL DEFAULT 0
    CHECK(from_completion IN (0,1));
ALTER TABLE recurrence_rules ADD COLUMN resume_local_date TEXT;

-- One successor per actual Done, even after moving it or editing its time.
ALTER TABLE recurrence_occurrences ADD COLUMN completion_source TEXT;
CREATE UNIQUE INDEX recurrence_completion_identity_idx
    ON recurrence_occurrences(recurrence_rule_id, completion_source)
    WHERE completion_source IS NOT NULL;

CREATE TABLE recurrence_skips (
    rule_id TEXT NOT NULL REFERENCES recurrence_rules(id) ON DELETE CASCADE,
    local_date TEXT NOT NULL,
    local_time TEXT NOT NULL,
    PRIMARY KEY(rule_id, local_date, local_time)
);

-- Compacting a lane rewrites every rank and updated_at. Remember real
-- edits separately so completing Monday cannot disable Skip on Tuesday.
ALTER TABLE recurrence_occurrences ADD COLUMN edited INTEGER NOT NULL DEFAULT 0
    CHECK(edited IN (0,1));
UPDATE recurrence_occurrences SET edited=1 WHERE child_task_id IN
    (SELECT id FROM tasks WHERE updated_at<>created_at);
CREATE TRIGGER recurrence_protect_user_edits
AFTER UPDATE OF title, list_id, manual_lane, est_seconds, manual_time_adjustment_seconds,
    schedule_kind, scheduled_local_date, scheduled_local_time, schedule_timezone,
    auto_move_do_date, deadline_local_date, deadline_local_time, deadline_timezone,
    recurrence_rule_id, recurrence_parent_task_id, completed_at, archived_at
ON tasks WHEN OLD.recurrence_parent_task_id IS NOT NULL
BEGIN
    UPDATE recurrence_occurrences SET edited=1 WHERE child_task_id=NEW.id;
END;
