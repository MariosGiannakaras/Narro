//! Unsaved task titles shared across the main and Focus webviews.
use crate::domain::ids::{SubtaskId, TaskId};
use crate::error::{CommandError, CommandResult};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::hash::Hash;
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

pub struct TextDraftRegistry<K> {
    slots: Mutex<HashMap<K, TitleDraftSlot>>,
}

impl<K> Default for TextDraftRegistry<K> {
    fn default() -> Self {
        Self {
            slots: Mutex::new(HashMap::new()),
        }
    }
}

pub type TitleDraftRegistry = TextDraftRegistry<TaskId>;
pub type SubtaskDraftRegistry = TextDraftRegistry<(TaskId, Option<SubtaskId>)>;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum MetricField {
    Estimate,
    TimeTaken,
}

pub type MetricDraftRegistry = TextDraftRegistry<(TaskId, MetricField)>;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ScheduleField {
    Schedule,
    Recurrence,
}

pub type ScheduleDraftRegistry = TextDraftRegistry<(TaskId, ScheduleField)>;

fn stale() -> CommandError {
    CommandError::new(
        "TITLE_DRAFT_STALE",
        "The title draft changed in another editor.",
    )
}

impl<K: Eq + Hash + Copy> TextDraftRegistry<K> {
    #[cfg(test)]
    pub fn read(&self, id: K) -> CommandResult<TitleDraftSlot> {
        let slots = self.slots.lock().map_err(|_| stale())?;
        Ok(slots.get(&id).cloned().unwrap_or_default())
    }

    pub fn read_with<T>(
        &self,
        id: K,
        read_saved: impl FnOnce(TitleDraftSlot) -> CommandResult<T>,
    ) -> CommandResult<T> {
        let slots = self.slots.lock().map_err(|_| stale())?;
        read_saved(slots.get(&id).cloned().unwrap_or_default())
    }

    pub fn replace(
        &self,
        id: K,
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
        id: K,
        revision: Option<&str>,
        base: &str,
        title: &str,
        operation: impl FnOnce() -> CommandResult<T>,
    ) -> CommandResult<T> {
        self.commit_matching(
            id,
            revision,
            |draft| draft.base == base && draft.text.trim() == title.trim(),
            operation,
        )
    }

    pub fn commit_matching<T>(
        &self,
        id: K,
        revision: Option<&str>,
        matches: impl FnOnce(&TitleDraft) -> bool,
        operation: impl FnOnce() -> CommandResult<T>,
    ) -> CommandResult<T> {
        let mut slots = self.slots.lock().map_err(|_| stale())?;
        match slots.get(&id) {
            Some(slot) if slot.revision.as_deref() == revision => {
                if !slot.draft.as_ref().is_some_and(matches) {
                    return Err(stale());
                }
            }
            None if revision.is_none() => {}
            _ => return Err(stale()),
        }
        let result = operation()?;
        // Keep a tombstone: a delayed initial stage may not resurrect the draft.
        slots.insert(
            id,
            TitleDraftSlot {
                revision: Some(Uuid::new_v4().to_string()),
                draft: None,
            },
        );
        Ok(result)
    }

    pub fn delete_saved<T>(
        &self,
        id: K,
        operation: impl FnOnce() -> CommandResult<T>,
    ) -> CommandResult<T> {
        let mut slots = self.slots.lock().map_err(|_| stale())?;
        if slots.get(&id).is_some_and(|slot| slot.draft.is_some()) {
            return Err(stale());
        }
        let result = operation()?;
        slots.insert(
            id,
            TitleDraftSlot {
                revision: Some(Uuid::new_v4().to_string()),
                draft: None,
            },
        );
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
        TitleDraft {
            base: "Original".into(),
            text: text.into(),
        }
    }

    #[test]
    fn subtask_fields_are_independent_and_commit_or_delete_is_guarded() {
        let registry = SubtaskDraftRegistry::default();
        let task = TaskId::generate();
        let other_task = TaskId::generate();
        let child = SubtaskId::generate();
        let create = (task, None);
        let rename = (task, Some(child));
        let first = registry
            .replace(
                create,
                None,
                Some(TitleDraft {
                    base: String::new(),
                    text: "New".into(),
                }),
            )
            .unwrap();
        let edited = registry
            .replace(rename, None, Some(draft("Rename")))
            .unwrap();
        assert!(registry
            .read((other_task, Some(child)))
            .unwrap()
            .draft
            .is_none());
        assert!(registry
            .delete_saved(rename, || -> CommandResult<()> {
                panic!("active draft must not be deleted")
            })
            .is_err());
        assert!(registry
            .commit(create, None, "", "New", || -> CommandResult<()> {
                panic!("missing revision")
            })
            .is_err());
        registry
            .commit(create, first.revision.as_deref(), "", "New", || Ok(()))
            .unwrap();
        assert!(registry.read(create).unwrap().draft.is_none());
        assert_eq!(registry.read(rename).unwrap(), edited);
        let cleared = registry
            .replace(rename, edited.revision.as_deref(), None)
            .unwrap();
        registry.delete_saved(rename, || Ok(())).unwrap();
        assert!(registry
            .replace(rename, cleared.revision.as_deref(), Some(draft("Late")))
            .is_err());
    }

    #[test]
    fn exact_title_revision_guards_staging_and_commit() {
        let registry = TitleDraftRegistry::default();
        let a = TaskId::generate();
        let b = TaskId::generate();
        let first = registry.replace(a, None, Some(draft("Board"))).unwrap();
        assert_eq!(registry.read(a).unwrap(), first);
        assert!(registry.read(b).unwrap().draft.is_none());
        let next = registry
            .replace(a, first.revision.as_deref(), Some(draft("Focus")))
            .unwrap();
        assert!(registry
            .replace(a, first.revision.as_deref(), None)
            .is_err());
        assert!(registry
            .commit(
                a,
                first.revision.as_deref(),
                "Original",
                "Board",
                || -> CommandResult<()> { panic!("stale draft must not commit") }
            )
            .is_err());
        let failed: CommandResult<()> =
            registry.commit(a, next.revision.as_deref(), "Original", "Focus", || {
                Err(CommandError::new("TASK_EDIT_STALE", "title changed"))
            });
        assert!(failed.is_err());
        assert_eq!(registry.read(a).unwrap(), next);
        registry
            .commit(a, next.revision.as_deref(), "Original", "Focus", || Ok(()))
            .unwrap();
        assert!(registry.read(a).unwrap().draft.is_none());
        assert!(registry.replace(a, None, Some(draft("Late"))).is_err());
    }
}
