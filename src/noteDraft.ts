import type { NoteDocument } from "./listBoardApi";

type Version = string | null;
type Draft = { base: Version; document: NoteDocument; owner: symbol };

// A Focus host has one JS realm across Panel / Timer switches. Keep rich
// documents in memory only, never raw HTML or editor DOM references.
const drafts = new Map<string, Draft>();
const writes = new Set<string>();

export function beginNoteWrite(taskId: string): boolean {
  if (writes.has(taskId)) return false;
  writes.add(taskId);
  return true;
}

export function endNoteWrite(taskId: string) {
  writes.delete(taskId);
}

export function openNoteDraft(taskId: string, version: Version, saved: NoteDocument) {
  const prior = drafts.get(taskId);
  const owner = Symbol();
  let base = prior ? prior.base : version;
  let changed = false;
  let committed = false;
  const clearOwnDraft = () => {
    const current = drafts.get(taskId);
    if (current === prior || current?.owner === owner) drafts.delete(taskId);
  };
  return {
    document: prior?.document ?? saved,
    restored: Boolean(prior),
    conflict: base !== version,
    markChanged() { changed = true; committed = false; },
    acceptVersion() { base = version; changed = true; },
    detach(read: () => NoteDocument) {
      // Serialize once at the presentation boundary, even for long notes.
      if (changed && !committed) drafts.set(taskId, { base, owner, document: read() });
    },
    finish() {
      committed = true;
      clearOwnDraft();
    },
  };
}

type TitleEdit = { original: string; text: string };
const titleDrafts = new Map<string, TitleEdit>();

export function readTitleDraft(taskId: string, saved: string) {
  const draft = titleDrafts.get(taskId);
  if (!draft || draft.text === saved) return { text: saved, conflict: false };
  return { text: draft.text, conflict: draft.original !== saved };
}

export function editTitleDraft(taskId: string, saved: string, text: string) {
  if (text === saved) titleDrafts.delete(taskId);
  else titleDrafts.set(taskId, { original: saved, text });
}

export function finishTitleDraft(taskId: string, submitted: string) {
  if (titleDrafts.get(taskId)?.text === submitted) titleDrafts.delete(taskId);
}
