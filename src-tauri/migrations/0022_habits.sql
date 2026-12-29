-- Rules and day/slot progress are independent of queue membership. Keep the
-- original target and display data for history even after a rule is retired.
CREATE TABLE habits (
    id TEXT NOT NULL PRIMARY KEY,
    list_id TEXT NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
    name TEXT NOT NULL CHECK (length(trim(name)) > 0),
    config TEXT NOT NULL,
    paused INTEGER NOT NULL DEFAULT 0 CHECK (paused IN (0,1)),
    deleted INTEGER NOT NULL DEFAULT 0 CHECK (deleted IN (0,1)),
    version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
    next_day TEXT NOT NULL
);
CREATE INDEX habits_by_list ON habits(list_id, deleted, paused, next_day);

CREATE TABLE habit_periods (
    habit_id TEXT NOT NULL REFERENCES habits(id) ON DELETE CASCADE,
    day TEXT NOT NULL,
    slot TEXT NOT NULL,
    timezone TEXT NOT NULL,
    name TEXT NOT NULL,
    label TEXT NOT NULL,
    unit TEXT NOT NULL CHECK (unit IN ('count','seconds')),
    target INTEGER NOT NULL CHECK (target > 0),
    timer INTEGER NOT NULL CHECK (timer IN (0,1)),
    in_focus INTEGER NOT NULL CHECK (in_focus IN (0,1)),
    on_calendar INTEGER NOT NULL CHECK (on_calendar IN (0,1)),
    task_id TEXT UNIQUE REFERENCES tasks(id) ON DELETE SET NULL,
    checked INTEGER NOT NULL DEFAULT 0 CHECK (checked BETWEEN 0 AND target),
    revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
    PRIMARY KEY (habit_id, day, slot)
);
CREATE INDEX habit_periods_by_date ON habit_periods(day, slot, habit_id);
-- Only the current period participates in automatic selection. An active
-- session remains addressable while a rule is paused or a day rolls over.
CREATE VIEW habit_focus_state AS
SELECT p.task_id, h.list_id, p.day, p.slot, p.timezone, p.in_focus,
       (h.paused=0 AND h.deleted=0 AND p.timer=1 AND p.checked<p.target
        AND (p.unit='count' OR COALESCE((
            SELECT SUM(s.duration_seconds) FROM sessions s
            WHERE s.task_id=p.task_id AND s.kind='work'
        ),0)<p.target)) AS available
FROM habit_periods p JOIN habits h ON h.id=p.habit_id
WHERE p.task_id IS NOT NULL;
