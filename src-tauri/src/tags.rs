//! Global tag identity, independent of title drafts, task ordering and session data.
use crate::error::{CommandError, CommandResult};
use crate::persistence::tasks::TaskStoreError;
use icu_normalizer::ComposingNormalizer;
use rusqlite::{params, Connection, OptionalExtension, Row, Transaction, TransactionBehavior};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Tag {
    // The empty ID is a creation intent. Existing IDs never fall back to name lookup.
    pub id: String,
    pub name: String,
    pub color: String,
    pub emoji: String,
}

fn row(r: &Row<'_>) -> rusqlite::Result<Tag> {
    Ok(Tag {
        id: r.get(0)?,
        name: r.get(1)?,
        color: r.get(2)?,
        emoji: r.get(3)?,
    })
}

fn normalize(tag: &Tag) -> Result<(Tag, String), TaskStoreError> {
    let mut tag = tag.clone();
    tag.name = tag.name.split_whitespace().collect::<Vec<_>>().join(" ");
    tag.emoji = tag.emoji.trim().to_owned();
    if tag.name.is_empty()
        || tag.name.starts_with('#')
        || tag.name.chars().any(char::is_control)
        || tag.color.len() != 7
        || !tag.color.starts_with('#')
        || !tag.color[1..].bytes().all(|b| b.is_ascii_hexdigit())
        || tag.emoji.chars().any(char::is_control)
        || tag.emoji.chars().count() > 32
    {
        return Err(TaskStoreError::Tag(
            "Use a name without a leading #, a color, and an optional emoji.",
        ));
    }
    // SQLite NOCASE is ASCII only. NFKC + lowercase + canonical sigma matches
    // the renderer for Greek accents, final sigma and decomposed input.
    let key = ComposingNormalizer::new_nfkc()
        .normalize(&tag.name)
        .to_lowercase()
        .replace('ς', "σ");
    Ok((tag, key))
}

pub(crate) fn for_task(conn: &Connection, task_id: &str) -> rusqlite::Result<Vec<Tag>> {
    let mut query = conn.prepare_cached(
        "SELECT t.id,t.name,t.color,t.emoji FROM tags t JOIN task_tags a ON a.tag_id=t.id
         WHERE a.task_id=?1 ORDER BY t.name_key,t.id",
    )?;
    let rows = query.query_map([task_id], row)?;
    rows.collect()
}

pub(crate) fn copy_links(tx: &Transaction<'_>, source: &str, target: &str) -> rusqlite::Result<()> {
    tx.execute(
        "INSERT INTO task_tags(task_id,tag_id) SELECT ?2,tag_id FROM task_tags WHERE task_id=?1",
        params![source, target],
    )?;
    Ok(())
}

fn existing(conn: &Connection, id: &str) -> rusqlite::Result<Option<Tag>> {
    conn.query_row(
        "SELECT id,name,color,emoji FROM tags WHERE id=?1",
        [id],
        row,
    )
    .optional()
}

// Run inside the task creation transaction so a stale ID rolls back rank shifts,
// created tags, and the task together. Concurrent creates converge on one ID.
pub(crate) fn attach(
    tx: &Transaction<'_>,
    task_id: &str,
    selection: &Tag,
) -> Result<(), TaskStoreError> {
    let id = if selection.id.is_empty() {
        let (tag, key) = normalize(selection)?;
        tx.execute(
            "INSERT INTO tags(id,name,name_key,color,emoji) VALUES(?1,?2,?3,?4,?5)
            ON CONFLICT(name_key) DO NOTHING",
            params![
                uuid::Uuid::new_v4().to_string(),
                tag.name,
                key,
                tag.color,
                tag.emoji
            ],
        )?;
        tx.query_row("SELECT id FROM tags WHERE name_key=?1", [&key], |r| {
            r.get::<_, String>(0)
        })?
    } else {
        existing(tx, &selection.id)?
            .ok_or(TaskStoreError::Tag(
                "This tag was deleted. Remove it and select another.",
            ))?
            .id
    };
    tx.execute(
        "INSERT INTO task_tags(task_id,tag_id) VALUES(?1,?2) ON CONFLICT DO NOTHING",
        params![task_id, id],
    )?;
    Ok(())
}

fn change_link(
    conn: &mut Connection,
    task: &str,
    list: &str,
    tag: &Tag,
    selected: bool,
) -> Result<Vec<Tag>, TaskStoreError> {
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let editable: bool = tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM tasks t JOIN lists l ON l.id=t.list_id
        WHERE t.id=?1 AND l.id=?2 AND t.archived_at IS NULL AND l.archived_at IS NULL)",
        params![task, list],
        |r| r.get(0),
    )?;
    if !editable {
        return Err(TaskStoreError::Tag(
            "The task or list changed. Reopen the task.",
        ));
    }
    if selected {
        attach(&tx, task, tag)?;
    } else {
        tx.execute(
            "DELETE FROM task_tags WHERE task_id=?1 AND tag_id=?2",
            params![task, tag.id],
        )?;
    }
    let linked = for_task(&tx, task)?;
    tx.commit()?;
    Ok(linked)
}

fn catalog(conn: &Connection) -> rusqlite::Result<Vec<Tag>> {
    let mut stmt = conn.prepare("SELECT id,name,color,emoji FROM tags ORDER BY name_key,id")?;
    let rows = stmt.query_map([], row)?;
    rows.collect()
}

fn edit(
    conn: &mut Connection,
    expected: &Tag,
    updated: Option<&Tag>,
) -> Result<Vec<Tag>, TaskStoreError> {
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    if existing(&tx, &expected.id)?.as_ref() != Some(expected) {
        return Err(TaskStoreError::Tag(
            "This tag changed. Reload the catalog before editing.",
        ));
    }
    if let Some(updated) = updated {
        if updated.id != expected.id {
            return Err(TaskStoreError::Tag("Tag identity changed."));
        }
        let (tag, key) = normalize(updated)?;
        let duplicate: bool = tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM tags WHERE name_key=?1 AND id<>?2)",
            params![key, tag.id],
            |r| r.get(0),
        )?;
        if duplicate {
            return Err(TaskStoreError::Tag("A tag with this name already exists."));
        }
        tx.execute(
            "UPDATE tags SET name=?2, name_key=?3, color=?4, emoji=?5 WHERE id=?1",
            params![tag.id, tag.name, key, tag.color, tag.emoji],
        )?;
    } else {
        tx.execute("DELETE FROM tags WHERE id=?1", [&expected.id])?;
    }
    let tags = catalog(&tx)?;
    tx.commit()?;
    Ok(tags)
}

fn failure(error: impl std::fmt::Display) -> CommandError {
    CommandError::new("TAG_FAILED", error.to_string())
}

#[tauri::command]
pub fn get_tag_catalog(app_handle: tauri::AppHandle) -> CommandResult<Vec<Tag>> {
    catalog(&crate::board_task_editor::app_database(&app_handle)?).map_err(failure)
}

#[tauri::command(rename_all = "camelCase")]
pub fn set_task_tag(
    app_handle: tauri::AppHandle,
    task_id: String,
    list_id: String,
    tag: Tag,
    selected: bool,
) -> CommandResult<Vec<Tag>> {
    change_link(
        &mut crate::board_task_editor::app_database(&app_handle)?,
        &task_id,
        &list_id,
        &tag,
        selected,
    )
    .map_err(failure)
}

#[tauri::command]
pub fn edit_tag_catalog(
    app_handle: tauri::AppHandle,
    expected: Tag,
    updated: Option<Tag>,
) -> CommandResult<Vec<Tag>> {
    edit(
        &mut crate::board_task_editor::app_database(&app_handle)?,
        &expected,
        updated.as_ref(),
    )
    .map_err(failure)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::{lists::NewListInput, model::PlanningLane, tasks::NewTaskInput};
    use crate::persistence::{
        lists::{create_list, duplicate_list},
        run_migrations,
        task_identity::duplicate_task,
        tasks::{create_task_at_top_with_tags, create_task_with_tags, get_task},
    };
    const NOW: &str = "2026-12-29T08:00:00Z";
    fn tag(name: &str) -> Tag {
        Tag {
            id: String::new(),
            name: name.into(),
            emoji: String::new(),
            color: "#234567".into(),
        }
    }
    fn fixture() -> (Connection, NewTaskInput) {
        let mut conn = Connection::open_in_memory().unwrap();
        run_migrations(&mut conn).unwrap();
        let list = create_list(
            &mut conn,
            NewListInput {
                title: "Work".into(),
                icon_asset: None,
                color: None,
            },
            NOW,
        )
        .unwrap();
        (
            conn,
            NewTaskInput {
                list_id: list.id,
                title: "Call".into(),
                manual_lane: PlanningLane::Today,
                est_seconds: None,
            },
        )
    }
    #[test]
    fn normalized_links_survive_both_copies_and_deleting_tag_preserves_tasks() {
        let (mut conn, input) = fixture();
        let a = create_task_with_tags(
            &mut conn,
            input,
            NOW,
            &[tag("  Δρόμος  "), tag("ΔΡΌΜΟΣ"), tag("Δρόμοσ")],
        )
        .unwrap();
        let tags = for_task(&conn, &a.id.to_string()).unwrap();
        assert_eq!(tags.len(), 1);
        let b = duplicate_task(&mut conn, a.id, NOW).unwrap();
        assert_eq!(for_task(&conn, &b.id.to_string()).unwrap(), tags);
        let dest = duplicate_list(&mut conn, a.list_id, None, NOW).unwrap();
        let linked: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM task_tags a JOIN tasks t ON t.id=a.task_id
            WHERE t.list_id=?1 AND a.tag_id=?2",
                params![dest.id.to_string(), tags[0].id],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(linked, 2);
        let renamed = Tag {
            name: "Νέο".into(),
            color: "#123456".into(),
            ..tags[0].clone()
        };
        edit(&mut conn, &tags[0], Some(&renamed)).unwrap();
        assert!(edit(&mut conn, &tags[0], None).is_err());
        assert_eq!(
            for_task(&conn, &b.id.to_string()).unwrap(),
            vec![renamed.clone()]
        );
        edit(&mut conn, &renamed, None).unwrap();
        assert!(for_task(&conn, &b.id.to_string()).unwrap().is_empty());
        assert_eq!(get_task(&conn, a.id).unwrap(), a);
    }
    #[test]
    fn stale_id_rolls_back_top_insert_rank_and_new_catalog_entries() {
        let (mut conn, input) = fixture();
        let a = create_task_with_tags(&mut conn, input.clone(), NOW, &[]).unwrap();
        let stale = Tag {
            id: "deleted".into(),
            ..tag("Old")
        };
        assert!(
            create_task_at_top_with_tags(&mut conn, input, NOW, &[tag("Other"), stale]).is_err()
        );
        assert!(catalog(&conn).unwrap().is_empty());
        assert_eq!(get_task(&conn, a.id).unwrap(), a);
        assert!(change_link(&mut conn, &a.id.to_string(), "wrong", &tag("Other"), true).is_err());
        let attached = change_link(
            &mut conn,
            &a.id.to_string(),
            &a.list_id.to_string(),
            &tag("Other"),
            true,
        )
        .unwrap();
        let detached = change_link(
            &mut conn,
            &a.id.to_string(),
            &a.list_id.to_string(),
            &attached[0],
            false,
        )
        .unwrap();
        assert!(detached.is_empty());
        assert_eq!(catalog(&conn).unwrap(), attached);
    }
}
