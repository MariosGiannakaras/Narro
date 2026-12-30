import fs from "node:fs";

function invariant(condition, message) {
  if (!condition) throw new Error(`Focus runtime visual harness contract failed: ${message}`);
}

const capture = fs.readFileSync("scripts/capture-focus-runtime.mjs", "utf8");
const nativeProbe = fs.readFileSync("scripts/read-focus-window-metadata.ps1", "utf8");
const nativeCapture = fs.readFileSync("scripts/capture-focus-window.ps1", "utf8");
const nativeSequence = fs.readFileSync("scripts/capture-focus-window-sequence.ps1", "utf8");
const nativeMotionSampler = fs.readFileSync("scripts/sample-focus-window-motion.ps1", "utf8");
const physicalSmoke = fs.readFileSync("scripts/verify-physical-validation-build.ps1", "utf8");
const driver = fs.readFileSync("src/focusRuntimeVisualDriver.ts", "utf8");
const rust = fs.readFileSync("src-tauri/src/lib.rs", "utf8");
const validator = fs.readFileSync("scripts/validate-focus-runtime-captures.mjs", "utf8");
const workflow = fs.readFileSync(".github/workflows/ci.yml", "utf8");
const ciConfig = JSON.parse(fs.readFileSync("src-tauri/tauri.ci.conf.json", "utf8"));
const physicalConfig = JSON.parse(fs.readFileSync("src-tauri/tauri.physical.conf.json", "utf8"));
const diagnosticConfig = JSON.parse(fs.readFileSync("src-tauri/tauri.diagnostic.conf.json", "utf8"));
const packageJson = fs.readFileSync("package.json", "utf8");
const performanceBatch = fs.readFileSync("scripts/run-m1-floating-performance-batch.ps1", "utf8");
const performanceScenario = fs.readFileSync("scripts/verify-m1-floating-performance-scenario.ps1", "utf8");

for (const required of [
  "NARRO_FOCUS_CAPTURE_DIR",
  "capture-focus-window.ps1",
  "panel-to-timer-runtime",
  "timer-to-panel-runtime",
  "read-focus-window-metadata.ps1",
]) invariant(capture.includes(required), `capture harness is missing ${required}`);

for (const required of ["GetWindowRect", "GetWindowRgnBox", "GetDpiForWindow", "Narro - Focus"]) {
  invariant(nativeProbe.includes(required), `native metadata probe is missing ${required}`);
}
for (const required of ["CopyFromScreen", "GetWindowRgnBox", "Narro - Focus"]) {
  invariant(nativeCapture.includes(required), `native screenshot capture is missing ${required}`);
}
for (const required of ["CopyFromScreen", "FrameCount", "IntervalMs", "GetWindowRect", "ReadyFile", "StopFile", "MaxDurationMs"]) {
  invariant(nativeSequence.includes(required), `native transition sequence capture is missing ${required}`);
}
for (const required of ["SampleCount", "IntervalMs", "GetWindowRect", "ReadyFile", "StopFile", "MaxDurationMs", "elapsedMs"]) {
  invariant(nativeMotionSampler.includes(required), `native motion sampler is missing ${required}`);
}
invariant(capture.includes("capture-focus-window-sequence.ps1"), "transition capture must use the single-process Win32 sequence probe");
invariant(capture.includes("sample-focus-window-motion.ps1"), "transition capture must run a high-frequency Win32 geometry sampler");
invariant(capture.includes("ack-") && capture.includes("sequence-ready.txt"), "capture harness must handshake with renderer checkpoints before state changes");
invariant(
  capture.includes('const stopFile = path.join(directory, "transition-settled.stop")')
    && capture.includes('"-StopFile", stopFile')
    && capture.includes("settled = await waitCheckpoint(endPhase)")
    && capture.includes('fs.writeFileSync(stopFile, "settled\\n")')
    && capture.indexOf("Promise.allSettled([sequenceFinished, motionFinished])") < capture.indexOf("settled = await waitCheckpoint(endPhase)")
    && capture.indexOf("const [sequenceResult, motionResult] = await probeResults") < capture.indexOf("if (settleFailure) throw settleFailure;"),
  "transition probes must stay alive until the renderer emits the real end checkpoint",
);
invariant(
  capture.includes("async function waitCheckpoint(phase, timeoutMs = 30000)"),
  "packaged runtime checkpoints need a bounded 30s hosted-runner readiness window",
);
invariant(
  driver.includes("const deadline = performance.now() + 30_000;"),
  "renderer capture acknowledgements need the same bounded 30s hosted-runner window as the capture harness",
);
for (const required of [
  "main_window_show",
  "focus_surface_exit_to_main",
  "present_focus_for_blitz",
  "focus_runtime_capture_checkpoint",
  "focus_runtime_capture_acknowledged",
  "focus_runtime_capture_seed_timer_placement",
  "waitForCaptureAck",
  "data-focus-compact-control",
  "Return to Focus Panel",
  "timerExpanded",
  "prefersReducedMotion",
]) invariant(driver.includes(required), `renderer capture driver is missing ${required}`);

invariant(
  driver.includes('invoke("present_focus_for_blitz", { reducedMotion: false })'),
  "packaged normal-motion runtime harness must pass the required native motion policy argument",
);

invariant(
  rust.includes("NARRO_FOCUS_CAPTURE_DIR")
    && rust.includes("focus_runtime_capture_checkpoint")
    && rust.includes("focus_runtime_capture_acknowledged")
    && rust.includes("focus_runtime_capture_seed_timer_placement")
    && rust.includes("safe_position_for_timer_region")
    && rust.includes("save_if_timer_visible")
    && rust.includes("FOCUS_RUNTIME_CAPTURE_DISABLED"),
  "Rust capture checkpoint must be environment-gated",
);

for (const required of [
  'validateSettled("focus-panel-runtime", "panel", 700)',
  'validateSettled("floating-timer-resting-runtime", "timerCompact", 56)',
  'validateSettled("floating-timer-runtime", "timerCompact", 110)',
  'validateSettled("floating-timer-expanded-runtime", "timerExpanded", 300)',
  'unintendedScrollers?.length === 0',
  "native.client.width",
  'presentation === "panel"',
  "native.region.height",
  "captured no native HWND movement",
  "standard-motion path captured fewer than two intermediate native HWND positions",
  "reduced-motion HWND transition took",
  "native HWND motion duration",
]) invariant(validator.includes(required), `runtime validator is missing ${required}`);

// D01: the old fixture used zero subtasks but assumed 110px. Keep all
// three independent HWND/PNG contracts and prove the same task's count change.
invariant(capture.includes('captureSettled("floating-timer-resting-runtime", "timer-resting", "timerCompact", 340, 56)')
  && capture.includes('captureSettled("floating-timer-runtime", "timer-compact", "timerCompact", 340, 110)')
  && capture.includes('captureSettled("floating-timer-expanded-runtime", "timer-expanded", "timerExpanded", 340, 300)'),
  "D01 capture must keep separate 56/110/300px states");
invariant(driver.includes('waitForTimerGeometry("timerCompact", taskId, 0, true)')
  && driver.includes('createListBoardSubtask({ taskId, listId, title:')
  && driver.includes('waitForTimerGeometry("timerCompact", taskId, 1, false)')
  && driver.includes('waitForTimerGeometry("timerExpanded", taskId, 1, false)')
  && driver.includes('snapshot.floatingTaskId === taskId')
  && driver.includes('snapshot.floatingSubtaskTotal === String(count)')
  && driver.includes('snapshot.floatingResting === String(resting)'),
  "D01 renderer driver must observe the persisted 0→1 subtask transition, identity and resting acknowledgment");
invariant(validator.includes('resting.dom.floatingTaskId === compact.dom.floatingTaskId')
  && validator.includes('capture.dom.floatingSubtaskTotal === count')
  && validator.includes('capture.dom.floatingResting === isResting'),
  "D01 validator must reject a wrong task or wrong state even when dimensions match");

// Cross-language phase contract: every renderer checkpoint/ack must be
// accepted by its corresponding native command, including the new resting phase.
const writeCommand = rust.slice(rust.indexOf("fn focus_runtime_capture_checkpoint("),
  rust.indexOf("fn focus_runtime_capture_acknowledged("));
const ackCommand = rust.slice(rust.indexOf("fn focus_runtime_capture_acknowledged("),
  rust.indexOf("fn focus_runtime_capture_seed_timer_placement("));
for (const [pattern, command] of [[/await checkpoint\("([^"]+)"/g, writeCommand],
  [/await waitForCaptureAck\("([^"]+)"/g, ackCommand]]) {
  const phases = [...driver.matchAll(pattern)].map(match => match[1]);
  invariant(phases.includes("timer-resting"), "resting checkpoint/ack missing");
  const allowlist = command.match(/if !matches!\(\s*phase\.as_str\(\),([\s\S]*?)\) \{/);
  invariant(allowlist, "native phase allowlist missing");
  for (const phase of phases) invariant(allowlist[1].includes(`"${phase}"`), `native command rejects renderer phase ${phase}`);
}
invariant(!ackCommand.match(/if !matches!\(\s*phase\.as_str\(\),([\s\S]*?)\) \{/)[1].includes('"complete"'),
  "terminal checkpoint must not require acknowledgment");

// Execute the actual polling function with deterministic fake files and clock.
// Terminal renderer errors must escape immediately, incomplete writes may retry.
const pollSource = capture.slice(capture.indexOf("async function waitCheckpoint("), capture.indexOf("async function captureSettled("));
const makePoll = new Function("fs", "checkpointPath", "Date", "sleep", pollSource + "\nreturn waitCheckpoint;");
async function runCheckpointCase(mode) {
  let now = 0, sleeps = 0;
  const fs = {
    existsSync: name => mode === "terminal" ? name === "complete"
      : mode === "early-complete" ? name === "complete"
      : mode === "partial" ? name === "timer-resting" : false,
    readFileSync: name => mode === "terminal" ? JSON.stringify({ phase: "complete", error: "FOCUS_RUNTIME_CAPTURE_INVALID_PHASE" })
      : mode === "early-complete" ? JSON.stringify({ phase: "complete", snapshot: {} })
      : sleeps === 0 ? "{" : JSON.stringify({ phase: name, snapshot: { ready: true } }),
  };
  const wait = makePoll(fs, name => name, { now: () => now }, async ms => { now += ms; sleeps++; });
  let result, failure;
  try { result = await wait("timer-resting", 100); } catch (error) { failure = error; }
  if (mode === "terminal") invariant(failure?.message.includes("FOCUS_RUNTIME_CAPTURE_INVALID_PHASE") && sleeps === 0, "terminal renderer error was retried/masked");
  else if (mode === "early-complete") invariant(failure?.message.includes("completed without required checkpoint") && sleeps === 0, "missing required phase was masked");
  else if (mode === "partial") invariant(result?.snapshot.ready && sleeps === 1, "partial checkpoint write did not recover");
  else invariant(failure?.message.includes("did not become ready within 100ms") && sleeps === 4, "missing checkpoint did not time out");
}
for (const mode of ["terminal", "early-complete", "partial", "missing"]) await runCheckpointCase(mode);
invariant(driver.includes('typeof error === "object" ? JSON.stringify(error)'), "structured native error must retain its code/message");

const ciWindows = ciConfig.app?.windows ?? [];
invariant(ciWindows.length === 2, "CI config must preserve both production window definitions when overriding the windows array");
const mainWindow = ciWindows.find((window) => window.label === "main");
const focusWindow = ciWindows.find((window) => window.label === "focusSurface");
invariant(mainWindow?.url === "index.html", "CI config must preserve the production Main document URL");
invariant(
  focusWindow?.url === "focus.html?runtimeVisual=1",
  "CI-only Focus URL must activate the native packaged visual driver",
);
invariant(
  ciWindows.every((window) => window.additionalBrowserArgs === undefined),
  "packaged runtime capture must not depend on WebView2 DevTools arguments",
);

invariant(
  performanceBatch.includes('Join-Path $PSScriptRoot "verify-m1-floating-performance-scenario.ps1"')
    && performanceBatch.includes("scenario-preflight.json")
    && performanceBatch.includes("scenarioPreflightValidatedForEveryRun"),
  "M1 performance batch must gate every measurement on the physical floating-only scenario preflight",
);
for (const required of [
  "Main HWND still exists; use Destroy Main, not Hide Main",
  "expected exactly one Narro - Focus top-level HWND",
  "Focus native region height does not match compact Timer 110px height at current DPI",
  "multiple narro.exe processes are running",
]) {
  invariant(performanceScenario.includes(required), `M1 performance scenario preflight is missing ${required}`);
}
invariant(packageJson.includes('"test:focus-runtime-visual-harness"'), "frontend preflight contract test is not registered");
invariant(packageJson.includes('"test:focus-runtime-visual:windows"'), "packaged runtime visual command is not registered");
invariant(
  packageJson.includes('"tauri:physical-ci": "tauri build --config src-tauri/tauri.physical.conf.json"'),
  "physical validation build must use the production-window config overlay",
);
invariant(
  packageJson.includes('"tauri:diagnostic-ci": "tauri build --no-bundle --config src-tauri/tauri.diagnostic.conf.json"'),
  "M1 diagnostic build must use the isolated Main-diagnostics/product-Focus config without bundling",
);
invariant(
  physicalConfig.build?.beforeBuildCommand === "node scripts/build-physical-frontend.mjs"
    && physicalConfig.build?.frontendDist === "../dist-physical"
    && JSON.stringify(physicalConfig.build?.features) === '["physical-observability"]'
    && physicalConfig.app === undefined,
  "physical tracing must use separate build inputs while preserving production windows/URLs",
);
const diagnosticWindows = diagnosticConfig.app?.windows ?? [];
const diagnosticMain = diagnosticWindows.find((window) => window.label === "main");
const diagnosticFocus = diagnosticWindows.find((window) => window.label === "focusSurface");
invariant(
  diagnosticConfig.build?.beforeBuildCommand === null
    && diagnosticWindows.length === 2
    && diagnosticMain?.url === "index.html?diagnostics=1"
    && diagnosticFocus?.url === "focus.html"
    && !JSON.stringify(diagnosticConfig).includes("runtimeVisual"),
  "M1 diagnostic config must enable Main diagnostics while retaining the real non-instrumented product Focus surface",
);
invariant(
  diagnosticConfig.identifier === "com.mariosg.Narro.M1Diagnostic",
  "M1 diagnostic config must use an isolated Tauri identifier so it cannot open the production Narro app-data/WebView namespace",
);
const buildIndex = workflow.indexOf("- name: Build Tauri Release");
const captureIndex = workflow.indexOf("- name: Capture Packaged Focus Runtime");
const uploadIndex = workflow.indexOf("name: narro-m7-focus-runtime-visual");
const physicalBuildIndex = workflow.indexOf("- name: Build Physical Validation Release");
const physicalUploadIndex = workflow.indexOf("name: narro-m7-physical-windows-x64");
invariant(buildIndex >= 0 && captureIndex > buildIndex, "packaged runtime capture must run after the instrumented Tauri release build");
invariant(uploadIndex > captureIndex, "packaged runtime visual artifact must be uploaded after capture");
invariant(
  physicalBuildIndex > uploadIndex
    && workflow.includes('$env:CARGO_TARGET_DIR = Join-Path $PWD "src-tauri/target-physical"')
    && workflow.includes("npm run ci:bundle:physical"),
  "physical release must be rebuilt after capture into an isolated target directory",
);
invariant(
  physicalUploadIndex > physicalBuildIndex
    && workflow.includes("src-tauri/target-physical/release/narro.exe")
    && !workflow.includes("name: narro-m1-runtime-harness-windows-x64"),
  "physical artifact must upload only the production-config isolated build, never the instrumented capture executable",
);
const physicalVerifyIndex = workflow.indexOf("- name: Verify Physical Validation Build");
invariant(
  physicalVerifyIndex > physicalBuildIndex
    && physicalVerifyIndex < physicalUploadIndex
    && workflow.includes("scripts/verify-physical-validation-build.ps1"),
  "physical production-config executable must pass an isolated-profile smoke check before upload",
);
const diagnosticBuildIndex = workflow.indexOf("- name: Build M1 Diagnostic Validation Release");
const diagnosticStorageVerifyIndex = workflow.indexOf("- name: Verify M1 Diagnostic Storage Isolation");
const diagnosticUploadIndex = workflow.indexOf("name: narro-m1-diagnostic-windows-x64");
invariant(
  diagnosticBuildIndex > physicalUploadIndex
    && workflow.includes("npm run tauri:diagnostic-ci"),
  "diagnostic build must run only after the production physical artifact is verified and uploaded",
);
invariant(
  diagnosticStorageVerifyIndex > diagnosticBuildIndex
    && diagnosticStorageVerifyIndex < diagnosticUploadIndex
    && workflow.includes("scripts/verify-m1-diagnostic-storage-isolation.ps1")
    && workflow.includes("-ResetDiagnosticData"),
  "diagnostic executable must prove real resolved AppData isolation on Windows before artifact upload",
);
invariant(
  diagnosticUploadIndex > diagnosticBuildIndex
    && workflow.includes("src-tauri/target/release/narro.exe")
    && workflow.includes("scripts/measure-floating.ps1")
    && workflow.includes("scripts/run-m1-floating-performance-batch.ps1")
    && workflow.includes("scripts/verify-m1-floating-performance-scenario.ps1")
    && workflow.includes("docs/M1_FLOATING_PERFORMANCE_MEASUREMENT.md"),
  "diagnostic artifact must contain the current raw executable plus the single-run and batched physical performance procedures",
);
for (const required of [
  "NARRO_FOCUS_CAPTURE_DIR",
  'Filter "checkpoint-*.json"',
  "runtimeVisual instrumentation",
  "stayed free of CI runtimeVisual checkpoints",
]) {
  invariant(physicalSmoke.includes(required), `physical artifact smoke check is missing ${required}`);
}
invariant(
  !physicalSmoke.includes("APPDATA")
    && !physicalSmoke.includes("LOCALAPPDATA")
    && !physicalSmoke.includes("narro.db"),
  "physical artifact smoke must verify the renderer activation boundary directly instead of assuming Windows app-data redirection",
);
console.log("Focus packaged-runtime visual harness contracts passed.");
