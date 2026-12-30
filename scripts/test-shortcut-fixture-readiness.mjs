import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Execute the real capture completion predicate: an about:blank/loading
// document must wait, while a fully measured overflowing dialog must fail.
const source = readFileSync(new URL("capture-ready-fixture-cdp.mjs", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const from = source.indexOf("function complete(value) {");
const to = source.indexOf("\ntry {", from);
assert.ok(from >= 0 && to > from);
const url = "http://127.0.0.1:4173/theme-settings-fixture.html?shortcutsDialog=1";
const markerFrom = source.indexOf("const floatingMarkers = {");
const markerTo = source.indexOf("\nif (floatingLifecycle", markerFrom);
assert.ok(markerFrom >= 0 && markerTo > markerFrom);
const floatingMarkers = new Function(source.slice(markerFrom, markerTo) + "\nreturn floatingMarkers;")();
function makeComplete(kind, href, events = []) {
  const fixtureUrl = new URL(href);
  return new Function("options", "fixtureUrl", "integration", "events", "floatingMarkers", "wideBoard", "viewport",
    source.slice(from, to) + "\nreturn complete;")(
    { kind, url: href }, fixtureUrl, false, events, floatingMarkers, kind === "wide-board", { width: 1920, height: 1080 });
}
const complete = makeComplete("shortcuts", url);
assert.equal(complete(null), false);
assert.equal(complete({ url: "about:blank", dataset: {} }), false);
assert.equal(complete({ url, dataset: {} }), false);
assert.throws(() => complete({ url, dataset: { themeSettingsShortcutsDialog: "false" } }), /dedicated shortcut dialog/);
const measured = { themeSettingsShortcutsDialog: "true",
  themeSettingsShortcutsLayoutPass: "true", themeSettingsModalCloseGeometryPass: "true" };
assert.equal(complete({ url, dataset: measured }), false);
assert.equal(complete({ url, dataset: { ...measured, themeSettingsFixtureReady: "true" } }), true);
assert.throws(() => complete({ url, dataset: { ...measured, themeSettingsShortcutsLayoutPass: "false" } }), /overflow/);
assert.equal(complete({ url, dataset: {
  ...measured, themeSettingsModalCloseGeometryPass: undefined, themeSettingsFixtureReady: "true",
}}), false, "Shortcuts must not capture until real modal SVG geometry is confirmed");
assert.throws(() => complete({ url, dataset: {
  ...measured, themeSettingsModalCloseGeometryPass: "false", themeSettingsFixtureReady: "true",
}}), /modal close icon/, "misaligned modal icon fails before capture, not after screenshot");
const preferencesUrl = "http://127.0.0.1:4173/theme-settings-fixture.html?preferencesDialog=1";
const completePreferences = makeComplete("preferences", preferencesUrl);
const prefsReady = {
  themeSettingsFixtureReady: "true", themeSettingsKeyboardPass: "true",
  themeSettingsDialogContainmentPass: "true",
};
assert.equal(completePreferences({ url: preferencesUrl, dataset: prefsReady }), false,
  "Preferences with its real modal must also prove close icon geometry");
assert.equal(completePreferences({ url: preferencesUrl, dataset: {
  ...prefsReady, themeSettingsModalCloseGeometryPass: "true",
}}), true);
assert.throws(() => completePreferences({ url: preferencesUrl, dataset: {
  ...prefsReady, themeSettingsModalCloseGeometryPass: "false",
}}), /modal close icon/);

assert.equal(complete({ url, dataset: { themeSettingsShortcutsDialog: "true", themeSettingsFixtureReady: "true" } }), false);
// Regression for the exact failed Windows run 39582866897: immediately
// following CDP Page.navigate the interim document may have NO root <html>.
// The capture must observe NOT READY, then keep all existing geometry gates.
const stateStart = source.indexOf("async function state() {");
const stateEnd = source.indexOf("\nfunction complete(value) {", stateStart);
assert.ok(stateStart >= 0 && stateEnd > stateStart);
const observationSource = source.slice(stateStart, stateEnd);
const observe = async (doc, href, kind = "shortcuts") => {
  const wide = kind === "wide-board";
  const state = new Function("evaluate", "floatingLifecycle", "floatingMarkers", "floatingState", "wideBoard",
    observationSource + "\nreturn state;")(
    expression => new Function("document", "location", "innerWidth", "innerHeight",
      "return " + expression)(doc, { href }, wide ? 1920 : 1000, wide ? 1080 : 700),
    kind === "floating-lifecycle", floatingMarkers, new URL(href).searchParams.get("state"), wide);
  return state();
};
const preHtml = await observe({
  documentElement: null,
  getElementById: () => null,
  activeElement: null,
  readyState: "loading",
}, url);
assert.deepEqual(preHtml.dataset, {}, "navigation before root creation must be safe");
assert.equal(preHtml.rootChildren, undefined);
assert.equal(complete(preHtml), false, "no HTML element can NEVER count as ready");
const realDoc = await observe({
  documentElement: { dataset: {
    ...measured, themeSettingsFixtureReady: "true",
  } },
  getElementById: (id) => id === "root" ? { childElementCount: 1 } : null,
  activeElement: { outerHTML: "<button>Close</button>" },
  readyState: "complete",
}, url);
assert.equal(complete(realDoc), true,
  "valid real 10-row fixture must still complete once the DOM exists");
const overflowDoc = { ...realDoc, dataset: {
  ...realDoc.dataset, themeSettingsShortcutsLayoutPass: "false",
}};
assert.throws(() => complete(overflowDoc), /overflow/,
  "root navigation race fix cannot bypass an actual overflowing dialog");

for (const state of ["cycle", "idle-recovery", "compact-focus"]) {
  const href = "http://127.0.0.1:4175/floating-timer-fixture.html?theme=light&state=" + state;
  const predicate = makeComplete("floating-lifecycle", href);
  const [marker, contractId] = floatingMarkers[state];
  const doc = { documentElement: { dataset: { [marker]: "true" } },
    getElementById: () => null, activeElement: null, readyState: "complete" };
  assert.equal(predicate(await observe(doc, href, "floating-lifecycle")), false, "marker alone is not ready");
  doc.getElementById = id => id === contractId ? { textContent: "{}" } : null;
  const observation = await observe(doc, href, "floating-lifecycle");
  assert.equal(predicate(observation), true, "exact lifecycle marker and contract admit capture");
  assert.equal(predicate({ ...observation, url }), false, "wrong fixture cannot admit capture");
  assert.equal(predicate({ ...observation, dataset: {} }), false, "contract alone is not ready");
  assert.throws(() => predicate({ ...observation, dataset: { ...observation.dataset,
    floatingTimerFixtureError: "controlled failure" } }), /controlled failure/);
  const failed = makeComplete("floating-lifecycle", href, [{ method: "Runtime.exceptionThrown",
    params: { exceptionDetails: { text: "controlled renderer error" } } }]);
  assert.throws(() => failed(observation), /controlled renderer error/);
}
console.log("Shortcut, Preferences and Floating lifecycle readiness, identity and failure rejection PASS.");

// Exercise the real wide Board readiness predicate and DOM observer in both themes.
for (const theme of ["light", "dark"]) {
  const href = "http://127.0.0.1:4173/visual-fixtures.html?theme=" + theme + "&fixture=list-board-wide";
  const predicate = makeComplete("wide-board", href);
  const contract = { fixture: "list-board-wide", theme,
    viewport: { width: 1920, height: 1080 }, shell: { width: 1800, height: 960 } };
  const doc = { documentElement: { dataset: {} }, getElementById: () => null,
    activeElement: null, readyState: "loading" };
  assert.equal(predicate(await observe(doc, href, "wide-board")), false);
  doc.documentElement.dataset.visualFixtureReady = "true";
  assert.throws(() => predicate({ url: href, dataset: doc.documentElement.dataset }), /identity\/geometry mismatch/);
  doc.getElementById = id => id === "visual-contract" ? { textContent: JSON.stringify(contract) } : null;
  const observed = await observe(doc, href, "wide-board");
  assert.deepEqual(observed.viewport, [1920, 1080]);
  assert.equal(predicate(observed), true);
  assert.equal(predicate({ ...observed, url }), false);
  assert.throws(() => predicate({ ...observed, wideBoardContract: { ...contract, theme: theme === "light" ? "dark" : "light" } }), /identity\/geometry mismatch/);
  assert.throws(() => predicate({ ...observed, wideBoardContract: { ...contract, viewport: { width: 1920, height: 1040 } } }), /identity\/geometry mismatch/);
  assert.throws(() => predicate({ ...observed, wideBoardContract: { ...contract, shell: { width: 960, height: 560 } } }), /identity\/geometry mismatch/);
}
console.log("Wide Board actual viewport, readiness and theme/fixture identity contracts PASS.");
