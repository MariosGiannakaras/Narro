import fs from "node:fs";
import vm from "node:vm";
import ts from "typescript";

const read = (path) => fs.readFileSync(path, "utf8");
const invariant = (condition, message) => {
  if (!condition) throw new Error(`Floating Timer collapsed contract failed: ${message}`);
};

const tauriConfig = JSON.parse(read("src-tauri/tauri.conf.json"));
const region = read("src-tauri/src/timer_region.rs");
const coordinator = read("src/FocusSurfaceCoordinator.tsx");
const foundation = read("src/FloatingTimerFoundation.tsx");
const presentationFrame = read("src/presentationFrame.ts");
const subtasks = read("src/FocusLiveSubtasks.tsx");
const css = read("src/floatingTimerFoundation.css");
const timerPresentation = read("src/focusTimerPresentation.ts");
const panel = read("src/FocusPanel.tsx");
const fixture = read("src/floatingTimerVisualFixture.tsx");
const fixtureHtml = read("floating-timer-fixture.html");
const vite = read("vite.config.ts");
const capture = read("scripts/capture-floating-timer-fixtures.ps1");
const validator = read("scripts/validate-floating-timer-captures.mjs");
const pkg = JSON.parse(read("package.json"));

const focusWindow = tauriConfig.app.windows.find((window) => window.label === "focusSurface");
invariant(
  focusWindow?.width === 340 && focusWindow?.height === 700 && focusWindow?.url === "focus.html",
  "collapsed Timer must live inside the fixed 340x700 focusSurface host",
);
invariant(
  region.includes("TIMER_COMPACT_HEIGHT_LOGICAL: f64 = 110.0"),
  "collapsed Timer native region must remain 340x110 logical px",
);
invariant(
  coordinator.includes('controlledExpanded={presentation === "timerExpanded"}')
    && coordinator.includes("onRequestExpanded={requestTimerExpanded}"),
  "coordinator must own committed compact/expanded presentation state",
);
invariant(
  foundation.includes('getFocusBoardSnapshot({ kind: "all" })'),
  "collapsed Timer must read the authoritative task/list projection",
);
invariant(
  foundation.includes("sharedTimerProjection !== undefined")
    && foundation.includes("applyTimerSessionProjection"),
  "production Timer must consume the coordinator-owned timer projection",
);
invariant(
  foundation.includes("const liveTaskId = timer?.runtime.timer.task_id ?? null"),
  "collapsed Timer must derive live task identity from authoritative timer state",
);
invariant(
  foundation.includes("focusTimerPresentation(timer.runtime.timer)")
    && panel.includes('from "./focusTimerPresentation"'),
  "Panel and Timer must share one timer-presentation formatter",
);

for (const needle of [
  'data-floating-task-title="true"',
  'data-floating-live-timer="true"',
  'data-timer-numerals="true"',
  'data-floating-expanded={expanded ? "true" : "false"}',
]) {
  invariant(foundation.includes(needle), `collapsed hierarchy marker ${needle} is missing`);
}
for (const needle of [
  'data-floating-subtask-progress="true"',
  'data-floating-subtask-count="true"',
  'data-floating-subtask-control="add"',
  'data-floating-subtask-control="expand"',
]) {
  invariant(subtasks.includes(needle), `collapsed subtask marker ${needle} is missing`);
}

invariant(
  foundation.includes('key="timer-heading"')
    && foundation.includes('className="floating-timer-foundation__heading"')
    && foundation.includes('data-floating-actions-controller="true"')
    && foundation.includes('data-floating-compact-actions={compactActionsVisible ? "true" : "false"}')
    && foundation.includes('(!expanded && !compactActionsVisible)')
    && !foundation.includes("{!regionExpanded || !liveTask || !timer ? ("),
  "collapsed mode must retain one action controller, revealing it on hover/focus and keeping resting actions inert",
);
for (const forbidden of ["Date.now(", "performance.now(", "setInterval("]) {
  invariant(!foundation.includes(forbidden), `renderer must not create a duplicate timer clock through ${forbidden}`);
}
invariant(
  foundation.includes('import { waitForPresentedFrame') 
    && presentationFrame.includes("export function waitForPresentedFrame(): Promise<void>")
    && presentationFrame.includes("export function waitForPresentedFrameWithin(timeoutMs: number)")
    && presentationFrame.includes("export async function waitForPresentedFrameOrThrow(timeoutMs = 1_500)")
    && presentationFrame.includes("window.cancelAnimationFrame(firstFrame)")
    && presentationFrame.includes("window.cancelAnimationFrame(secondFrame)")
    && presentationFrame.includes("window.clearTimeout(timeout)")
    && presentationFrame.includes("Math.max(0, timeoutMs)")
    && presentationFrame.includes('throw new Error("Focus presentation did not paint within the recovery deadline.")')
    && !presentationFrame.includes("setInterval("),
  "presentation preparation must use shared finite painted-frame barriers and cancel callbacks on a bounded hidden-WebView timeout",
);

for (const needle of [
  'timer.state === "break"',
  'timer.state === "time_up"',
  'timer.state === "overtime_running"',
  'timer.mode?.kind === "count_up"',
  'timer.mode?.kind === "pomodoro"',
]) {
  invariant(timerPresentation.includes(needle), `shared timer presentation is missing ${needle}`);
}

// Finding35: the label must be visible, not only an aria-label on the 00:00 clock.
invariant(foundation.includes('const timeUp = timer?.runtime.timer.state === "time_up"')
  && foundation.includes('data-floating-time-up-label="true"')
  && foundation.includes("Time's Up")
  && css.includes(".floating-timer-foundation__time-up {")
  && css.includes("color: var(--color-overtime);"),
  "Floating Time's Up must retain an explicit visible status without changing timer authority");
invariant(fixture.includes('requestedState === "time-up-compact"')
  && fixture.includes('requestedState === "time-up-expanded"')
  && capture.includes('"time-up-compact", "time-up-expanded"')
  && validator.includes('contract.timeUpLabelFits')
  && validator.includes('contract.timeUpLabelText === "Time\'s Up"'),
  "Finding35 must exercise visible nonclipped status in compact/expanded Edge captures");
// Exercise the real key handler, including browser Tab admission after Escape.
const keys = foundation.split("onKeyDown={(event) => {")[1].split("onBlurCapture=")[0].trim();
const keyScript = ts.transpileModule("((event) => {" + keys.slice(0, -1) + ")", {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
}).outputText;
let focused = false, hovered = true, prevented = false;
const heading = { focus() { focused = true; } };
const context = {
  expanded: false, resizePending: false, compactActionsVisible: true,
  flushSync: callback => callback(),
  setCompactFocused: value => { context.compactActionsVisible = value; },
  setCompactHovered: value => { hovered = value; },
};
const keyDown = vm.runInNewContext(keyScript, context);
const escape = {
  key: "Escape", target: { closest: () => true }, currentTarget: { querySelector: () => heading },
  preventDefault: () => { prevented = true; }, stopPropagation: () => {},
};
keyDown({ ...escape, defaultPrevented: true });
keyDown({ ...escape, target: { closest: () => false } });
invariant(!prevented && !focused, "Escape in another editor must remain local");
keyDown(escape);
invariant(prevented && focused && !hovered && !context.compactActionsVisible, "Escape must dismiss and focus the heading");
keyDown({ ...escape, target: heading, key: "Tab" });
invariant(context.compactActionsVisible, "Tab must restore keyboard access after dismissal");

invariant(region.includes("TIMER_RESTING_HEIGHT_LOGICAL: f64 = 56.0")
  && css.includes('data-floating-resting="true"] {\n  height: 56px;')
  && fixture.includes('requestedState === "resting"'),
  "native, renderer and fixture must share the resting geometry");
const effect = foundation.slice(foundation.indexOf("  const canRest ="), foundation.indexOf("  const liveTimer = timer ?"));
const schedule = ts.transpileModule("(function(liveTask, compactActionsVisible) {" + effect + "})", {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
}).outputText;
const pending = [], results = [], issued = [];
const queue = { current: Promise.resolve() };
let release, cleanup;
const run = vm.runInNewContext(schedule, {
  boardError: null, timerError: null, resizeError: null, transitionError: null, shortcutStatus: null,
  controlledExpanded: false, expanded: false, fixtureMode: false, presentationActive: true,
  resizePending: false, transitionPending: false, liveTaskId: "task", compactQueue: queue,
  useEffect: fn => { cleanup = fn(); },
  setTimerResting: value => {
    issued.push(value);
    if (issued.length === 1) return new Promise(resolve => { release = resolve; });
    if (issued.length === 2) throw { code: "FOCUS_PRESENTATION_BUSY" };
    return value;
  },
  setResting: value => results.push(value), setRestingError: error => invariant(!error, "unexpected IPC error"),
  window: { setTimeout: fn => pending.push(fn), clearTimeout() {} },
});
const zero = { subtaskTotalCount: 0 };
run(zero, false);
pending.shift()();
await Promise.resolve();
cleanup();
run(zero, true);
pending.shift()();
release(true);
await queue.current;
pending.shift()();
await queue.current;
invariant(issued.join() === "true,false,false" && results.join() === "false",
  "late shrink must not replace hover, busy native command must retry");
for (const count of [0, 1, 0]) {
  cleanup();
  run({ subtaskTotalCount: count }, false);
  pending.shift()();
  await queue.current;
}
invariant(results.join() === "false,true,false,true", "0 to 1 to 0 must restore the short Timer");
const compactRows = css.match(/grid-template-rows: (26)px (32)px (32)px;\s*row-gap: var\(--space-1\);/);
const geometry = read("src/geometry.css");
const space1 = Number(geometry.match(/--space-1:\s*([\d.]+)rem;/)?.[1]) * 16;
const shell = css.match(/\.floating-timer-foundation\s*\{([^}]+)\}/)?.[1] ?? "";
const blockPadding = Number(shell.match(/padding:\s*(\d+)px var\(--compact-card-inset\);/)?.[1]);
const border = Number(shell.match(/border:\s*(\d+)px solid /)?.[1]);
invariant(compactRows && compactRows.slice(1, 4).reduce((sum, n) => sum + Number(n), 0)
  + 2 * space1 + 2 * (blockPadding + border) === 110,
  "heading, six actions and subtask controls must fit the native summary height");
invariant(!css.includes('[data-floating-compact-actions="true"] .floating-timer-foundation__heading')
  && !foundation.includes("__drag-handle") && foundation.includes('event.key === "Escape"')
  && foundation.includes('event.key === "Tab"') && foundation.includes("heading.focus("),
  "hover and keyboard must retain the title and clock, Escape returns to the heading");
const floatingButtons = read("src/FocusLiveActions.tsx").split('aria-label="Floating Timer actions">')[1].split("</div>")[0];
invariant([...floatingButtons.matchAll(/action="([\w-]+)"/g)].map(match => match[1]).filter(x => x !== "extend").join(",")
  === "break,notes,pause-resume,skip,done,return-to-panel",
  "D02 button order must also be keyboard order");
invariant(css.includes("height: 110px"), "collapsed surface must retain 110px product height");
invariant(css.includes("border-radius: 16px"), "collapsed shell must use the calibrated 15-17px source family");
invariant(css.includes("grid-template-columns: minmax(0, 1fr) 10ch"), "fixed compact timer accommodates signed HH:MM:SS");
invariant(css.includes('data-floating-timer-overtime="true"'), "B67 Floating warning-state CSS");
invariant(css.includes('.floating-timer-foundation__timer[data-floating-timer-overtime="true"] {\n  color: var(--color-overtime);\n}'),
  "B67 overtime warning color must apply in ordinary Floating state, not just clipping");
invariant(css.includes('.floating-timer-foundation[data-floating-resize-phase="clipping"] .floating-timer-foundation__actions-wrap {\n  transition: none;\n}'),
  "M7 native clipping must suppress transient action crossfade without changing ordinary hover");
invariant(!/^\.floating-timer-foundation__actions-wrap \{\n  transition: none;\n\}/m.test(css),
  "Global no-transition on Floating actions would erase normal hover crossfade");
invariant(css.includes("grid-template-columns: 28px minmax(0, 1fr) 32px 32px"), "collapsed subtask row geometry differs");
invariant(css.includes("font-variant-numeric: tabular-nums"), "timer/progress numerals must remain stable");
invariant(
  !/animation\s*:\s*[^;]*infinite/.test(css)
    && css.includes("animation: floating-timer-attention 720ms ease-out 1;")
    && css.includes("@media (prefers-reduced-motion: reduce)"),
  "collapsed Timer may only use finite reduced-motion-safe attention animation",
);

invariant(fixtureHtml.includes("/src/floatingTimerVisualFixture.tsx"), "Floating Timer fixture entry module is missing");
invariant(vite.includes('floatingTimerFixture: "floating-timer-fixture.html"'), "Vite Floating Timer fixture input is missing");
invariant(fixture.includes('dataset.floatingTimerFixtureReady = "true"'), "Floating Timer fixture readiness marker is missing");
invariant(fixture.includes('fixtureState === "expanded"'), "fixture must retain distinct collapsed and expanded states");
invariant(capture.includes('foreach ($state in @("collapsed", "expanded", "time-up-compact", "time-up-expanded"))'),
  "Windows capture must cover ordinary and Time's Up compact/expanded states");
invariant(validator.includes("collapsed timer must be exactly 340x110"), "collapsed geometry validation is missing");
// Actual Windows CI once saved a time-up-expanded-light DOM with an empty
// React #root as a visual PASS. Never accept HTML merely for being non-empty.
// Match the already-established bounded Edge readiness capture pattern.
invariant(capture.includes('$readyMarker = \'data-floating-timer-fixture-ready="true"\'')
  && capture.includes('$contractMarker = \'<script id="floating-timer-visual-contract" type="application/json">\'')
  && capture.includes('$maxReadyAttempts = 4')
  && capture.includes('$isReady = $domText.Contains($readyMarker) -and $domText.Contains($contractMarker)')
  && capture.includes('if (-not $isReady)')
  && capture.includes('throw "Floating Timer \'$label\' never produced a real ready marker and geometry contract')
  && capture.includes('Remove-Item -LiteralPath $screenshot -Force -ErrorAction SilentlyContinue')
  && capture.includes('$state in @("collapsed", "expanded", "time-up-compact", "time-up-expanded")'),
  "Floating Edge captures must require real React readiness and geometry contract across every state, with bounded rerun only for an early DOM");

invariant(
  pkg.scripts["preflight:frontend"].includes("npm run test:ui-floating-collapsed"),
  "frontend preflight must run collapsed Timer coverage",
);
invariant(
  pkg.scripts["test:visual-regression:windows"].includes("capture-floating-timer-fixtures.ps1")
    && pkg.scripts["test:visual-regression:windows"].includes("validate-floating-timer-captures.mjs"),
  "Windows visual regression must preserve Timer fixtures",
);

console.log("Floating Timer collapsed single-host product contracts passed.");

const readyCapture = read("scripts/capture-ready-fixture-cdp.mjs");
invariant(capture.includes('"--kind=floating-lifecycle"')
  && readyCapture.includes("floatingTimerCompactFocusReady")
  && readyCapture.includes("floatingTimerFixtureError")
  && readyCapture.includes("value.floatingContract === true"),
  "Interactive Floating Timer capture must wait for semantic readiness and retain renderer diagnostics");
