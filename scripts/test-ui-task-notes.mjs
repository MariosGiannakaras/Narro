import fs from "node:fs";

const root = new URL("../", import.meta.url);
const read = (relative) => fs.readFileSync(new URL(relative, root), "utf8").replace(/\r\n/g, "\n");

function requireText(haystack, needle, label) {
  if (!haystack.includes(needle)) throw new Error(`Missing ${label}: ${needle}`);
}

const persistence = read("src-tauri/src/persistence/note_board.rs");
const commands = read("src-tauri/src/board_task_notes.rs");
const persistenceMod = read("src-tauri/src/persistence/mod.rs");
const lib = read("src-tauri/src/lib.rs");
const api = read("src/listBoardApi.ts");
const notes = read("src/TaskNotes.tsx");
const card = read("src/TaskCard.tsx");
const board = read("src/ListBoard.tsx");
const pointer = read("src/boardTaskPointerDrag.ts");

for (const [haystack, needle, label] of [
  [persistenceMod, "pub mod note_board;", "note-board persistence registration"],
  [lib, "pub mod board_task_notes;", "task-note command module registration"],
  [lib, "board_task_notes::get_list_board_task_note,", "task-note read command registration"],
  [lib, "board_task_notes::save_list_board_task_note,", "task-note save command registration"],
  [lib, "board_task_notes::delete_list_board_task_note,", "task-note delete command registration"],
  [persistence, "TransactionBehavior::Immediate", "immediate note transaction boundary"],
  [persistence, "validate_expected_version(task_id, current.as_ref(), expected_updated_at)?;", "expected version guard"],
  [persistence, "ON CONFLICT(task_id) DO NOTHING", "create-only note insertion"],
  [persistence, "WHERE task_id = ?4 AND updated_at = ?5", "stale-safe note update"],
  [persistence, "DELETE FROM task_notes WHERE task_id = ?1 AND updated_at = ?2", "stale-safe note delete"],
  [commands, 'CommandError::new("NOTE_STALE"', "stable note stale code"],
  [commands, 'CommandError::new("NOTE_NOT_ALLOWED"', "stable note restriction code"],
  [commands, 'CommandError::new("NOTE_FAILED"', "stable note generic code"],
  [commands, "mutable: task.archived_at.is_none() && list.archived_at.is_none()", "completed-task note mutability"],
  [api, 'invoke<BoardTaskNoteSnapshot>("get_list_board_task_note"', "typed note read IPC"],
  [api, 'invoke<BoardTaskNote>("save_list_board_task_note"', "typed note save IPC"],
  [api, 'invoke<void>("delete_list_board_task_note"', "typed note delete IPC"],
  [notes, "function readSingleNode(node: Node)", "root text-node parser"],
  [notes, "blocks.push({ kind: \"paragraph\", runs: readSingleNode(node) });", "root text preservation"],
  [notes, "void getListBoardTaskNote(taskId, listId)", "lazy authoritative note load"],
  [notes, "payload.taskId === taskId && payload.listId === listId", "task/list identity gate"],
  [notes, "expectedUpdatedAt: snapshot.note?.updatedAt ?? null", "create/update version binding"],
  [notes, "expectedUpdatedAt: current.updatedAt", "delete version binding"],
  [notes, "Note change was saved, but authoritative task details could not refresh.", "committed note refresh-failure distinction"],
  [notes, "setLocallyBlocked(true)", "local unsafe retry blocker"],
  [notes, "void openUrl(link).catch", "explicit external link activation"],
  [notes, 'data-task-note-control="open-link"', "keyboard/pointer link control"],
  [notes, 'data-task-note-control="close"', "source lower-right Notes Close affordance"],
  [notes, 'aria-label={`Close notes for ${taskTitle}`}', "task-specific accessible Notes close"],
  [notes, 'disabled={pending}', "close cannot dismiss during committed mutation"],
  [notes, 'onClick={onToggleExpanded}', "Close uses existing parent Notes lifecycle"],
  [read("src/taskNotes.css"), ".task-notes__inline-close", "footer-aligned source Close placement"],
  [read("src/taskNotes.css"), ".task-notes__close:focus-visible", "keyboard focus treatment"],
  [notes, "recognizedUrlParts", "automatic http(s) URL recognition"],
  [notes, "autoLinkEditorUrls", "live editor URL recognition"],
  [notes, "<EditableDocument document={initialDocument} />", "structural rich-note editor rendering"],
  [notes, "<NoteViewer document={note.document} />", "structural saved-note viewer"],
  [card, "const noteExpanded = Boolean(notes?.expanded);", "task-card Notes expansion lock"],
  [card, "titleEditor || metricEditor || noteExpanded || subtaskExpanded", "action rail Notes geometry lock"],
  [board, "const [notePanelTaskId, setNotePanelTaskId]", "single board Notes panel state"],
  [board, "&& notePanelTaskId === null", "Notes interaction lock"],
  [board, "readOnly: false", "All Lists Notes use authoritative task/list mutation boundary"],
  [board, 'data-board-note-panel={notePanelTaskId ?? "closed"}', "board Notes state marker"],
  [board, "setMutationRefreshBlocked(true);", "board unsafe retry blocker"],
  [pointer, '[data-task-action], [data-task-title-control], [data-task-metric-control], [data-task-schedule-control], [data-task-note-control], [data-task-subtask-control]', "parent drag isolation for note controls"],
]) {
  requireText(haystack, needle, label);
}

for (const forbidden of [
  "dangerouslySetInnerHTML",
  "fetch(",
  "XMLHttpRequest",
  "axios",
]) {
  if (notes.includes(forbidden)) {
    throw new Error(`Task Notes must not use unsafe HTML or remote preview/fetch behavior; found ${forbidden}`);
  }
}

for (const forbidden of ['label="Add link"', "window.prompt(", 'command("createLink"']) {
  if (notes.includes(forbidden)) {
    throw new Error(`Task Notes source toolbar must not retain manual link creation; found ${forbidden}.`);
  }
}

const toolbarOrder = [
  'label="Bold"',
  'label="Italic"',
  'label="Strikethrough"',
  'label="Bulleted list"',
  'label="Numbered list"',
  'label="Undo"',
  'label="Redo"',
];
let previousToolbarIndex = -1;
for (const label of toolbarOrder) {
  const index = notes.indexOf(label);
  if (index <= previousToolbarIndex) {
    throw new Error(`Task Notes toolbar order differs at ${label}.`);
  }
  previousToolbarIndex = index;
}

const openUrlCalls = notes.match(/openUrl\(/g) ?? [];
if (openUrlCalls.length !== 1) {
  throw new Error(`Task Notes must have exactly one explicit opener call; found ${openUrlCalls.length}.`);
}
const linkHandler = notes.indexOf("onClick={() => {");
const openCall = notes.indexOf("void openUrl(link).catch");
if (linkHandler < 0 || openCall < linkHandler) {
  throw new Error("Task-note URL opening must remain inside an explicit click handler.");
}

const lazyLoadGuard = notes.indexOf("if (!expanded) return;");
const noteEffectStart = notes.lastIndexOf("useEffect(() => {", lazyLoadGuard);
const noteEffectEnd = notes.indexOf("}, [expanded, taskId, listId]);", lazyLoadGuard);
if (lazyLoadGuard < 0 || noteEffectStart < 0 || noteEffectEnd < 0) throw new Error("Could not isolate task-note lazy-load effect.");
if (notes.slice(noteEffectStart, noteEffectEnd).includes("openUrl(")) {
  throw new Error("Task-note lazy load must never open saved URLs.");
}

const boardNoteLockCount = (board.match(/notePanelTaskId === null/g) ?? []).length;
if (boardNoteLockCount < 3) {
  throw new Error(`Notes panel must lock reorder/create/subtask entry points; found ${boardNoteLockCount} locks.`);
}

console.log("Task Notes persistence, rich editor/viewer, and interaction contract checks passed.");

// Run the same in-memory draft implementation used by Board, Focus and Timer.
const { default: ts } = await import("typescript");
const { default: assert } = await import("node:assert/strict");
const source = ts.transpileModule(read("src/noteDraft.ts"), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
}).outputText;
const { openNoteDraft, beginNoteWrite, endNoteWrite, createSharedNoteDraftWriter, createSharedDraftWriter } = await import("data:text/javascript;base64," + Buffer.from(source).toString("base64"));
const saved = { blocks: [] };
const rich = { blocks: [{ kind: "paragraph", runs: [{ text: "Δοκιμή", bold: true }] }] };
const panelDraft = openNoteDraft("a", null, saved);
panelDraft.detach(() => assert.fail("clean editor must not serialize"));
panelDraft.markChanged();
panelDraft.detach(() => rich);
assert.equal(openNoteDraft("b", null, saved).restored, false);
const timerDraft = openNoteDraft("a", null, saved);
assert.deepEqual(timerDraft.document, rich);
assert.equal(timerDraft.conflict, false);
const stale = openNoteDraft("a", "changed-externally", saved);
assert.equal(stale.conflict, true);
stale.acceptVersion();
stale.detach(() => rich);
const reopened = openNoteDraft("a", "changed-externally", saved);
assert.equal(reopened.conflict, false);
assert.equal(beginNoteWrite("a"), true);
assert.equal(beginNoteWrite("a"), false);
assert.equal(beginNoteWrite("b"), true);
endNoteWrite("b");
endNoteWrite("a");
assert.equal(beginNoteWrite("a"), true);
endNoteWrite("a");
reopened.markChanged();
reopened.detach(() => rich);
const later = openNoteDraft("a", "changed-externally", saved);
later.markChanged();
later.detach(() => saved);
reopened.finish();
assert.equal(openNoteDraft("a", "changed-externally", saved).document, saved);
assert.equal(openNoteDraft("a", "changed-externally", saved).restored, true);
later.finish();
later.detach(() => assert.fail("unmount cannot resurrect a committed draft"));
assert.equal(openNoteDraft("a", "new-version", rich).restored, false);
console.log("Rich draft handoff, identity, conflicts, delayed save, and write exclusion passed.");

const titleWrites = [];
const titleWriter = createSharedDraftWriter({ revision: "t1", draft: null }, async (revision, value) => {
  titleWrites.push({ revision, value });
  return { revision: "t" + (titleWrites.length + 1), draft: value };
});
await Promise.all([titleWriter.stage({ base: "Old", text: "One" }), titleWriter.stage({ base: "Old", text: "Two" })]);
assert.deepEqual(titleWrites.map(write => write.revision), ["t1", "t2"]);
assert.equal(titleWrites.at(-1).value.text, "Two");


 // M11 D09.4: native snapshots can restore rich text in an independent editor.
const shared = { revision: "r1", draft: { base: "v1", document: rich } };
const handoff = openNoteDraft("shared", "v1", saved, shared);
assert.equal(handoff.restored, true);
assert.equal(handoff.conflict, false);
assert.deepEqual(handoff.document, rich);
assert.equal(openNoteDraft("shared", "v2", saved, shared).conflict, true);
const oldOwner = openNoteDraft("owner", null, saved);
oldOwner.markChanged(rich);
const newerOwner = openNoteDraft("owner", null, saved);
newerOwner.markChanged(saved);
newerOwner.finish();
oldOwner.detach(() => assert.fail("stale editor must not resurrect its draft"));
assert.equal(openNoteDraft("owner", null, saved).restored, false);
const calls = [];
const writer = createSharedNoteDraftWriter(shared, async (revision, value) => {
  calls.push({ revision, value });
  return { revision: "r" + (calls.length + 1), draft: value };
});
await Promise.all([writer.stage({ base: "v1", document: rich }), writer.stage({ base: "v1", document: saved })]);
assert.deepEqual(calls.map(call => call.revision), ["r1", "r2"]);
let staleCalls = 0;
const staleWriter = createSharedNoteDraftWriter(shared, async () => {
  staleCalls++;
  throw new Error("NOTE_DRAFT_STALE");
});
await assert.rejects(staleWriter.stage({ base: "v1", document: rich }), /NOTE_DRAFT_STALE/);
await assert.rejects(staleWriter.stage(null), /NOTE_DRAFT_STALE/);
assert.equal(staleCalls, 1, "failed revision cannot be blindly retried");

const localOwner = openNoteDraft("divergent", "v1", saved);
localOwner.markChanged(saved);
const divergent = openNoteDraft("divergent", "v1", saved, shared);
assert.equal(divergent.sharedConflict, true);
divergent.acceptVersion();
assert.equal(divergent.sharedConflict, false, "explicit keep takes the reviewed shared revision");
const equivalent = openNoteDraft("equivalent", "v1", saved);
equivalent.markChanged({ blocks: [{ runs: [{ bold: true, link: null, text: "Δοκιμή", italic: false }], kind: "paragraph" }] });
assert.equal(openNoteDraft("equivalent", "v1", saved, shared).sharedConflict, false);

 // An acknowledged local copy must never mask newer native content on reopen.
const ack = openNoteDraft("ack", "v1", saved, shared);
const oldAck = ack.markChanged(rich);
const newerAck = ack.markChanged(saved);
ack.acknowledge(oldAck);
assert.equal(openNoteDraft("ack", "v1", rich, shared).sharedConflict, true);
ack.acknowledge(newerAck);
ack.detach(() => assert.fail("acknowledged copy must not be resurrected on detach"));
assert.equal(openNoteDraft("ack", "v1", saved, { revision: "r9", draft: { base: "v1", document: rich } }).sharedConflict, false);

requireText(read("src/taskNotes.css"), ".app-shell .task-notes__save", "Main-only Notes primary action");
requireText(read("src/taskNotes.css"), "background: var(--workspace-card);", "shared Notes canvas surface");
requireText(read("src/taskNotesVisualFixture.css"), "width: min(1120px, 100%);", "fit actual Main content, not viewport width");
requireText(read("src/taskNotesVisualFixture.tsx"), "horizontalContainment", "actual two-card containment evidence");
requireText(read("scripts/validate-task-note-captures.mjs"), "contract.horizontalContainment === true", "reject clipped Notes captures");
