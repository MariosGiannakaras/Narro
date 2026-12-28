-- A deadline is independent of the existing Do Date and never owns manual_lane.
ALTER TABLE tasks ADD COLUMN deadline_local_date TEXT;
ALTER TABLE tasks ADD COLUMN deadline_local_time TEXT;
ALTER TABLE tasks ADD COLUMN deadline_timezone TEXT
    CHECK (
        (deadline_local_time IS NULL AND deadline_timezone IS NULL)
        OR (deadline_local_date IS NOT NULL AND deadline_local_time IS NOT NULL
            AND deadline_timezone IS NOT NULL AND length(deadline_timezone) > 0)
    );
