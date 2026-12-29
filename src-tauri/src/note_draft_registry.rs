//! Unsaved rich-note drafts shared by the main and Focus webviews.
//! This is process memory only. Saving a draft is not a task-note mutation.
use crate::domain::ids::TaskId;
use crate::domain::notes::NoteDocument;
use crate::error::{CommandError, CommandResult};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::{Mutex, MutexGuard};
use uuid::Uuid;

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NoteDraft {
    pub base: Option<String>,
    pub document: NoteDocument,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteDraftSlot {
    pub revision: Option<String>,
    pub draft: Option<NoteDraft>,
}

#[derive(Default)]
pub struct NoteDraftRegistry {
    slots: Mutex<HashMap<TaskId, NoteDraftSlot>>,
}

fn stale() -> CommandError {
    CommandError::new(
        "NOTE_DRAFT_STALE",
        "The draft changed in another editor. Reopen notes to review your draft.",
    )
}

impl NoteDraftRegistry {
    fn lock(&self) -> CommandResult<MutexGuard<'_, HashMap<TaskId, NoteDraftSlot>>> {
        self.slots.lock().map_err(|_| {
            CommandError::new("NOTE_DRAFT_FAILED", "Could not access shared note drafts.")
        })
    }

    #[cfg(test)]
    pub fn read(&self, task_id: TaskId) -> CommandResult<NoteDraftSlot> {
        Ok(self.lock()?.get(&task_id).cloned().unwrap_or_default())
    }

    pub fn read_with<T>(
        &self,
        task_id: TaskId,
        read_saved: impl FnOnce(NoteDraftSlot) -> CommandResult<T>,
    ) -> CommandResult<T> {
        let slots = self.lock()?;
        read_saved(slots.get(&task_id).cloned().unwrap_or_default())
    }

    pub fn replace(
        &self,
        task_id: TaskId,
        expected_revision: Option<&str>,
        draft: Option<NoteDraft>,
    ) -> CommandResult<NoteDraftSlot> {
        if let Some(value) = &draft {
            crate::persistence::notes::validate_note_document(&value.document)
                .map_err(|_| CommandError::invalid_argument("document", "invalid note draft"))?;
        }
        let mut slots = self.lock()?;
        let current = slots.get(&task_id);
        if current.and_then(|slot| slot.revision.as_deref()) != expected_revision {
            return Err(stale());
        }
        let next = NoteDraftSlot {
            revision: Some(Uuid::new_v4().to_string()),
            draft,
        };
        // Keep the empty slot's revision: a delayed initial write must not
        // succeed after a different editor has created and cleared a draft.
        slots.insert(task_id, next.clone());
        Ok(next)
    }

    pub fn commit<T>(
        &self,
        task_id: TaskId,
        expected_revision: Option<&str>,
        expected_note_version: Option<&str>,
        document: &NoteDocument,
        operation: impl FnOnce() -> CommandResult<T>,
    ) -> CommandResult<T> {
        let mut slots = self.lock()?;
        if let Some(slot) = slots.get(&task_id) {
            if slot.revision.as_deref() != expected_revision {
                return Err(stale());
            }
            if let Some(draft) = &slot.draft {
                if draft.base.as_deref() != expected_note_version || &draft.document != document {
                    return Err(stale());
                }
            } else if expected_revision.is_some() {
                return Err(stale());
            }
        } else if expected_revision.is_some() {
            return Err(stale());
        }
        // Keep draft ownership until the durable version-checked mutation
        // succeeds. Failure leaves the exact draft available for recovery.
        let result = operation()?;
        slots.insert(
            task_id,
            NoteDraftSlot {
                revision: Some(Uuid::new_v4().to_string()),
                draft: None,
            },
        );
        Ok(result)
    }

    pub fn delete_saved<T>(
        &self,
        task_id: TaskId,
        operation: impl FnOnce() -> CommandResult<T>,
    ) -> CommandResult<T> {
        let mut slots = self.lock()?;
        if slots.get(&task_id).is_some_and(|slot| slot.draft.is_some()) {
            return Err(stale());
        }
        let result = operation()?;
        slots.insert(
            task_id,
            NoteDraftSlot {
                revision: Some(Uuid::new_v4().to_string()),
                draft: None,
            },
        );
        Ok(result)
    }
}

#[tauri::command(rename_all = "camelCase")]
pub fn replace_note_draft(
    registry: tauri::State<'_, NoteDraftRegistry>,
    task_id: String,
    expected_revision: Option<String>,
    draft: Option<NoteDraft>,
) -> CommandResult<NoteDraftSlot> {
    let task_id = TaskId::parse_str(&task_id)
        .map_err(|_| CommandError::invalid_argument("taskId", "must be a valid UUID"))?;
    registry.replace(task_id, expected_revision.as_deref(), draft)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::notes::{NoteBlock, NoteTextRun};

    fn draft(text: &str, base: Option<&str>) -> NoteDraft {
        NoteDraft {
            base: base.map(str::to_owned),
            document: NoteDocument {
                blocks: vec![NoteBlock::Paragraph {
                    runs: vec![NoteTextRun {
                        text: text.into(),
                        bold: true,
                        italic: false,
                        strikethrough: false,
                        link: None,
                    }],
                }],
            },
        }
    }

    #[test]
    fn shared_read_is_task_scoped_and_stale_owner_cannot_replace_or_clear() {
        let registry = NoteDraftRegistry::default();
        let a = TaskId::generate();
        let b = TaskId::generate();
        let first = registry
            .replace(a, None, Some(draft("Board", None)))
            .unwrap();
        assert_eq!(registry.read(a).unwrap(), first);
        assert_eq!(registry.read(b).unwrap(), NoteDraftSlot::default());
        let next = registry
            .replace(a, first.revision.as_deref(), Some(draft("Focus", None)))
            .unwrap();
        assert_eq!(
            registry
                .replace(a, first.revision.as_deref(), None)
                .unwrap_err()
                .code,
            "NOTE_DRAFT_STALE"
        );
        assert_eq!(registry.read(a).unwrap(), next);
        let cleared = registry.replace(a, next.revision.as_deref(), None).unwrap();
        assert!(cleared.draft.is_none());
        assert_eq!(
            registry
                .replace(a, None, Some(draft("Late", None)))
                .unwrap_err()
                .code,
            "NOTE_DRAFT_STALE"
        );
    }

    #[test]
    fn failed_commit_preserves_draft_and_success_retires_only_exact_revision() {
        let registry = NoteDraftRegistry::default();
        let task = TaskId::generate();
        let value = draft("unsaved", Some("v1"));
        let slot = registry.replace(task, None, Some(value.clone())).unwrap();
        let result: CommandResult<()> = registry.commit(
            task,
            slot.revision.as_deref(),
            Some("v1"),
            &value.document,
            || Err(CommandError::new("NOTE_STALE", "changed")),
        );
        assert_eq!(result.unwrap_err().code, "NOTE_STALE");
        assert_eq!(registry.read(task).unwrap(), slot);
        let newer = registry
            .replace(
                task,
                slot.revision.as_deref(),
                Some(draft("newer", Some("v1"))),
            )
            .unwrap();
        assert_eq!(
            registry
                .commit(
                    task,
                    slot.revision.as_deref(),
                    Some("v1"),
                    &value.document,
                    || -> CommandResult<()> { panic!("stale draft must not reach persistence") },
                )
                .unwrap_err()
                .code,
            "NOTE_DRAFT_STALE"
        );
        let newer_value = newer.draft.as_ref().unwrap();
        assert_eq!(
            registry
                .delete_saved(task, || -> CommandResult<()> {
                    panic!("draft must be retained")
                })
                .unwrap_err()
                .code,
            "NOTE_DRAFT_STALE"
        );
        assert_eq!(
            registry
                .commit(
                    task,
                    newer.revision.as_deref(),
                    Some("v1"),
                    &newer_value.document,
                    || Ok(42),
                )
                .unwrap(),
            42
        );
        assert!(registry.read(task).unwrap().draft.is_none());
        assert_ne!(registry.read(task).unwrap().revision, newer.revision);
    }
}
