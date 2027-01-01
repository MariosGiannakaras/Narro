import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = new URL("../", import.meta.url);
const read = (relative) => fs.readFileSync(new URL(relative, root), "utf8").replace(/\r\n/g, "\n");

function requireText(haystack, needle, label) {
  if (!haystack.includes(needle)) throw new Error(`Missing ${label}: ${needle}`);
}

const html = read("visual-fixtures.html");
const source = read("src/visualFixtures.tsx");
const css = read("src/visualFixtures.css");
const vite = read("vite.config.ts");
const capture = read("scripts/capture-visual-fixtures.ps1");
const validator = read("scripts/validate-visual-fixtures.mjs");
// Catch syntax failures before Windows runs the expensive screenshot batch.
execFileSync(process.execPath, ["--check", fileURLToPath(new URL("scripts/validate-visual-fixtures.mjs", root))], { stdio: "inherit" });
const readyCapture = read("scripts/capture-ready-fixture-cdp.mjs");

for (const baseline of ["tests/visual-fixtures/light.json", "tests/visual-fixtures/dark.json"]) {
  const parsed = JSON.parse(read(baseline));
  if (parsed.viewport?.width !== 1280 || parsed.viewport?.height !== 720) {
    throw new Error(`${baseline} must retain the deterministic 1280x720 viewport contract.`);
  }
}

for (const [haystack, needle, label] of [
  [html, '/src/visualFixtures.tsx', "fixture entry module"],
  [source, 'data-visual-fixture="foundation"', "foundation fixture identity"],
  [source, 'fixture === "app-shell"', "app-shell fixture selection"],
  [source, 'fixture === "home"', "Home fixture selection"],
  [source, 'homeContent={<ShellPlaceholderFixture />}', "app-shell fixture rendering without runtime IPC"],
  [source, 'fixtureSnapshot={homeFixtureSnapshot}', "deterministic Home fixture data"],
  [source, 'dataset.visualFixtureReady = "true"', "fixture ready signal"],
  [source, 'id = "visual-contract"', "serialized visual contract"],
  [source, 'data-timer-numerals="true"', "tabular timer coverage"],
  [source, "function readLayoutViewport()", "measured DOM layout viewport helper"],
  [source, "width: window.innerWidth", "measured DOM layout viewport width"],
  [source, "height: window.innerHeight", "measured DOM layout viewport height"],
  [source, "layoutViewport: readLayoutViewport()", "modal layout viewport serialization"],
  [css, "width: 48rem;", "fixed foundation panel width"],
  [css, "height: 30rem;", "fixed foundation panel height"],
  [css, ".visual-fixture-body .app-shell--fixture", "app-shell capture placement"],
  [vite, 'visualFixtures: "visual-fixtures.html"', "Vite fixture build input"],
  [capture, "--window-size=$ViewportWidth,$ViewportHeight", "explicit Edge capture dimensions"],
  [capture, '[int]$ViewportWidth = 1280', "unchanged standard capture width"],
  [capture, '"list-board-wide"', "wide production Board capture"],
  [source, "wideBoardGeometry()", "rendered wide Board geometry"],
  [source, 'if (fixture === "list-board" || fixture === "list-board-wide") return <ListBoardFixture aggregate={false} />;', "wide and narrow individual Board share actual target"],
  [capture, '"--kind=wide-board"', "wide capture uses actual CDP viewport rather than outer window size"],
  [readyCapture, "wideBoard ? { width: 1920, height: 1080 }", "wide CSS viewport"],
  [readyCapture, 'command("Emulation.setDeviceMetricsOverride", { ...viewport, deviceScaleFactor: 1, mobile: false })', "exact CSS viewport before fixture navigation"],
  [readyCapture, "contract.viewport?.width !== viewport.width || contract.viewport?.height !== viewport.height", "actual wide fixture identity and viewport admission"],
  [validator, "wide Board lane/card containment differs", "strict wide Board containment"],
  [validator, "validateListBoardFixture(theme, false, true);", "wide Work fixture validates the individual target and singular Done group"],
  [source, "utilityControls:", "actual Search/Settings icon hitbox and accessible label capture"],
  [validator, 'control.text === "" && control.iconHidden && control.iconNonfocusable', "rendered icon-only utility contract"],
  [capture, "--user-data-dir=", "isolated Edge profile"],
  [capture, "--screenshot=", "real screenshot capture"],
  [capture, "--dump-dom", "captured DOM output"],
  [capture, '$fixtures = @(', "fixture capture list"],
  [capture, '"app-shell"', "app-shell capture entry"],
  [capture, '"home"', "Home capture entry"],
  [capture, '$fixtureUrl = "$baseUrl/visual-fixtures.html?theme=$theme&fixture=$fixture"', "generic fixture Edge URL"],
  [capture, '$fixtureScreenshot = Join-Path $outputPath "$fixtureLabel.png"', "generic fixture screenshot artifact"],
  [validator, 'data-app-shell="main"', "captured app-shell identity validation"],
  [validator, 'data-home-dashboard="main"', "captured Home identity validation"],
  [validator, 'shell.shell?.width === 960 && shell.shell?.height === 560', "app-shell geometry validation"],
  [validator, "contract.backdrop === false", "nonmodal editor must not dim Home"],
  [validator, "contract.bounds.right <= contract.layoutViewport.width + 1", "editor DOM viewport width containment"],
  [validator, "contract.bounds.bottom <= contract.layoutViewport.height + 1", "editor DOM viewport height containment"],
  [validator, "Home light/dark geometry differs", "Home theme geometry parity check"],
  [validator, "Captured visual fixture contracts: PASS", "captured contract validation"],
]) {
  requireText(haystack, needle, label);
}

if (
  validator.includes("contract.backdrop.width === expectedCapture.width")
  || validator.includes("contract.backdrop.height === expectedCapture.height")
) {
  throw new Error("Overlay geometry must be validated against the measured DOM layout viewport, not PNG capture dimensions.");
}

console.log("Visual fixture harness contract checks passed.");

requireText(source, "function calendarGeometry()", "actual Calendar interactions and block geometry");
requireText(source, "function matrixGeometry()", "actual Matrix stage/review/discard behavior");
requireText(source, "calendar: calendarFixtures[mode]", "deterministic real Calendar read-only data through ListBoard");
requireText(source, "matrix: matrixFixtureSnapshot", "deterministic real Matrix read-only data through ListBoard");
for (const name of ["calendar-day", "calendar-week", "matrix", "matrix-review"]) requireText(capture, '"' + name + '"', "planning visual fixture");
requireText(validator, "rendered Calendar", "Calendar actual contract validation");
for (const name of ["compositionPreserved", "consumedEscapePreserved"]) {
  requireText(source, name, "Calendar actual draft Escape regression");
  requireText(validator, '"' + name + '"', "Calendar required Escape regression evidence");
}
requireText(validator, "rendered Matrix", "Matrix actual contract validation");
requireText(read("src/useCalendarData.ts"), "if (fixture || lock.current || readError) return false;", "Calendar fixture cannot invoke native writes");
requireText(read("src/MatrixView.tsx"), "if (fixtureSnapshot || lock.current || disabled", "Matrix fixture cannot invoke native writes");

requireText(source, "function routinesGeometry()", "actual Routines tabs, search, cancellation and panel containment");
requireText(source, "fixtureRows={routineRows}", "deterministic real Routines read-only data");
requireText(source, "<HabitRoutinesView", "shared production Habit routines view");
requireText(read("src/RoutinesPanel.tsx"), "if (fixtureRows || busy.current || readError) return;", "Routines fixture cannot invoke native writes");
for (const name of ["routines-tasks", "routines-habits"]) requireText(capture, '"' + name + '"', "Routines visual fixture");
requireText(validator, "rendered Routines", "Routines actual contract validation");
requireText(readyCapture, "readyFixtureCompletionDeadline(options.kind, deadline, timings.navigatedAt)", "bounded wide Board render phase after navigation");

requireText(source, "fixturePlanning={{ initialView: view", "actual planning views mount in the production Board header");
requireText(source, "scrollEndReachable", "Calendar internal scrolling reaches end");
requireText(source, "localScrollReachable", "Matrix area internal scrolling reaches end");
requireText(validator, '"verticallyContained"', "actual planning scrollport containment");
requireText(read("src/ListBoard.tsx"), "fixture={planningFixture?.calendar}", "actual Calendar read-only fixture wiring");
requireText(read("src/ListBoard.tsx"), "fixtureSnapshot={planningFixture?.matrix}", "actual Matrix read-only fixture wiring");
requireText(source, "planningSwitchGeometry", "rapid real Board/Calendar/Matrix navigation without native writes");

requireText(read("src/ListBoard.tsx"), "if (error) return <BoardReadState error={error} errorRef={boardErrorRef} />", "shared authoritative Board error presentation");
requireText(read("src/ListBoard.tsx"), "if (!snapshot) return <BoardReadState error={null} />", "shared loading presentation, not an empty Board");
requireText(source, "function boardReadGeometry()", "actual empty, loading and error state contracts");
requireText(source, "const filteredEmpty =", "actual zero-match distinction");
requireText(source, "const rapidToggle =", "repeated real filter disclosure retains selection");
requireText(validator, "reduced motion contract differs", "computed reduced-motion and displacement acceptance");
for (const name of ["board-empty", "board-loading", "board-error", "board-filters-reduced"]) requireText(capture, '"' + name + '"', "Board read or motion capture");

requireText(source, "function mainTypeGeometry()", "computed Main navigation and task typography, Greek/Latin glyph widths");
requireText(source, "initialBlockVisible", "actual first working block visible after initial Calendar scroll");
requireText(validator, '"initialBlockVisible"', "Calendar working block admission");
requireText(validator, "Main task/nav typography or glyph metrics differs", "actual type role validation");

requireText(source, "function longBoardGeometry()", "actual bilingual and long-token Board title containment");
requireText(source, "function inlineBoardGeometry()", "real controlled inline forms and committed state checks");
requireText(source, "<InlineCreateEditor", "shared production create form");
requireText(read("src/TaskCard.tsx"), "dismissed && document.activeElement === document.body", "local title focus restoration only when focus was lost");
requireText(validator, "real inline control", "actual title/create/commit interaction admission");
requireText(validator, "bilingual/long-token title geometry differs", "full accessible title and two-line containment");
for (const name of ["board-long-titles", "board-inline", "board-inline-reduced"]) requireText(capture, '"' + name + '"', "Board title/inline visual capture");
requireText(source, "node.getAnimations({ subtree: true })", "actual completion feedback animation inspection");
for (const name of ["createTitleCompositionPreserved", "createEstimateCompositionPreserved",
  "interruptedCreate", "completionSingleIntent", "refreshNoReplay", "remountNoReplay"]) {
  requireText(source, name, "actual R5 interrupted interaction or completion replay check");
  requireText(validator, '"' + name + '"', "R5 rendered regression admission");
}
