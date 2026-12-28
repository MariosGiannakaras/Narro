-- A post-completion break belongs to the list, without reopening the task.
ALTER TABLE sessions ADD COLUMN break_list_id TEXT REFERENCES lists(id) ON DELETE SET NULL
    CHECK (break_list_id IS NULL OR (kind = 'break' AND task_id IS NULL));
