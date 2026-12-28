-- P0a: retain observed credited intervals separately from session totals.
-- Never fabricate an interval for a legacy session with unknown pauses.
CREATE TABLE session_history_origin (
    session_id TEXT PRIMARY KEY NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    original_source TEXT NOT NULL CHECK (original_source IN ('focus', 'manual', 'unknown')),
    legacy INTEGER NOT NULL CHECK (legacy IN (0, 1))
);
INSERT INTO session_history_origin (session_id, original_source, legacy)
SELECT id, CASE WHEN source = 'edit' THEN 'unknown' ELSE source END, 1 FROM sessions;
CREATE TRIGGER session_history_origin_insert AFTER INSERT ON sessions
BEGIN
    INSERT INTO session_history_origin (session_id, original_source, legacy)
    VALUES (NEW.id, CASE WHEN NEW.source = 'edit' THEN 'unknown' ELSE NEW.source END, 0);
END;

CREATE TABLE session_time_intervals (
    id INTEGER PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    started_at TEXT,
    ended_at TEXT,
    elapsed_ms INTEGER CHECK (elapsed_ms IS NULL OR elapsed_ms >= 0),
    credited_seconds INTEGER NOT NULL CHECK (credited_seconds >= 0),
    placement TEXT NOT NULL CHECK (placement IN ('observed', 'unallocated')),
    CHECK ((placement = 'observed' AND started_at IS NOT NULL AND ended_at IS NOT NULL
            AND elapsed_ms IS NOT NULL AND elapsed_ms > 0)
        OR (placement = 'unallocated' AND started_at IS NULL AND ended_at IS NULL)),
    CHECK (credited_seconds > 0 OR COALESCE(elapsed_ms, 0) > 0)
);
CREATE INDEX session_time_intervals_session_idx ON session_time_intervals(session_id, id);

-- The existing edit route replaces the historical interval rather than
-- silently retaining outdated runtime observations. The native edit route
-- may populate a new verified explicit interval in the same transaction.
CREATE TRIGGER session_time_intervals_invalidate_edit
AFTER UPDATE OF started_at, ended_at, duration_seconds, source ON sessions
WHEN NEW.source = 'edit'
BEGIN
    DELETE FROM session_time_intervals WHERE session_id = NEW.id;
END;
