-- P0a: original planning estimate, independent of revised EST.
-- Never infer an original value from existing task estimates.
CREATE TABLE task_estimate_origin (
    task_id TEXT PRIMARY KEY NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    original_est_seconds INTEGER CHECK (original_est_seconds BETWEEN 1 AND 4294967295),
    state TEXT NOT NULL CHECK (state IN ('legacy_unknown', 'pending', 'known', 'unestimated')),
    CHECK ((state = 'known' AND original_est_seconds IS NOT NULL)
        OR (state <> 'known' AND original_est_seconds IS NULL))
);
INSERT INTO task_estimate_origin (task_id, state)
SELECT id, 'legacy_unknown' FROM tasks;

CREATE TRIGGER task_estimate_origin_insert AFTER INSERT ON tasks
BEGIN
    INSERT INTO task_estimate_origin (task_id, original_est_seconds, state)
    VALUES (NEW.id,
        CASE WHEN NEW.completed_at IS NULL THEN NEW.est_seconds ELSE NULL END,
        CASE WHEN NEW.completed_at IS NOT NULL THEN 'legacy_unknown'
             WHEN NEW.est_seconds IS NOT NULL THEN 'known' ELSE 'pending' END);
END;

CREATE TRIGGER task_estimate_origin_first_estimate AFTER UPDATE OF est_seconds ON tasks
WHEN NEW.est_seconds IS NOT NULL AND NEW.completed_at IS NULL
BEGIN
    UPDATE task_estimate_origin
    SET original_est_seconds = NEW.est_seconds, state = 'known'
    WHERE task_id = NEW.id AND state = 'pending';
END;

-- Even zero-credit starts end the initial planning window.
CREATE TRIGGER task_estimate_origin_first_work AFTER INSERT ON sessions
WHEN NEW.kind = 'work' AND NEW.task_id IS NOT NULL
BEGIN
    UPDATE task_estimate_origin SET state = 'unestimated'
    WHERE task_id = NEW.task_id AND state = 'pending';
END;

CREATE TRIGGER task_estimate_origin_completion AFTER UPDATE OF completed_at ON tasks
WHEN NEW.completed_at IS NOT NULL
BEGIN
    UPDATE task_estimate_origin SET state = 'unestimated'
    WHERE task_id = NEW.id AND state = 'pending';
END;
