-- Folders are optional presentation groups, never owners of tasks or lists.
CREATE TABLE home_folders (
    id TEXT NOT NULL PRIMARY KEY,
    revision TEXT NOT NULL,
    title TEXT NOT NULL CHECK (length(trim(title)) > 0),
    color TEXT,
    icon_asset TEXT,
    icon_id TEXT,
    collapsed INTEGER NOT NULL DEFAULT 0 CHECK (collapsed IN (0,1)),
    CHECK (icon_asset IS NULL OR icon_id IS NULL)
);

-- A list can belong to at most one folder. Removing either endpoint deletes
-- just its membership. Existing list order remains authoritative everywhere.
CREATE TABLE home_folder_lists (
    list_id TEXT NOT NULL PRIMARY KEY REFERENCES lists(id) ON DELETE CASCADE,
    folder_id TEXT NOT NULL REFERENCES home_folders(id) ON DELETE CASCADE
);
CREATE INDEX home_folder_membership ON home_folder_lists(folder_id);
