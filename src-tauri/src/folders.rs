//! One optional, non-owning level of Home folders. All writes compare the
//! observed revisions under the same immediate lock as the membership change.
use crate::domain::ids::ListId;
use crate::error::{CommandError, CommandResult};
use crate::home_snapshot::HomeListCard;
use crate::list_editor::{
    app_data_dir, cleanup_icon, command_error, icon_intent, open_database, read_owned_icon,
    validate_color, write_imported_icon, ListEditorError, ListEditorRequest, ListIconAssetPayload,
    ListIconSelection, ListIconUpload,
};
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::Path;
use uuid::Uuid;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HomeFolder {
    pub id: String,
    pub revision: String,
    pub title: String,
    pub color: Option<String>,
    pub icon_asset: Option<String>,
    pub icon_id: Option<String>,
    pub collapsed: bool,
    pub list_ids: Vec<ListId>,
    pub pending_count: u64,
}

pub(crate) fn project(
    conn: &Connection,
    cards: &[HomeListCard],
) -> rusqlite::Result<Vec<HomeFolder>> {
    let mut statement = conn.prepare(
        "SELECT id, revision, title, color, icon_asset, icon_id, collapsed
         FROM home_folders ORDER BY rowid",
    )?;
    let mut folders = statement
        .query_map([], |row| {
            Ok(HomeFolder {
                id: row.get(0)?,
                revision: row.get(1)?,
                title: row.get(2)?,
                color: row.get(3)?,
                icon_asset: row.get(4)?,
                icon_id: row.get(5)?,
                collapsed: row.get(6)?,
                list_ids: Vec::new(),
                pending_count: 0,
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    if folders.is_empty() {
        return Ok(folders);
    }
    let indices: HashMap<_, _> = folders
        .iter()
        .enumerate()
        .map(|(index, folder)| (folder.id.clone(), index))
        .collect();
    let mut links = conn.prepare("SELECT list_id, folder_id FROM home_folder_lists")?;
    let memberships = links
        .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?
        .collect::<rusqlite::Result<HashMap<_, _>>>()?;
    // Only active cards, in their original order, with the same actionable
    // pending counts as All Lists (no template, archived or completed tasks).
    for card in cards {
        if let Some(id) = memberships.get(&card.id.to_string()) {
            let index = indices.get(id).ok_or(rusqlite::Error::InvalidQuery)?;
            let folder = &mut folders[*index];
            folder.list_ids.push(card.id);
            folder.pending_count = folder
                .pending_count
                .checked_add(card.pending_count)
                .ok_or(rusqlite::Error::InvalidQuery)?;
        }
    }
    Ok(folders)
}

pub(crate) fn icon_asset(
    app_dir: &Path,
    id: ListId,
) -> Result<Option<ListIconAssetPayload>, ListEditorError> {
    let conn = open_database(app_dir)?;
    let relative: Option<String> = conn
        .query_row(
            "SELECT icon_asset FROM home_folders WHERE id=?1",
            [id.to_string()],
            |r| r.get(0),
        )
        .optional()
        .map_err(ListEditorError::OpenDatabase)?
        .ok_or(crate::persistence::lists::ListStoreError::NotFound(id))?;
    relative
        .as_deref()
        .map(|path| read_owned_icon(app_dir, path))
        .transpose()
}

#[derive(Clone, Debug, Deserialize)]
pub struct FolderRef {
    id: Uuid,
    revision: Uuid,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum FolderTarget {
    Root,
    Folder { folder: FolderRef },
}

#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum FolderChange {
    Create {
        request: ListEditorRequest,
    },
    Edit {
        folder: FolderRef,
        request: ListEditorRequest,
    },
    Collapse {
        folder: FolderRef,
        collapsed: bool,
    },
    Delete {
        folder: FolderRef,
    },
    Move {
        list: ListId,
        from: FolderTarget,
        to: FolderTarget,
    },
}

fn stale() -> CommandError {
    CommandError::new(
        "FOLDER_STALE",
        "The list or folder changed. Reload Home and try again.",
    )
}

fn db(error: rusqlite::Error) -> CommandError {
    CommandError::new(
        "FOLDER_WRITE_FAILED",
        format!("Folder storage failed: {error}"),
    )
}

fn current(
    conn: &Connection,
    expected: &FolderRef,
) -> CommandResult<(Option<String>, Option<String>)> {
    conn.query_row(
        "SELECT icon_asset, icon_id FROM home_folders WHERE id=?1 AND revision=?2",
        params![expected.id.to_string(), expected.revision.to_string()],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )
    .optional()
    .map_err(db)?
    .ok_or_else(stale)
}

fn check_target(conn: &Connection, target: &FolderTarget) -> CommandResult<Option<String>> {
    match target {
        FolderTarget::Root => Ok(None),
        FolderTarget::Folder { folder } => {
            current(conn, folder)?;
            Ok(Some(folder.id.to_string()))
        }
    }
}

fn move_list(
    conn: &Connection,
    list: ListId,
    from: FolderTarget,
    to: FolderTarget,
) -> CommandResult<()> {
    let id = list.to_string();
    let source = check_target(conn, &from)?;
    let destination = check_target(conn, &to)?;
    let actual: Option<String> = conn
        .query_row(
            "SELECT m.folder_id FROM lists l LEFT JOIN home_folder_lists m ON m.list_id=l.id
         WHERE l.id=?1 AND l.archived_at IS NULL",
            [&id],
            |r| r.get(0),
        )
        .optional()
        .map_err(db)?
        .ok_or_else(stale)?;
    if source != actual {
        return Err(stale());
    }
    if source == destination {
        return Ok(());
    }
    if let Some(folder) = &destination {
        conn.execute(
            "INSERT INTO home_folder_lists(list_id, folder_id) VALUES (?1, ?2)
            ON CONFLICT(list_id) DO UPDATE SET folder_id=excluded.folder_id",
            params![id, folder],
        )
        .map_err(db)?;
    } else {
        conn.execute("DELETE FROM home_folder_lists WHERE list_id=?1", [&id])
            .map_err(db)?;
    }
    for folder in [source, destination].into_iter().flatten() {
        conn.execute(
            "UPDATE home_folders SET revision=?1 WHERE id=?2",
            params![Uuid::new_v4().to_string(), folder],
        )
        .map_err(db)?;
    }
    Ok(())
}

pub(crate) fn apply(
    conn: &mut Connection,
    app_dir: &Path,
    change: FolderChange,
) -> CommandResult<()> {
    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(db)?;
    let mut imported = None;
    let mut retired = None;
    let result = (|| -> CommandResult<()> {
        let version = Uuid::new_v4().to_string();
        match change {
            FolderChange::Move { list, from, to } => move_list(&tx, list, from, to)?,
            FolderChange::Collapse { folder, collapsed } => {
                current(&tx, &folder)?;
                tx.execute(
                    "UPDATE home_folders SET collapsed=?1, revision=?2 WHERE id=?3",
                    params![collapsed, version, folder.id.to_string()],
                )
                .map_err(db)?;
            }
            FolderChange::Delete { folder } => {
                retired = current(&tx, &folder)?.0;
                tx.execute(
                    "DELETE FROM home_folders WHERE id=?1",
                    [folder.id.to_string()],
                )
                .map_err(db)?;
            }
            action => {
                let (existing, request) = match action {
                    FolderChange::Create { request } => (None, request),
                    FolderChange::Edit { folder, request } => (Some(folder), request),
                    _ => unreachable!(),
                };
                let title = request.title.trim();
                if title.is_empty() {
                    return Err(CommandError::invalid_argument(
                        "title",
                        "Enter a folder name.",
                    ));
                }
                validate_color(request.color.as_deref()).map_err(command_error)?;
                let (old_asset, old_icon) = existing
                    .as_ref()
                    .map(|f| current(&tx, f))
                    .transpose()?
                    .unwrap_or_default();
                let (asset, icon) = match icon_intent(&request).map_err(command_error)? {
                    Some(ListIconSelection::Letter) => (None, None),
                    Some(ListIconSelection::Builtin { id }) => (None, Some(id.clone())),
                    Some(ListIconSelection::Upload { filename, bytes }) => {
                        let upload = ListIconUpload {
                            filename: filename.clone(),
                            bytes: bytes.clone(),
                        };
                        imported =
                            Some(write_imported_icon(app_dir, &upload).map_err(command_error)?);
                        (imported.clone(), None)
                    }
                    _ => match request.icon_upload.as_ref() {
                        Some(upload) => {
                            imported =
                                Some(write_imported_icon(app_dir, upload).map_err(command_error)?);
                            (imported.clone(), None)
                        }
                        None => (old_asset.clone(), old_icon),
                    },
                };
                if old_asset != asset {
                    retired = old_asset;
                }
                if let Some(folder) = existing {
                    tx.execute(
                        "UPDATE home_folders SET title=?1, color=?2, icon_asset=?3,
                        icon_id=?4, revision=?5 WHERE id=?6",
                        params![
                            title,
                            request.color,
                            asset,
                            icon,
                            version,
                            folder.id.to_string()
                        ],
                    )
                    .map_err(db)?;
                } else {
                    tx.execute(
                        "INSERT INTO home_folders (title, color, icon_asset, icon_id, revision, id)
                        VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                        params![
                            title,
                            request.color,
                            asset,
                            icon,
                            version,
                            Uuid::new_v4().to_string()
                        ],
                    )
                    .map_err(db)?;
                }
            }
        }
        tx.commit().map_err(db)
    })();
    // Generated filenames are unique and never shared by a list and a folder.
    if let Some(path) = if result.is_ok() { retired } else { imported } {
        cleanup_icon(app_dir, &path);
    }
    result
}

#[tauri::command]
pub async fn mutate_home_folder(
    app_handle: tauri::AppHandle,
    change: FolderChange,
) -> CommandResult<()> {
    let app_dir = app_data_dir(&app_handle)?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut conn = open_database(&app_dir).map_err(command_error)?;
        apply(&mut conn, &app_dir, change)
    })
    .await
    .map_err(|e| CommandError::new("FOLDER_WRITE_FAILED", e.to_string()))?
}
