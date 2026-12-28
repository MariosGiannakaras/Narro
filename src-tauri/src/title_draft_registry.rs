//! Unsaved task titles shared across the main and Focus webviews.
use crate::domain::ids::TaskId;
use crate::error::{CommandError, CommandResult};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Mutex;
use uuid::Uuid;

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct TitleDraft {
    pub base: String,
    pub text: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct TitleDraftSlot {
    pub revision: Option<String>,
    pub draft: Option<TitleDraft>,
}

#[derive(Default)]
pub struct TitleDraftRegistry {
    slots: Mutex<HashMap<TaskId, TitleDraftSlot>>,
}

fn stale() -> CommandError {
    CommandError::new("TITLE_DRAFT_STALE", "The title draft changed in another editor.")
}

impl TitleDraftRegistry {
    #[cfg(test)]
    pub fn read(&self, id: TaskId) -> CommandResult<TitleDraftSlot> {
        let slots = self.slots.lock().map_err(|_| stale())?;
        Ok(slots.get(&id).cloned().unwrap_or_default())
    }

    pub fn read_with<T>(
        &self,
        id: TaskId,
        read_saved: impl FnOnce(TitleDraftSlot) -> CommandResult<T>,
    ) -> CommandResult<T> {
        let slots = self.slots.lock().map_err(|_| stale())?;
        read_saved(slots.get(&id).cloned().unwrap_or_default())
    }

    pub fn replace(
        &self,
        id: TaskId,
        revision: Option<&str>,
        draft: Option<TitleDraft>,
    ) -> CommandResult<TitleDraftSlot> {
        let mut slots = self.slots.lock().map_err(|_| stale())?;
        if slots.get(&id).and_then(|s| s.revision.as_deref()) != revision {
            return Err(stale());
        }
        let next = TitleDraftSlot {
            revision: Some(Uuid::new_v4().to_string()),
            draft,
        };
        slots.insert(id, next.clone());
        Ok(next)
    }

    pub fn commit<T>(
        &self,
        id: TaskId,
        revision: Option<&str>,
        base: &str,
        title: &str,
        operation: impl FnOnce() -> CommandResult<T>,
    ) -> CommandResult<T> {
        let mut slots = self.slots.lock().map_err(|_| stale())?;
        match slots.get(&id) {
            Some(slot) if slot.revision.as_deref() == revision => {
                if !slot.draft.as_ref().is_some_and(|d| d.base == base && d.text.trim() == title.trim()) {
                    return Err(stale());
                }
            }
            None if revision.is_none() => {}
            _ => return Err(stale()),
        }
        let result = operation()?;
        // Keep a tombstone: a delayed initial stage may not resurrect the draft.
        slots.insert(id, TitleDraftSlot {
            revision: Some(Uuid::new_v4().to_string()),
            draft: None,
        });
        Ok(result)
    }
}

#[tauri::command(rename_all = "camelCase")]
pub fn replace_title_draft(
    drafts: tauri::State<'_, TitleDraftRegistry>,
    task_id: String,
    expected_revision: Option<String>,
    draft: Option<TitleDraft>,
) -> CommandResult<TitleDraftSlot> {
    let id = TaskId::parse_str(&task_id)
        .map_err(|_| CommandError::invalid_argument("taskId", "must be a valid UUID"))?;
    drafts.replace(id, expected_revision.as_deref(), draft)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn draft(text: &str) -> TitleDraft {
        TitleDraft { base: "Original".into(), text: text.into() }
    }

    #[test]
    fn exact_title_revision_guards_staging_and_commit() {
        let registry = TitleDraftRegistry::default();
        let a = TaskId::generate();
        let b = TaskId::generate();
        let first = registry.replace(a, None, Some(draft("Board"))).unwrap();
        assert_eq!(registry.read(a).unwrap(), first);
        assert!(registry.read(b).unwrap().draft.is_none());
        let next = registry.replace(a, first.revision.as_deref(), Some(draft("Focus"))).unwrap();
        assert!(registry.replace(a, first.revision.as_deref(), None).is_err());
        assert!(registry.commit(a, first.revision.as_deref(), "Original", "Board",
            || -> CommandResult<()> { panic!("stale draft must not commit") }).is_err());
        let failed: CommandResult<()> = registry.commit(a, next.revision.as_deref(), "Original", "Focus",
            || Err(CommandError::new("TASK_EDIT_STALE", "title changed")));
        assert!(failed.is_err());
        assert_eq!(registry.read(a).unwrap(), next);
        registry.commit(a, next.revision.as_deref(), "Original", "Focus", || Ok(())).unwrap();
        assert!(registry.read(a).unwrap().draft.is_none());
        assert!(registry.replace(a, None, Some(draft("Late"))).is_err());
    }
}
