-- Calendar reservations reference one task and never rewrite its schedule,
-- manual lane, estimate, or work ledger. Endpoints represent [start,end).
CREATE TABLE calendar_week (
    id INTEGER PRIMARY KEY CHECK(id=1),
    starts_on INTEGER NOT NULL CHECK(starts_on BETWEEN 0 AND 6)
);
INSERT INTO calendar_week VALUES(1,1);

CREATE TABLE calendar_blocks (
    id TEXT NOT NULL PRIMARY KEY,
    task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    start_ms INTEGER NOT NULL,
    end_ms INTEGER NOT NULL,
    CHECK (end_ms - start_ms BETWEEN 60000 AND 86400000),
    CHECK ((end_ms - start_ms) % 60000 = 0)
);
CREATE INDEX calendar_blocks_by_task ON calendar_blocks(task_id);
CREATE INDEX calendar_blocks_by_start ON calendar_blocks(start_ms,end_ms);

-- Both overlap confirmation and Undo must see the same reservations, including
-- other lists. Also invalidate when a linked task changes outside Calendar.
CREATE TABLE calendar_revision (
    id INTEGER PRIMARY KEY CHECK(id=1),
    version INTEGER NOT NULL
);
INSERT INTO calendar_revision VALUES(1,0);

CREATE TABLE calendar_undo (
    id INTEGER PRIMARY KEY CHECK(id=1),
    token TEXT NOT NULL,
    version TEXT NOT NULL,
    task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    task_updated_at TEXT NOT NULL,
    block_id TEXT NOT NULL,
    previous_start_ms INTEGER,
    previous_end_ms INTEGER,
    CHECK ((previous_start_ms IS NULL) = (previous_end_ms IS NULL))
);

CREATE TRIGGER calendar_after_insert AFTER INSERT ON calendar_blocks
BEGIN UPDATE calendar_revision SET version=version+1; END;
CREATE TRIGGER calendar_after_update AFTER UPDATE ON calendar_blocks
BEGIN UPDATE calendar_revision SET version=version+1; END;
CREATE TRIGGER calendar_after_delete AFTER DELETE ON calendar_blocks
BEGIN UPDATE calendar_revision SET version=version+1; END;
CREATE TRIGGER calendar_after_task_update AFTER UPDATE ON tasks
WHEN EXISTS(SELECT 1 FROM calendar_blocks WHERE task_id=NEW.id)
    OR EXISTS(SELECT 1 FROM calendar_undo WHERE task_id=NEW.id)
BEGIN UPDATE calendar_revision SET version=version+1; END;
CREATE TRIGGER calendar_after_list_archive AFTER UPDATE OF archived_at ON lists
WHEN NEW.archived_at IS NOT OLD.archived_at
BEGIN UPDATE calendar_revision SET version=version+1; END;
