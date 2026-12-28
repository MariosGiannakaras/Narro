-- Existing schedules keep their effective positions. Never rewrite saved lane/rank.
ALTER TABLE tasks ADD COLUMN auto_move_do_date INTEGER NOT NULL DEFAULT 1
    CHECK (auto_move_do_date IN (0, 1));
