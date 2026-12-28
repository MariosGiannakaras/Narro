import type { NoteDocument, SharedNoteDraft, SharedNoteDraftSlot } from "./listBoardApi";

type Version = string | null;
type Draft = { base: Version; document: NoteDocument; owner: number };

// A Focus host has one JS realm across Panel / Timer switches. Keep rich
// documents in memory only, never raw HTML or editor DOM references.
const drafts = new Map<string, Draft>();
const latestOwners = new Map<string, number>();
let nextOwner = 0;
const writes = new Set<string>();

export function beginNoteWrite(taskId: string): boolean {
  if (writes.has(taskId)) return false;
  writes.add(taskId);
  return true;
}

export function endNoteWrite(taskId: string) {
  writes.delete(taskId);
}

function sameDraft(a: SharedNoteDraft, b: SharedNoteDraft): boolean {
  // Native serde omits null links and false flags; compare the rich document
  // semantically rather than treating those equivalent representations as edits.
  const normalize = (value: SharedNoteDraft) => JSON.stringify(value.document, (key, field) => {
    if ((key === "link" && field === null)
      || (["bold", "italic", "strikethrough"].includes(key) && field === false)) return undefined;
    if (field && typeof field === "object" && !Array.isArray(field)) {
      return Object.fromEntries(Object.keys(field).sort().map(name => [name, field[name]]));
    }
    return field;
  });
  return a.base === b.base && normalize(a) === normalize(b);
}

export function openNoteDraft(taskId: string, version: Version, saved: NoteDocument, shared?: SharedNoteDraftSlot) {
  const prior = drafts.get(taskId);
  const remote = shared?.draft;
  const initial = prior ?? remote;
  const owner = ++nextOwner;
  let base = initial ? initial.base : version;
  let changed = false;
  let committed = false;
  let lastCheckpoint: Draft | undefined;
  let sharedConflict = Boolean(shared && prior && (!remote || !sameDraft(prior, remote)));
  const owns = () => (latestOwners.get(taskId) ?? 0) <= owner;
  const clearOwnDraft = () => {
    if (!owns()) return;
    latestOwners.set(taskId, owner);
    const current = drafts.get(taskId);
    if (current === prior || current?.owner === owner) drafts.delete(taskId);
  };
  const checkpoint = (document: NoteDocument) => {
    if (!owns()) return;
    latestOwners.set(taskId, owner);
    const copy = { base, owner, document };
    drafts.set(taskId, copy);
    lastCheckpoint = copy;
    return copy;
  };
  return {
    document: initial?.document ?? saved,
    restored: Boolean(initial),
    conflict: base !== version || sharedConflict,
    get sharedConflict() { return sharedConflict; },
    baseVersion: () => base,
    markChanged(document?: NoteDocument) {
      changed = true;
      committed = false;
      return document ? checkpoint(document) : undefined;
    },
    acknowledge(copy: Draft | undefined) {
      if (!copy || !owns() || lastCheckpoint !== copy) return;
      if (drafts.get(taskId) === copy) drafts.delete(taskId);
      // The exact structured document is now in native memory; detach must
      // not resurrect this local copy after another window changes it.
      changed = false;
    },
    acceptVersion() { base = version; changed = true; sharedConflict = false; },
    detach(read: () => NoteDocument) {
      if (changed && !committed && owns()) checkpoint(read());
    },
    finish() {
      committed = true;
      clearOwnDraft();
    },
  };
}

/** A writer belongs to one editor. All writes are serialized on its last
 * acknowledged native revision. A failed CAS stops the writer; no blind retry. */
export function createSharedDraftWriter<T>(
  slot: { revision: string | null; draft: T | null },
  replace: (revision: string | null, draft: T | null) => Promise<{ revision: string | null; draft: T | null }>,
) {
  let revision = slot.revision;
  let tail = Promise.resolve();
  let failed: unknown;
  return {
    settled: () => tail,
    revision: () => revision,
    stage(value: T | null): Promise<string | null> {
      const result = tail.then(async () => {
        if (failed !== undefined) throw failed;
        try {
          const next = await replace(revision, value);
          revision = next.revision;
          return revision;
        } catch (error) {
          failed = error ?? new Error("Shared draft update failed");
          throw failed;
        }
      });
      tail = result.then(() => undefined, () => undefined);
      return result;
    },
  };
}

export const createSharedNoteDraftWriter = createSharedDraftWriter<SharedNoteDraft>;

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
