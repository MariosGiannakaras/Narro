-- P0a: keep signed adjustments as a separate, auditable balance chain.
-- Historical balances have no reliable event time. Retain them as undated.
-- Store before/after rather than a potentially overflowing i64 subtraction.
CREATE TABLE task_time_adjustments (
    id INTEGER PRIMARY KEY,
    task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    balance_before INTEGER NOT NULL,
    balance_after INTEGER NOT NULL,
    occurred_at TEXT,
    provenance TEXT NOT NULL CHECK (provenance IN ('legacy_balance', 'unattributed', 'manual', 'history_floor')),
    CHECK (balance_before <> balance_after),
    CHECK ((provenance IN ('legacy_balance', 'unattributed') AND occurred_at IS NULL)
        OR (provenance IN ('manual', 'history_floor') AND occurred_at IS NOT NULL))
);
CREATE INDEX task_time_adjustments_task_idx ON task_time_adjustments(task_id, id);
INSERT INTO task_time_adjustments (task_id, balance_before, balance_after, provenance)
SELECT id, 0, manual_time_adjustment_seconds, 'legacy_balance'
FROM tasks WHERE manual_time_adjustment_seconds <> 0;

-- All writes retain their balance changes, including imports and old
-- consumers. Explicit native editors annotate the corresponding row inside
-- the same transaction; an unknown timestamp is never invented.
CREATE TRIGGER task_time_adjustment_initial AFTER INSERT ON tasks
WHEN NEW.manual_time_adjustment_seconds <> 0
BEGIN
    INSERT INTO task_time_adjustments (task_id, balance_before, balance_after, provenance)
    VALUES (NEW.id, 0, NEW.manual_time_adjustment_seconds, 'unattributed');
END;

CREATE TRIGGER task_time_adjustment_changed AFTER UPDATE OF manual_time_adjustment_seconds ON tasks
WHEN OLD.manual_time_adjustment_seconds <> NEW.manual_time_adjustment_seconds
BEGIN
    INSERT INTO task_time_adjustments (task_id, balance_before, balance_after, provenance)
    VALUES (NEW.id, OLD.manual_time_adjustment_seconds, NEW.manual_time_adjustment_seconds, 'unattributed');
END;
