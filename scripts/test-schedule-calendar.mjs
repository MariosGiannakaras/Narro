import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { calendarClock, initialCalendarScrollTop, initialDuration, layoutDay, minuteHeight, minuteMs, snapInstant, viewDays } from "../src/calendarLayout.ts";
import { choose, choicesById, directions, estimateLoad, newPlan, protectedMove, recoverPlan, undoChoice } from "../src/matrixPlan.ts";
import { calendarMonthDays, calendarMonthLabel, shiftCalendarMonth, validCalendarDate } from "../src/scheduleCalendar.ts";

const june = calendarMonthDays("2025-06");
assert.equal(june.length, 42);
assert.equal(june[0]?.date, "2025-05-26", "Monday-first source calendar");
assert.equal(june[13]?.date, "2025-06-08", "Sunday 8 June direct-source current date");
assert.equal(june[19]?.date, "2025-06-14", "Saturday 14 June direct-source selection");
assert.equal(june.filter((cell) => cell.isCurrentMonth).length, 30);
assert.ok(calendarMonthLabel("2025-06").includes("2025"));
assert.equal(shiftCalendarMonth("2025-12", 1), "2026-01");
assert.equal(shiftCalendarMonth("2026-01", -1), "2025-12");
assert.equal(shiftCalendarMonth("0001-01", -1), "0001-01");
assert.equal(shiftCalendarMonth("9999-12", 1), "9999-12");
assert.equal(validCalendarDate("2024-02-29"), true);
assert.equal(validCalendarDate("2025-02-29"), false);
assert.equal(validCalendarDate("2026-02-30"), false);
assert.equal(validCalendarDate("2025-06-14"), true);
assert.equal(validCalendarDate("2025-6-14"), false);
assert.deepEqual(calendarMonthDays("invalid"), []);
console.log("Source Monday-first calendar geometry and real-date validation: PASS");

assert.deepEqual(viewDays("2026-01-01", "Week", 0, true), ["2025-12-29", "2025-12-30", "2025-12-31", "2026-01-01", "2026-01-02"]);
assert.equal(viewDays("2026-01-01", "Month", 1, false).length, 42);
assert.equal(viewDays("2026-01-01", "Month", 1, true).length, 30);
assert.deepEqual(viewDays("2026-01-04", "Day", 1, true), ["2026-01-04"]);
assert.equal(initialDuration(0), 30);
assert.equal(initialDuration(20 * 60), 20);
// Tall view retains one hour of context; short view shows working-start
// without changing minuteHeight, drag coordinates or subsequent user scroll.
assert.equal(initialCalendarScrollTop("08:00", 600, 96), 420 * minuteHeight);
assert.equal(initialCalendarScrollTop("08:00", 144, 96), 471 * minuteHeight);
assert.equal(initialCalendarScrollTop("00:00", 600, 96), 0);
assert.equal(initialCalendarScrollTop("08:00", 80, 96), 480 * minuteHeight);
const clock = calendarClock("Europe/Athens");
// Execute the Calendar editor's close and layout callbacks in commit order.
// The opener cannot receive focus while the form still disables it.
const view = readFileSync(new URL("../src/CalendarView.tsx", import.meta.url), "utf8");
const callbacks = view.slice(view.indexOf("  useLayoutEffect("), view.indexOf("  async function commit("));
for (const state of ["enabled", "removed", "disabled", "left-calendar"]) {
  const body = {}, outside = {}, doc = { body, activeElement:body };
  let disabled = true, layout;
  const opener = { focus() { if (!disabled) doc.activeElement = opener; } };
  const cancel = { focus() { doc.activeElement = cancel; } };
  const save = { focus() { doc.activeElement = save; } };
  const root = { contains: node => node === cancel || node === save || (node === opener && state !== "removed"),
    focus() { doc.activeElement = root; } };
  const context = { document:doc, trigger:{ current:opener }, calendar:{ current:root }, draft:{},
    overlap:null, hadOverlap:{ current:false }, overlapCancel:{ current:cancel }, saveButton:{ current:save },
    setDraft: next => { context.draft = next; }, useLayoutEffect: fn => { layout = fn; } };
  const close = runInNewContext(callbacks + "\nclose", context);
  layout();
  if (state === "left-calendar") doc.activeElement = outside;
  context.overlap = {};
  layout();
  assert.equal(doc.activeElement, state === "left-calendar" ? outside : cancel);
  context.overlap = null;
  if (doc.activeElement === cancel) doc.activeElement = body;
  layout();
  assert.equal(doc.activeElement, state === "left-calendar" ? outside : save);
  assert.equal(context.trigger.current, opener);
  close();
  assert.equal(doc.activeElement, state === "left-calendar" ? outside : save);
  disabled = state === "disabled";
  if (doc.activeElement === save) doc.activeElement = body;
  layout();
  assert.equal(doc.activeElement, state === "enabled" ? opener : state === "left-calendar" ? outside : root);
  assert.equal(context.trigger.current, null);
}
// Execute the real section Escape handler, including the innermost overlap.
const keyStart = view.indexOf("    onKeyDown={e => {");
const keyEnd = view.indexOf("    }}>", keyStart);
assert(keyStart >= 0 && keyEnd > keyStart);
const keyBody = view.slice(keyStart + "    onKeyDown={".length, keyEnd + 5);
for (const scenario of [
  { key: "Escape", composing: true, draft: true, overlap: false, consumed: false, busy: false, expected: "none" },
  { key: "Escape", composing: false, draft: true, overlap: false, consumed: true, busy: false, expected: "none" },
  { key: "Escape", composing: false, draft: true, overlap: false, consumed: false, busy: true, expected: "none" },
  { key: "Escape", composing: false, draft: false, overlap: false, consumed: false, busy: false, expected: "none" },
  { key: "Enter", composing: false, draft: true, overlap: false, consumed: false, busy: false, expected: "none" },
  { key: "Escape", composing: false, draft: true, overlap: true, consumed: false, busy: false, expected: "overlap" },
  { key: "Escape", composing: false, draft: true, overlap: false, consumed: false, busy: false, expected: "draft" },
]) {
  const calls = [];
  const handler = runInNewContext(keyBody, {
    draft: scenario.draft ? {} : null, overlap: scenario.overlap ? {} : null,
    data: { busy: scenario.busy, setOverlap: value => { assert.equal(value, null); calls.push("overlap"); } },
    close: () => calls.push("draft"),
  });
  handler({ key: scenario.key, defaultPrevented: scenario.consumed, nativeEvent: { isComposing: scenario.composing },
    preventDefault: () => calls.push("prevent"), stopPropagation: () => calls.push("stop") });
  assert.deepEqual(calls, scenario.expected === "none" ? [] : ["prevent", "stop", scenario.expected]);
}
const form = view.slice(view.indexOf("<form "), view.indexOf("</form>"));
const fields = form.match(/<(?:input|select)\b[^>]+/g);
assert.equal(fields.length, 6);
assert(fields.every(field => field.includes("disabled={disabled}")), "Pending or overlapping saves must freeze the draft");
// Drive the real pointer listeners. A cancelled drag has no synthesized
// click, so the next toolbar click must still reach its button.
const dragJs = ts.transpileModule(readFileSync(new URL("../src/useCalendarDrag.ts", import.meta.url), "utf8"),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
for (const end of ["pointercancel", "blur", "keydown", "pointerup", "cleanup"]) {
  const listeners = new Map(), timers = [];
  let cleanup;
  const hooks = { useRef: current => ({ current }), useState: () => [null, () => {}],
    useEffect: effect => { cleanup = effect(); } };
  const exports = {};
  runInNewContext(dragJs, {
    exports, require: name => name === "react" ? hooks : {},
    window: {
      addEventListener: (type, callback) => listeners.set(type, callback),
      removeEventListener: type => listeners.delete(type),
      setTimeout: fn => timers.push(fn),
    },
    document: { elementFromPoint: () => null },
    requestAnimationFrame: () => 1, cancelAnimationFrame: () => {},
  });
  const drag = exports.useCalendarDrag([], clock, () => assert.fail("unexpected drop"), false);
  drag.scroller.current = { getBoundingClientRect: () => ({ left:0, top:0, right:300, bottom:300 }) };
  const pointer = { pointerId:1, button:0, isPrimary:true, clientX:100, clientY:100,
    stopPropagation() {}, preventDefault() {} };
  drag.begin(pointer, { kind:"new", at:0 });
  listeners.get("pointermove")({ ...pointer, clientX:120 });
  listeners.get("pointercancel")({ ...pointer, pointerId:2 });
  assert(listeners.has("pointerup"), "unrelated pointer cancelled the drag");
  if (end === "cleanup") cleanup();
  else listeners.get(end)({ ...pointer, key:"Escape" });
  assert.equal(listeners.size, 0);
  assert.equal(drag.ignoreClick.current, end === "pointerup", end);
  timers.forEach(fn => fn());
  assert.equal(drag.ignoreClick.current, false);
}
const spring = clock.range("2026-03-29");
const fall = clock.range("2026-10-25");
assert.equal(spring.endMs - spring.startMs, 1380 * minuteMs);
assert.equal(fall.endMs - fall.startMs, 1500 * minuteMs);
assert.deepEqual(clock.local(snapInstant(fall, 194 * minuteHeight)), { day: fall.day, time: "03:15", offset: "+03:00" });
assert.deepEqual(clock.local(snapInstant(fall, 255 * minuteHeight)), { day: fall.day, time: "03:15", offset: "+02:00" });
assert.equal(clock.local(snapInstant(spring, 180 * minuteHeight)).time, "04:00");
const span = (start, end) => ({ startMs: spring.startMs + start * minuteMs, endMs: spring.startMs + end * minuteMs });
const overlaps = layoutDay(spring, [span(60, 120), span(90, 150), span(150, 180)]);
assert.equal(overlaps.demand, 150);
assert.equal(overlaps.covered, 120);
assert.deepEqual(overlaps.rows.map(row => [row.column, row.columns]), [[0, 2], [1, 2], [0, 1]]);
assert.equal(layoutDay(spring, [span(-10, 10), span(1370, 1390)]).demand, 20);
assert.equal(layoutDay(clock.range("2026-03-30"), [span(1370, 1390)]).demand, 10);

const row = { taskId: "a", updatedAt: "r1", active: false, effectiveLane: "backlog", protectedLane: false };
const fixed = { ...row, taskId: "b", protectedLane: true, effectiveLane: "today" };
const queue = Array.from({ length: 20 }, (_, i) => String(i));
const initial = { ...newPlan("v1", queue), index: 6 };
assert.deepEqual(directions, { ArrowLeft: "later", ArrowRight: "asap", ArrowUp: "week", ArrowDown: "backlog" });
assert.deepEqual(recoverPlan(JSON.stringify(initial)), initial);
assert.equal(recoverPlan('{"version":"invalid","queue":[]}'), null);
assert.equal(choose(initial, { ...row, active: true }, "week"), initial);
assert.equal(protectedMove(fixed, "backlog"), true);
assert.equal(protectedMove(fixed, "later"), false);
const first = choose(initial, row, "later");
const next = choose(first, row, "week");
assert.deepEqual(undoChoice(next), first);
assert.equal(choicesById(next).size, 1);
const choices = choicesById(choose(next, fixed, "backlog"));
assert.deepEqual(estimateLoad([{ id: "a", estSeconds: 240 }, { id: "b", estSeconds: 120 }, { id: "a", estSeconds: 240 }],
  new Map([["a", row], ["b", fixed]]), choices), { today: 2, week: 6 });

// Exercise Matrix's actual drag handler, including delayed callbacks from a
// retired owner. A foreign pointer must not cancel the user's active drag.
function matrixDragRegression(makeDrag) {
  for (const end of ["pointercancel", "blur", "keydown", "pointerup", "cleanup"]) {
    const listeners = new Map(), selected = [], cancelDrag = { current: null };
    let removed = 0, target = null;
    const ghost = { inert: false, classList: { add() {} }, style: { setProperty() {} }, dataset: {},
      remove() { removed++; }, animate() { return { finished: Promise.reject(new Error("animation cancelled")) }; } };
    const card = { style: {}, getBoundingClientRect: () => ({ left: 0, top: 0, width: 100 }),
      cloneNode: () => ghost };
    const context = {
      disabled: false, cancelDrag, rows: new Map([["a", { active: false }]]), mode: "matrix",
      workspace: { current: { append() {} } },
      window: {
        addEventListener: (type, handler) => listeners.set(type, handler),
        removeEventListener: (type, handler) => { if (listeners.get(type) === handler) listeners.delete(type); },
        matchMedia: () => ({ matches: true }),
      },
      document: { elementFromPoint: () => ({ closest: () => ({ dataset: { matrixArea: "asap" } }) }) },
      setTarget: value => { target = value; }, areaFor: () => "unsorted",
      select: (id, area) => selected.push([id, area]),
    };
    const drag = makeDrag(context);
    const pointer = { pointerId: 1, button: 0, isPrimary: true, clientX: 0, clientY: 0,
      target: { closest: () => null }, currentTarget: card, preventDefault() {}, stopPropagation() {} };
    drag(pointer, "a");
    const retiredMove = listeners.get("pointermove"), retiredRelease = listeners.get("pointerup");
    retiredMove({ ...pointer, clientX: 70 });
    assert.equal(target, "asap");
    listeners.get("pointercancel")({ ...pointer, pointerId: 2 });
    assert.equal(listeners.size, 5, "unrelated pointer cancelled Matrix drag");
    retiredRelease({ ...pointer, pointerId: 2, clientX: 70 });
    assert.equal(selected.length, 0);
    if (end === "cleanup") cancelDrag.current();
    else listeners.get(end)({ ...pointer, clientX: 70, key: "Escape" });
    assert.equal(listeners.size, 0, end);
    assert.equal(target, null, end);
    assert.equal(card.style.opacity, "", end);
    assert.equal(removed, 1, end);
    assert.equal(selected.length, end === "pointerup" ? 1 : 0, end);
    if (end === "pointerup") assert.deepEqual(selected[0], ["a", "asap"]);
    // A callback already queued for the first drag must not mutate a new one.
    drag({ ...pointer, pointerId: 3 }, "a");
    retiredMove({ ...pointer, clientX: 70 });
    retiredRelease({ ...pointer, clientX: 70 });
    assert.equal(listeners.size, 5);
    assert.equal(target, null);
    assert.equal(selected.length, end === "pointerup" ? 1 : 0);
    cancelDrag.current();
    assert.equal(listeners.size, 0);
  }
}

const matrixView = readFileSync(new URL("../src/MatrixView.tsx", import.meta.url), "utf8");
const matrixDragSource = matrixView.slice(matrixView.indexOf("  function drag("), matrixView.indexOf("  function area("));
assert(matrixDragSource.includes("function drag("), "Matrix drag handler missing");
const matrixDragJs = ts.transpileModule(matrixDragSource,
  { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
matrixDragRegression(context => runInNewContext(matrixDragJs + "\n drag", context));
console.log("Matrix drag owner and retirement regression: PASS");

// A Quick Prioritize choice must survive navigation before the 190ms
// visual transition ends. Exercise the actual selection and persistence
// functions, with a controllable animation timer and in-memory storage.
function matrixChoiceRegression(makeHandlers) {
  for (const reduced of [false, true]) {
    const memory = new Map(), values = new Map(), timers = [];
    const storageKey = "narro.matrix.draft.test";
    const sessionStorage = { setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
    const plan = newPlan("v1", ["a", "b"]);
    const choicePending = { current: false }, timeout = { current: null };
    let nextPlan = plan, departing = null, modeAfter = "quick", focusCalls = 0;
    const context = {
      memory, sessionStorage, storageKey, plan, newPlan, choose, choicePending, timeout,
      rows: new Map([["a", { taskId:"a", updatedAt:"r1", active:false }]]),
      visible: new Map([["a", {}]]), snapshot: { version:"v1" },
      fixtureSnapshot: undefined, lock: { current:false }, disabled:false, mode:"quick",
      setError() {}, setStatus() {}, setPlan: value => { nextPlan = value; },
      setDeparting: value => { departing = value; },
      setMode: value => { modeAfter = value; },
      restoreMatrixFocus() { focusCalls++; },
      workspace: { current: { focus() { focusCalls++; } } },
      window: { matchMedia: () => ({ matches:reduced }), setTimeout(fn) { timers.push(fn); return timers.length; } },
    };
    const select = makeHandlers(context);
    select("a", "asap");
    // Simulate leaving immediately: only persisted data survives remount.
    assert.equal(nextPlan.index, 1, "accepted choice waits for animation");
    assert.equal(memory.get(storageKey)?.index, 1, "accepted choice lost on interruption");
    assert.equal(recoverPlan(values.get(storageKey))?.decisions[0]?.choice.priority, "asap");
    assert.equal(choicePending.current, true);
    select("a", "backlog"); // second same-render event cannot replace the accepted choice
    assert.equal(nextPlan.decisions.length, 1);
    assert.equal(nextPlan.decisions[0].choice.priority, "asap");
    if (!reduced) {
      assert.equal(departing.id, "a");
      assert.equal(departing.direction, "asap");
      assert.equal(timers.length, 1);
      assert.equal(focusCalls, 0);
      timers[0]();
    } else assert.equal(timers.length, 0);
    assert.equal(departing, null);
    assert.equal(modeAfter, "quick");
    assert.equal(nextPlan.index, 1);
    assert.equal(focusCalls, 1);
  }
}

const matrixPersistence = matrixView.slice(matrixView.indexOf("function persistPlan("), matrixView.indexOf("function details("));
const matrixSelection = matrixView.slice(matrixView.indexOf("  function select("), matrixView.indexOf("  function navigate("));
assert(matrixPersistence.includes("function persistPlan(") && matrixSelection.includes("function select("));
const matrixChoiceJs = ts.transpileModule(matrixPersistence + "\n" + matrixSelection,
  { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
matrixChoiceRegression(context => runInNewContext(matrixChoiceJs + "\n select", context));
console.log("Matrix accepted choice survives interrupted animation: PASS");

// Exercise mode-transition and exit focus against real availability logic.
function matrixFocusRegression(makeFocus) {
  for (const scenario of ["opener", "disabled", "hidden", "outside", "detached", "review"]) {
    const body = {}, external = {}, document = { body, activeElement:body };
    const make = () => ({
      isConnected:true, focus() { document.activeElement = this; },
      closest: () => null, matches: () => false, getClientRects: () => [1],
    });
    const opener = make(), root = make();
    root.contains = node => node === root || node === opener;
    if (scenario === "disabled") opener.matches = () => true;
    if (scenario === "hidden") opener.closest = () => ({});
    if (scenario === "outside") document.activeElement = external;
    if (scenario === "detached") root.isConnected = false;
    const context = { document, getComputedStyle: () => ({ visibility:"visible" }),
      workspace: { current:root }, opener: { current:opener } };
    const restore = makeFocus(context);
    restore(scenario === "review" ? null : opener);
    const expected = scenario === "outside" ? external : scenario === "detached" ? body
      : scenario === "opener" ? opener : root;
    assert.equal(document.activeElement, expected, scenario);
  }
}

const matrixFocusSource = matrixView.slice(matrixView.indexOf("  function restoreMatrixFocus("), matrixView.indexOf("  function exit("));
const focusHelpers = readFileSync(new URL("../src/focusReturn.ts", import.meta.url), "utf8").replace(/^export /gm, "");
const matrixFocusJs = ts.transpileModule(focusHelpers + "\n" + matrixFocusSource,
  { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
matrixFocusRegression(context => runInNewContext(matrixFocusJs + "\n restoreMatrixFocus", context));
assert(matrixView.includes('if (mode !== "matrix") restoreMatrixFocus();'), "Review transition must preserve external focus");
console.log("Matrix focus restoration and review transition: PASS");
