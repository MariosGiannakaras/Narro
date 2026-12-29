import fs from "node:fs";

const root = new URL("../", import.meta.url);
const read = (relative) => fs.readFileSync(new URL(relative, root), "utf8").replace(/\r\n/g, "\n");

function requireText(haystack, needle, label) {
  if (!haystack.includes(needle)) throw new Error(`Missing ${label}: ${needle}`);
}

const rust = read("src-tauri/src/list_settings.rs");
const api = read("src/listSettingsApi.ts");
const boardApi = read("src/listBoardApi.ts");
const shell = read("src/AppShell.tsx");
const archivePanel = read("src/ArchivePanel.tsx");
const donePanel = read("src/ArchivedDoneTasksPanel.tsx");
const listPanel = read("src/ArchivedListsPanel.tsx");
const listPanelCss = read("src/archivedListsPanel.css");
const donePanelCss = read("src/archivePanel.css");
const fixture = read("src/archiveVisualFixture.tsx");
const listSettingsFixture = read("src/listSettingsVisualFixture.tsx");
const vite = read("vite.config.ts");
const capture = read("scripts/capture-archive-fixtures.ps1");
const validator = read("scripts/validate-archive-captures.mjs");
const packageJson = read("package.json");

for (const [haystack, needle, label] of [
  [rust, "const DONE_ARCHIVE_DAYS: i64 = 60;", "official 60-day done-task archive threshold"],
  [rust, "pub fn archive_stale_done_tasks_at(", "authoritative archive sweep"],
  [rust, "julianday(completed_at) < julianday(?2)", "strict older-than cutoff"],
  [rust, "lists.archived_at IS NULL", "archived-list task exclusion"],
  [rust, "InvalidStoredCompletedTimestamp", "fail-closed stored completion timestamp validation"],
  [rust, "pub struct ArchiveSnapshot", "archive snapshot boundary"],
  [rust, "pub struct ArchivedDoneTaskSummary", "archived done-task projection"],
  [rust, "has_note: bool", "read-only archived Info note projection"],
  [rust, "saved note must project to archived Info column", "archived note regression"],
  [rust, "pub struct ArchivedListTaskPreview", "bounded archived-list task previews"],
  [rust, "load_archived_list_task_previews", "archived list preview read model"],
  [rust, "completed_at IS NULL", "preview excludes already-completed tasks"],
  [rust, "ARCHIVED_LIST_PREVIEW_LIMIT: i64 = 4", "bounded archive preview"],
  [rust, "get_task(&connection, first.id)", "archived-task identity survives restore"],
  [rust, "task_time_taken_seconds(connection, task_id)?", "historical Time Taken projection"],
  [api, "export function getArchiveSnapshot()", "frontend archive snapshot API"],
  [api, 'invoke<ArchiveSnapshot>("get_archived_lists_for_settings")', "existing registered IPC reuse"],
  [boardApi, "await getArchiveSnapshot();", "stale Done sweep before board projection"],
  [shell, "<ArchivePanel refreshKey={homeRefreshKey} />", "production archive destination"],
  [archivePanel, 'data-archive-tab="lists"', "Archived lists segment"],
  [archivePanel, 'data-archive-tab="done"', "Archived done tasks segment"],
  [archivePanel, "Archived done tasks", "source-evidenced done archive label"],
  [archivePanel, "<ArchivedListsPanel", "validated list archive lifecycle reuse"],
  [archivePanel, "<ArchivedDoneTasksPanel", "done archive surface composition"],
  [donePanel, 'placeholder="Search archived tasks"', "archived task search field"],
  [donePanel, "All Lists", "all-lists filter option"],
  [donePanel, 'role="listbox"', "accessible list filter popup"],
  [donePanel, 'data-archived-done-empty="true"', "archived done empty state"],
  [donePanel, "No Archived tasks found", "source-evidenced empty copy"],
  [donePanel, "Completed tasks older than 60 days", "archive age explanation"],
  [donePanel, "toLocaleLowerCase().includes", "renderer-local task/list search"],
  [donePanel, '<th scope="col">Task Name</th>', "source five-column archive table"],
  [donePanel, '<th scope="col">List</th>', "archive source list column"],
  [donePanel, '<th scope="col">Info</th>', "archive source Info column"],
  [donePanel, '<th scope="col">Date</th>', "archive source relative-date column"],
  [donePanel, '<th scope="col">Action</th>', "archive source action column"],
  [donePanel, "task.hasNote", "authoritative note presence drives document Info marker"],
  [donePanel, 'data-archived-done-delete="available"', "confirmable completed archive deletion action"],
  [donePanel, 'action="delete-done-task"', "named modern irreversible confirmation modal"],
  [donePanel, "deleteInFlightRef.current", "single-flight irreversible mutation protection"],
  [donePanel, "await permanentlyDeleteArchivedDoneTaskFromSettings(deleteTarget);", "guarded user-confirmed archived Done IPC call"],
  [api, "expectedUpdatedAt: task.updatedAt", "immutable snapshot CAS sent to typed deletion command"],
  [rust, "pub fn permanently_delete_archived_done_task_from_settings(", "Rust archived completed task only IPC"],
  [rust, "expected_archived_at: String", "expected archive snapshot guard"],
  [fixture, 'mode === "done-delete-confirm"', "modal fixture mode present"],
  [api, "hasNote: boolean", "typed historical Note presence"],
  [listPanel, "await restoreListFromSettings(list.id);", "existing list restore behavior retained"],
  [listPanel, 'data-archived-list-previews="true"', "archived list preview region"],
  [listSettingsFixture, "Review first release", "populated archive preview visual fixture"],
  [listSettingsFixture, "Document the feature", "second preserved archived task fixture"],
  [listPanel, "list.previewTasks.map(", "saved-preview identity projection"],
  [api, "previewTasks: ArchivedListTaskPreview[]", "typed archived-list preview model"],
  [listPanel, "await permanentlyDeleteListFromSettings(deleteTarget.id);", "existing archive-only list delete retained"],
  [fixture, 'mode === "done-results"', "populated archived task fixture"],
  [fixture, 'mode === "done-filter"', "filter-open archived task fixture"],
  [fixture, 'fixtureTab={tab}', "segmented archive fixture"],
  [vite, 'archiveFixture: "archive-fixture.html"', "archive fixture build input"],
  [capture, 'foreach ($archiveMode in @("lists-empty", "done-empty", "done-filter", "done-results", "done-delete-confirm"))', "archive Edge capture mode loop including confirmed destructive dialog"],
  [capture, '$label = "archive-$archiveMode-$theme"', "archive capture label"],
  [validator, "Archive captured DOM contracts: PASS", "archive captured-DOM validator"],
  [packageJson, '"test:ui-archives": "node scripts/test-ui-archives.mjs"', "archive frontend preflight script"],
  [packageJson, "validate-archive-captures.mjs", "Windows archive captured-DOM validation wiring"],
]) {
  requireText(haystack, needle, label);
}

// The Blitzit v2.6.69 archived-empty reference shows three equal card slots
// with the sole readable empty message in the center. Ghost cards must remain
// presentation-only and vanish on the existing narrow-screen breakpoint.
requireText(listPanel, 'className="archived-lists-panel__empty-grid"', "source-composition empty grid");
requireText(listPanel, 'data-archived-lists-empty="true"', "existing empty-state capture contract");
requireText(listPanel, 'data-archived-lists-empty-message="true"', "center empty-message marker");
const ghostCount = (listPanel.match(/data-archived-empty-ghost="true"/g) ?? []).length;
if (ghostCount !== 2) throw new Error("Archived empty layout must have exactly two decorative side cards.");
const hiddenGhostCount = (listPanel.match(/data-archived-empty-ghost="true" aria-hidden="true"/g) ?? []).length;
if (hiddenGhostCount !== 2) throw new Error("Decorative archived empty cards must be ignored by assistive technology.");
requireText(listPanelCss, "grid-template-columns: repeat(3, minmax(0, 1fr))", "three source-like card columns");
requireText(listPanelCss, "min-height: 10rem", "calibrated source-height empty cards");
requireText(listPanel, 'className="archived-lists-panel__empty-icon" aria-hidden="true"', "noninteractive archived empty icon");
requireText(listPanel, 'viewBox="0 0 24 24"', "offline source-like archive box icon");
requireText(listPanelCss, "font-size: var(--font-size-metadata)", "compact source-like empty copy");
requireText(listPanelCss, "width: var(--space-5)", "source-like compact archive icon size");
requireText(listPanel, '!lists?.length ? null : (', "no irrelevant archive restore/delete instruction when empty");
requireText(listPanelCss, "gap: var(--space-3)", "shared visual spacing token");
requireText(listPanelCss, "@media (max-width: 48rem)", "existing narrow-screen breakpoint");
requireText(listPanelCss, ".archived-lists-panel__empty--ghost", "narrow layout hides decorative side cards");
requireText(listPanelCss, "display: none", "narrow layout removes ghost cards");
requireText(validator, "data-archived-empty-ghost", "captured Windows DOM validates ghost-card count");

// Hover-disclosed archive actions must also be discoverable without a mouse.
// Keep the source-like hover/focus behavior on desktops and restrict the
// always-visible override to devices whose primary pointer cannot hover.
requireText(listPanelCss, ".archived-list-row:hover .archived-list-row__actions", "desktop archive action hover reveal");
requireText(listPanelCss, ".archived-list-row:focus-within .archived-list-row__actions", "keyboard archive action focus reveal");
const touchArchiveActions = listPanelCss.match(/@media\s*\(hover:\s*none\)\s*\{\s*\.archived-list-row__actions\s*\{([^}]+)\}/)?.[1] ?? "";
for (const property of ["opacity: 1", "pointer-events: auto"]) {
  if (!touchArchiveActions.split(";").some((value) => value.trim() === property)) {
    throw new Error("Touch-only archive list cards must visibly expose functional actions: " + property);
  }
}
requireText(listPanel, 'aria-label={`Unarchive ${list.title}`}', "touch action retains restore accessibility");
requireText(listPanel, 'aria-label={`Delete Forever ${list.title}`}', "touch action retains destructive accessibility");
requireText(listPanel, "onClick={() => requestDelete(list)}", "touch uses existing delete confirmation");
requireText(listPanel, "onClick={() => void restoreList(list)}", "touch uses existing restore owner");

// A failed native read must be recoverable without navigating away, while
// never misrepresenting the absence of a snapshot as an empty archive.
for (const [source, name, fixtureName, marker] of [
  [listPanel, "archived lists", "fixtureLists", "lists"],
  [donePanel, "archived done", "fixtureSnapshot", "done"],
]) {
  requireText(source, "const [loadAttempt, setLoadAttempt] = useState(0);", name + " reload generation");
  requireText(source, "setLoadAttempt((attempt) => attempt + 1);", name + " retry triggers a fresh read");
  requireText(source, "disposed = true;", name + " stale responses must not commit after cleanup");
  requireText(source, fixtureName + ", loadAttempt", name + " retry effect dependencies");
  requireText(source, 'data-archive-retry="' + marker + '"', name + " same-screen retry button");
  requireText(source, 'role="alert"', name + " accessible error");
}
requireText(donePanel, "snapshot === null ? (loadError ? null : (", "failed archived-done read cannot show false empty state");
requireText(listPanel, "lists === null ? (", "archive-list load-only recovery");
requireText(listPanelCss, ".archived-lists-panel__retry", "archive-list retry styling");
requireText(donePanelCss, ".archive-panel__retry", "archived-done retry styling");
for (const needle of [
  "function handleTabKeyDown(",
  'event.key === "Home"',
  'event.key === "End"',
  'event.key === "ArrowLeft"',
  'event.key === "ArrowRight"',
  'onKeyDown={(event) => handleTabKeyDown(event, "lists")}',
  'onKeyDown={(event) => handleTabKeyDown(event, "done")}',
  'id="archive-lists-tabpanel" role="tabpanel" aria-labelledby="archive-lists-tab"',
  'id="archive-done-tabpanel" role="tabpanel" aria-labelledby="archive-done-tab"',
  'hidden={activeTab !== "lists"}',
  'hidden={activeTab !== "done"}',
  'tabIndex={activeTab === "lists" ? 0 : -1}',
  'tabIndex={activeTab === "done" ? 0 : -1}',
]) requireText(archivePanel, needle, "Archive tab/tabpanel keyboard and focus invariants");
requireText(fixture, "dataset.archiveTabsKeyboardPass", "real archive fixture keyboard arrow/focus coverage");
requireText(validator, "data-archive-tabs-keyboard-pass", "Windows archive capture validates keyboard recovery");

const sweepCall = boardApi.indexOf("await getArchiveSnapshot();");
const boardRead = boardApi.indexOf('invoke<ListBoardSnapshot>("get_list_board_snapshot"', sweepCall);
if (sweepCall < 0 || boardRead < sweepCall) {
  throw new Error("Board projection must run the authoritative done-task archive sweep before reading Done.");
}

for (const forbidden of [
  "restoreListFromSettings",
  "permanentlyDeleteListFromSettings",
  "archiveListFromSettings",
  "fetch(",
  "axios",
  "http://",
  "https://",
]) {
  if (donePanel.includes(forbidden)) {
    throw new Error(`Archived Done Tasks must not call list mutation APIs or external networks: ${forbidden}`);
  }
}

if (archivePanel.includes("System/Dark/Light") || archivePanel.includes("Reports")) {
  throw new Error("Archive slice must not absorb later theme or Reports implementation scope.");
}

// The Info column has one decorative Saved-note SVG. Keep its accessible
// status and intrinsic icon dimensions; center the SVG in the table's
// inline formatting context instead of letting text-baseline metrics shift it.
requireText(donePanel,
  '<span className="archived-done-row__has-note" role="img" aria-label="Saved note" title="Saved note"><ActionIcon name="notes" /></span>',
  "Saved-note status has a semantic label and one shared ActionIcon");
const archivedNoteRule = donePanelCss.match(/\.archived-done-row__has-note\s*\{([^}]*)\}/)?.[1] ?? "";
for (const required of [
  "display: inline-grid", "place-items: center", "vertical-align: middle",
  "color: var(--color-text-secondary)",
]) {
  if (!archivedNoteRule.split(";").some((part) => part.trim() === required)) {
    throw new Error("Archived note icon must remain baseline-independent: " + required);
  }
}
if (/\b(?:width|height|transform)\s*:/.test(archivedNoteRule)) {
  throw new Error("Archived note visual correction must not add arbitrary size/offset");
}

await import("./test-archive-read-retry.mjs");

console.log("Archive lists/done-task surface contract checks passed.");
