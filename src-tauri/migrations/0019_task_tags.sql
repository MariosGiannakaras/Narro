CREATE TABLE tags (
    id TEXT NOT NULL PRIMARY KEY,
    name TEXT NOT NULL CHECK(length(name) > 0),
    name_key TEXT NOT NULL UNIQUE,
    color TEXT NOT NULL CHECK(length(color) = 7 AND substr(color,1,1) = '#'),
    emoji TEXT NOT NULL DEFAULT ''
);

CREATE TABLE task_tags (
    task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
    PRIMARY KEY(task_id, tag_id)
) WITHOUT ROWID;
CREATE INDEX task_tags_by_tag ON task_tags(tag_id, task_id);
