-- Only the task identity and classification are owned by Matrix.
CREATE TABLE matrix_priority (
    task_id TEXT NOT NULL PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE,
    priority TEXT NOT NULL CHECK(priority IN ('asap','later','week','backlog'))
);
CREATE TABLE matrix_revision (
    id INTEGER PRIMARY KEY CHECK(id=1),
    version INTEGER NOT NULL
);
INSERT INTO matrix_revision VALUES(1,0);
CREATE TABLE matrix_undo (
    id INTEGER PRIMARY KEY CHECK(id=1),
    token TEXT NOT NULL,
    version TEXT NOT NULL,
    positions TEXT NOT NULL
);

-- A review is an optimistic snapshot of full buckets, including hidden rows.
CREATE TRIGGER matrix_task_insert AFTER INSERT ON tasks
BEGIN UPDATE matrix_revision SET version=version+1; END;
CREATE TRIGGER matrix_task_update AFTER UPDATE ON tasks
BEGIN UPDATE matrix_revision SET version=version+1; END;
CREATE TRIGGER matrix_task_delete AFTER DELETE ON tasks
BEGIN UPDATE matrix_revision SET version=version+1; END;
CREATE TRIGGER matrix_priority_insert AFTER INSERT ON matrix_priority
BEGIN UPDATE matrix_revision SET version=version+1; END;
CREATE TRIGGER matrix_priority_update AFTER UPDATE ON matrix_priority
BEGIN UPDATE matrix_revision SET version=version+1; END;
CREATE TRIGGER matrix_priority_delete AFTER DELETE ON matrix_priority
BEGIN UPDATE matrix_revision SET version=version+1; END;
CREATE TRIGGER matrix_list_update AFTER UPDATE OF archived_at,sort_rank ON lists
BEGIN UPDATE matrix_revision SET version=version+1; END;

-- An explicit change of manual destination supersedes prior classification.
-- Matrix writes the new priority in the same transaction, after lane changes.
CREATE TRIGGER matrix_reassign AFTER UPDATE OF manual_lane,list_id ON tasks
WHEN NEW.manual_lane<>OLD.manual_lane OR NEW.list_id<>OLD.list_id
BEGIN DELETE FROM matrix_priority WHERE task_id=NEW.id; END;
