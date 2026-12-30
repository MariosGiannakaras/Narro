-- Preserve the original observed allocation function across fractional splits.
-- Existing intervals retain their own bounds and credit as their default basis.
ALTER TABLE session_time_intervals ADD COLUMN allocation_start_at TEXT;
ALTER TABLE session_time_intervals ADD COLUMN allocation_end_at TEXT;
ALTER TABLE session_time_intervals ADD COLUMN allocation_seconds INTEGER
    CHECK (
        (allocation_start_at IS NULL AND allocation_end_at IS NULL AND allocation_seconds IS NULL)
        OR (placement = 'observed' AND allocation_start_at IS NOT NULL
            AND allocation_end_at IS NOT NULL AND allocation_seconds IS NOT NULL
            AND allocation_seconds >= credited_seconds)
    );
