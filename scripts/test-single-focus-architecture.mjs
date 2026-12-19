import { existsSync, readFileSync } from "node:fs";

const read = (path) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");
const invariant = (condition, message) => {
  if (!condition) throw new Error(`Single-Focus architecture contract failed: ${message}`);
};

const config = JSON.parse(read("src-tauri/tauri.conf.json"));
const capability = JSON.parse(read("src-tauri/capabilities/default.json"));
const lib = read("src-tauri/src/lib.rs");
const shutdown = read("src-tauri/src/normal_shutdown.rs");
const focusWebview = read("src-tauri/src/focus_webview.rs");
const region = read("src-tauri/src/timer_region.rs");
const frameHold = read("src-tauri/src/focus_frame_hold.rs");
const placement = read("src-tauri/src/floating_placement.rs");
const topology = read("src-tauri/src/windows/topology.rs");
const shortcuts = read("src-tauri/src/shortcuts/mod.rs");
const focusEntry = read("src/focus.tsx");
const coordinator = read("src/FocusSurfaceCoordinator.tsx");
const motionV4 = read("src/focusMotionV4.ts");
const coordinatorCss = read("src/focusSurfaceCoordinator.css");
const completionSuccess = read("src/FocusCompletionSuccess.tsx");
const completionSuccessCss = read("src/focusCompletionSuccess.css");
const presentationTransition = read("src/focusPresentationTransition.ts");
const modeApi = read("src/focusSurfaceModeApi.ts");
const events = read("src/focusWindowEvents.ts");
const appShell = read("src/AppShell.tsx");
const focusEntryApi = read("src/focusEntryApi.ts");
const blitzEntry = read("src/BlitzEntryButton.tsx");
const verifyConfig = read("scripts/verify-config.mjs");
const ci = read(".github/workflows/ci.yml");

const windows = config.app.windows;
invariant(windows.length === 2, "runtime must define exactly two WebViews");
invariant(
  windows.map((window) => window.label).sort().join(",") === "focusSurface,main",
  "runtime WebViews must be main + focusSurface only",
);
for (const file of ['src-tauri/tauri.conf.json', 'src-tauri/tauri.ci.conf.json', 'src-tauri/tauri.diagnostic.conf.json']) {
  const host = JSON.parse(read(file)).app.windows.find(w => w.label === 'focusSurface');
  invariant(host.shadow === false && host.resizable === false && host.maximizable === false, file + ': fixed region host must have no shadow insets or native resize/maximize affordance');
}
const focus = windows.find((window) => window.label === "focusSurface");
invariant(
  focus.width === 340 && focus.height === 700 && focus.visible === false,
  "focusSurface must start as a hidden fixed 340x700 host",
);
invariant(
  [...capability.windows].sort().join(",") === "focusSurface,main",
  "capabilities must not resurrect a Timer window",
);

for (const source of [lib, placement, topology, shortcuts, appShell, modeApi, events]) {
  invariant(!source.includes('"floatingTimer"'), "production contracts must not contain a floatingTimer runtime label");
  invariant(!source.includes('"timer.html"'), "production contracts must not contain a timer.html runtime entry");
}
for (const path of [
  "timer.html",
  "src/timer.tsx",
  "src/focusPanelWindow.tsx",
  "src/floatingTimerWindow.tsx",
  "src/persistentFocusWindowTransition.ts",
  "src-tauri/src/focus_visual_hold.rs",
  "src-tauri/src/focus_window_dwm.rs",
]) {
  invariant(!existsSync(path), `superseded split/visual-hold file must stay retired: ${path}`);
}

invariant(
  focusEntry.includes("<FocusSurfaceCoordinator />"),
  "focus.html must mount one FocusSurfaceCoordinator",
);
invariant(
  coordinator.includes('type FocusSurfacePresentation')
    || modeApi.includes('type FocusSurfacePresentation = "panel" | "timerCompact" | "timerExpanded"'),
  "coordinator must use explicit Panel/compact/expanded presentation state",
);
invariant(
  coordinator.includes("connectLiveTimerSessionProjection(")
    && coordinator.includes("sharedTimerProjection={sharedTimerProjection}"),
  "one coordinator must own and share the continuous authoritative timer projection",
);
invariant(
  coordinator.includes("commitPreparedFocusPresentation({")
    && coordinator.includes("waitForTargetReady: () => waitForReady(targetMode)")
    && coordinator.includes("await applyFocusSurfacePresentation(next)")
    && coordinator.includes("commitRendererPresentation: (next) =>"),
  "production coordinator must delegate prepaint -> native commit -> renderer ownership ordering to the tested transition helper",
);
invariant(
  coordinator.includes("inert={!panelActive || transitionPending}")
    && coordinator.includes("inert={!timerActive || transitionPending || timerResizePending || completionSuccess !== null}")
    && coordinator.includes("completionSuccessContent={inlineSuccess && completionSuccess ? ("),
  "inactive/preparing presentations and modal backgrounds must be removed from interaction and accessibility navigation",
);
invariant(
  coordinatorCss.includes('data-focus-visibility="preparing"')
    && coordinatorCss.includes("z-index: 1")
    && coordinatorCss.includes("opacity: 1")
    && coordinatorCss.includes("pointer-events: none"),
  "incoming presentation must be fully prepainted underneath the committed view",
);

invariant(
  coordinator.includes("animateNativePresentation: (next) =>")
    && coordinator.includes("animateFocusSurfacePresentation(next, motionDurationMs, rasterToken!)")
    && coordinator.includes("runConcurrentMotion: () => runGeometryMotion(previousPresentation, targetPresentation)")
    && coordinator.includes("motionV4Duration(")
    && !coordinator.includes("window.setTimeout(resolve, durationMs)")
    && presentationTransition.includes("animateNativePresentation?: (presentation: TPresentation) => Promise<void>")
    && presentationTransition.includes("runConcurrentMotion?: () => Promise<void>")
    && presentationTransition.includes("await Promise.allSettled([")
    && coordinatorCss.includes("--focus-geometry-motion-duration: 500ms")
    && coordinatorCss.includes("--focus-geometry-motion-duration: 1ms")
    && motionV4.includes("MOTION_V4_DURATION_MS = 500")
    && motionV4.includes("MOTION_V4_REDUCED_DURATION_MS = 1")
    && coordinatorCss.includes("--focus-geometry-motion-ease: cubic-bezier(0.55, 0.55, 0, 1)")
    && lib.includes("FLUENT_POINT_TO_POINT_X1: f64 = 0.55")
    && lib.includes("fluent_point_to_point_easing(elapsed)")
    && lib.includes("focus_motion_v4_easing(elapsed)")
    && lib.includes("lease.v4_panel_from_plate.is_some()")
    && lib.includes("lease.v4_plate.is_some()")
    && coordinator.includes("prepareFocusSurfaceModeRaster(targetPresentation)")
    && coordinator.includes("afterRendererCommit: async () =>")
    && coordinator.includes("await finishFocusSurfaceModeRaster(rasterToken!)")
    && !coordinatorCss.includes("inset(0 0 590px")
    && !coordinatorCss.includes("inset(0 0 400px"),
  "Panel/Timer must preserve one guarded native clock: 500ms/1ms Motion v4 for staged plates, Fluent fallback for ordinary protected raster, with same-WebView paint and rollback",
);

invariant(
  coordinatorCss.includes("--focus-visible-height: 700px")
    && coordinatorCss.includes('--focus-visible-height: 110px')
    && coordinatorCss.includes('--focus-visible-height: 300px')
    && completionSuccessCss.includes("height:var(--focus-visible-height,700px)")
    && completionSuccessCss.includes("max-height:100%")
    && completionSuccessCss.includes("overflow:auto")
    && completionSuccess.includes('role={inline ? "region" : "dialog"}')
    && completionSuccess.includes('data-focus-success-placement={inline ? "inline" : "overlay"}')
    && completionSuccess.includes("autoFocus"),
  "Focus completion success must stay inside the committed native visible region and keep its actions keyboard-accessible",
);

invariant(
  region.includes("FOCUS_HOST_WIDTH_LOGICAL: f64 = 340.0")
    && region.includes("FOCUS_HOST_HEIGHT_LOGICAL: f64 = 700.0")
    && region.includes("TIMER_COMPACT_HEIGHT_LOGICAL: f64 = 110.0")
    && region.includes("TIMER_EXPANDED_HEIGHT_LOGICAL: f64 = 300.0")
    && region.includes("SetWindowRgn"),
  "native region layer must implement the validated 340x700/110/300 geometry",
);
invariant(
  lib.includes("fn apply_focus_surface_presentation_internal(")
    && lib.includes("let _presentation_guard = presentation_guard()?")
    && lib.includes("restore_focus_native_snapshot")
    && lib.includes("FOCUS_PRESENTATION_RECOVERY_FAILED"),
  "native presentation changes must be serialized and rollback-safe",
);
invariant(
  lib.includes("pub mod focus_webview;")
    && lib.includes("focus_webview::set_physical_position(window, point.x, point.y)")
    && focusWebview.includes("NotifyParentWindowPositionChanged()")
    && focusWebview.includes(".with_webview("),
  "programmatic Focus HWND movement must explicitly synchronize WebView2 parent position",
);
invariant(
  lib.includes("static FOCUS_SURFACE_PRESENTATION_STATE: AtomicU8")
    && !lib.includes("FOCUS_SURFACE_MODE_STATE")
    && !lib.includes("static FLOATING_TIMER_EXPANDED"),
  "Panel/compact/expanded authority must be represented by one atomic native presentation state",
);
invariant(
  coordinator.includes("commitPreparedFocusPresentation({")
    && coordinator.includes("readinessWaitersRef.current[mode]")
    && coordinator.includes("getFocusSurfacePresentation()"),
  "renderer transitions must use tested commit recovery, per-mode readiness and authoritative event reconciliation",
);
const presentationListenerStart = coordinator.indexOf(
  "void listen<FocusPresentationChanged>(FOCUS_PRESENTATION_CHANGED_EVENT",
);
const presentationListenerInstalled = coordinator.indexOf(
  "stopListening = unlisten;",
  presentationListenerStart,
);
const initialPresentationSnapshot = coordinator.indexOf(
  "void reconcileAuthoritativePresentation();",
  presentationListenerInstalled,
);
invariant(
  presentationListenerStart >= 0
    && presentationListenerInstalled > presentationListenerStart
    && initialPresentationSnapshot > presentationListenerInstalled,
  "presentation projection must install its listener before invoking the initial authoritative snapshot",
);
invariant(
  coordinator.includes("presentationReconcileRevisionRef.current")
    && coordinator.includes("revision === presentationReconcileRevisionRef.current"),
  "out-of-order native presentation snapshots must not overwrite a newer renderer reconciliation",
);
invariant(
  coordinator.includes("presentationHydrated")
    && coordinator.includes('data-focus-presentation-hydrated={presentationHydrated ? "true" : "false"}')
    && coordinatorCss.includes('data-focus-presentation-hydrated="false"')
    && coordinatorCss.includes("visibility: hidden"),
  "Focus renderer must stay visually and interactively gated until the authoritative native presentation is hydrated",
);
invariant(
  coordinator.includes("presentationHydratedRef.current")
    && coordinator.includes("timerResizePendingRef.current")
    && coordinator.includes("deferredToggleSequenceRef.current")
    && coordinator.includes("deferredFindSequenceRef.current")
    && coordinator.includes('}, []);'),
  "native Focus shortcut listeners must stay stable and defer requests that arrive before authoritative hydration",
);
const applyPresentationStart = lib.indexOf("fn apply_focus_surface_presentation_internal(");
const applyPresentationEnd = lib.indexOf(
  '#[tauri::command(rename_all = "camelCase")]\nfn focus_surface_apply_presentation(',
  applyPresentationStart,
);
const applyPresentationBody = lib.slice(applyPresentationStart, applyPresentationEnd);
const timerToPanelSaveBranch = applyPresentationBody.indexOf(
  "if previous.mode() == FocusSurfaceMode::Timer && target == FocusSurfacePresentation::Panel {",
);
const timerToPanelSave = applyPresentationBody.indexOf(
  "floating_placement::save_if_timer_visible(app_handle)",
  timerToPanelSaveBranch,
);
const transitionSaveSuppression = applyPresentationBody.indexOf(
  "let _save_guard = floating_placement::suspend_saves();",
  timerToPanelSave,
);
invariant(
  applyPresentationStart >= 0
    && applyPresentationEnd > applyPresentationStart
    && timerToPanelSaveBranch >= 0
    && timerToPanelSave > timerToPanelSaveBranch
    && transitionSaveSuppression > timerToPanelSave,
  "Timer -> Panel transition must save placement before transition-time save suppression begins",
);
invariant(
  lib.includes("if previous == target && target != FocusSurfacePresentation::Panel")
    && lib.includes("if visible {")
    && lib.includes("floating_placement::restore_for_timer("),
  "visible same-Timer requests must preserve drag position while hidden Timer reshow restores placement against current topology",
);
invariant(
  lib.includes("identifier.eq_ignore_ascii_case(M1_DIAGNOSTIC_APP_IDENTIFIER)")
    && lib.includes("!storage_path_matches_identifier(&app_dir, identifier)")
    && lib.includes('"validate diagnostic app data isolation"')
    && lib.indexOf('"validate diagnostic app data isolation"') < lib.indexOf("std::fs::create_dir_all(&app_dir)"),
  "diagnostic persistence startup must fail closed before creating/opening SQLite outside the diagnostic app-data namespace",
);
const revealFocusStart = lib.indexOf("fn show_current_focus_surface(");
const revealFocus = lib.slice(revealFocusStart, lib.indexOf("fn focus_surface_show(", revealFocusStart));
const restoreVisibility = revealFocus.indexOf(".is_minimized()");
const restoreWindow = revealFocus.indexOf(".unminimize()", restoreVisibility);
const focusRevealed = revealFocus.indexOf("show_and_focus(&window)", restoreWindow);
invariant(
  revealFocusStart >= 0 && restoreVisibility >= 0 && restoreWindow > restoreVisibility && focusRevealed > restoreWindow,
  "explicit Focus and Find Timer reveal must restore a minimized native window before focusing it",
);

const rememberStart = placement.indexOf("fn remember_visible_timer_position(");
const rememberEnd = placement.indexOf("pub fn restore_for_timer(", rememberStart);
const rememberTimerPosition = placement.slice(rememberStart, rememberEnd);
const minimizedSaveGuard = rememberTimerPosition.indexOf(".is_minimized()");
const readCurrentTimerRect = rememberTimerPosition.indexOf("current_visible_rect(");
invariant(
  rememberStart >= 0 && rememberEnd > rememberStart && minimizedSaveGuard >= 0 && readCurrentTimerRect > minimizedSaveGuard,
  "saving Timer placement must reject minimized HWNDs before reading their parked geometry",
);

const queueRecovery = topology.indexOf("fn schedule_display_recovery()");
const recoveryCallback = topology.indexOf("run_on_main_thread(move ||", queueRecovery);
const callbackSuspended = topology.indexOf("if display_recovery_suspended()", recoveryCallback);
const releasePending = topology.indexOf("RECOVERY_PENDING.store(false", callbackSuspended);
const recheckSuspension = topology.indexOf("if !display_recovery_suspended()", releasePending);
const consumeDirty = topology.indexOf("RECOVERY_DIRTY.store(false", recoveryCallback);
invariant(
  queueRecovery >= 0 && recoveryCallback >= 0 && callbackSuspended >= 0
    && releasePending > callbackSuspended && recheckSuspension > releasePending && consumeDirty > recheckSuspension,
  "queued display recovery must recheck move protection before consuming the topology event",
);

const trayQuitBranch = lib.indexOf('} else if event.id() == "quit" {');
const trayQuitSave = shutdown.indexOf("floating_placement::save_if_timer_visible(&app)");
const timerFlush = shutdown.indexOf("service.checkpoint_before_normal_exit(&app)?");
const trayQuitExit = shutdown.indexOf("app.exit(0);", timerFlush);
invariant(
  trayQuitBranch >= 0
    && lib.includes("normal_shutdown::request_normal_exit(app_handle)")
    && trayQuitSave >= 0 && timerFlush > trayQuitSave && trayQuitExit > timerFlush
    && shutdown.includes("checkpoint()?;")
    && shutdown.includes("EXIT_PENDING.swap(true")
    && shutdown.includes("spawn_blocking"),
  "tray Quit must offload its single owner, persist placement and force the timer checkpoint before exit; a failed checkpoint must not exit",
);
invariant(
  !lib.includes("prepare_floating_timer")
    && !lib.includes("reveal_floating_timer")
    && !lib.includes("begin_focus_visual_hold")
    && !lib.includes("prewarm_focus_surface"),
  "old split-window/prewarm/bitmap transition commands must stay removed",
);
invariant(
  shortcuts.includes('const FOCUS_SURFACE_LABEL: &str = "focusSurface"')
    && !shortcuts.includes("FLOATING_TIMER_LABEL"),
  "global Focus shortcuts must resolve only focusSurface",
);
invariant(
  appShell.includes('emitTo("focusSurface", FOCUS_IN_APP_SHORTCUT_EVENT, shortcut)')
    && !appShell.includes('emitTo("floatingTimer"'),
  "Main in-app Focus actions must route to the single host",
);
invariant(
  focusEntryApi.includes('invoke<void>("present_focus_for_blitz", { reducedMotion })')
    && !focusEntryApi.includes('invoke<void>("present_focus_panel")')
    && blitzEntry.includes("await presentFocusForBlitz(reducedMotion);"),
  "production Blitz entry must use the coordinator-safe native entry boundary",
);
const blitzEntryNativeStart = lib.indexOf("async fn present_focus_for_blitz(");
const blitzEntryNativeEnd = lib.indexOf("pub(crate) fn revalidate_open_focus_panel_after_display_change(", blitzEntryNativeStart);
const blitzEntryNative = lib.slice(blitzEntryNativeStart, blitzEntryNativeEnd);
const blitzVisibleBranchStart = blitzEntryNative.indexOf("if visible {");
const blitzHiddenBranchStart = blitzEntryNative.indexOf(
  "// Prepare the retained hidden Focus host",
  blitzVisibleBranchStart,
);
const blitzVisibleBranch = blitzEntryNative.slice(blitzVisibleBranchStart, blitzHiddenBranchStart);
const blitzHiddenBranch = blitzEntryNative.slice(blitzHiddenBranchStart);
invariant(
  blitzEntryNativeStart >= 0
    && blitzVisibleBranchStart >= 0
    && blitzHiddenBranchStart > blitzVisibleBranchStart
    && blitzVisibleBranch.includes("set_focus()")
    && blitzVisibleBranch.includes("request_blitz_panel_after_reveal(&app_handle)")
    && !blitzVisibleBranch.includes("apply_focus_surface_presentation_internal")
    && blitzHiddenBranch.includes("apply_focus_surface_presentation_internal(")
    && blitzHiddenBranch.includes("FocusSurfacePresentation::Panel"),
  "Blitz re-entry must preserve a visible Focus presentation and only prepare Panel while hidden",
);
const blitzPanelRequestHelperStart = lib.indexOf("fn request_blitz_panel_after_reveal(");
const blitzPanelRequestHelperEnd = lib.indexOf("fn show_focus_after_blitz_entry(", blitzPanelRequestHelperStart);
const blitzPanelRequestHelper = lib.slice(blitzPanelRequestHelperStart, blitzPanelRequestHelperEnd);
invariant(
  blitzPanelRequestHelperStart >= 0
    && blitzPanelRequestHelperEnd > blitzPanelRequestHelperStart
    && blitzPanelRequestHelper.includes("focus_home_pause_nonce()?")
    && blitzPanelRequestHelper.includes("FocusPanelRequestPayload { resume_nonce }"),
  "Blitz Panel requests must stay centralized and bound to Home-pause provenance",
);

invariant(
  topology.includes("const OBSERVED_WINDOW_LABELS: [&str; 1] = [FOCUS_SURFACE_LABEL]")
    && topology.includes("revalidate_open_timer_after_display_change"),
  "display recovery must observe and revalidate the one Focus HWND",
);
invariant(
  lib.includes("struct DiagnosticStoragePaths")
    && lib.includes("fn diagnostic_storage_paths(")
    && lib.includes("app_handle.config().identifier.clone()")
    && lib.includes("app_handle.path().app_data_dir()")
    && lib.includes("app_handle.path().app_local_data_dir()")
    && lib.includes("diagnostic_storage_paths,"),
  "diagnostic build must expose its resolved data/local-data paths for physical isolation verification",
);
invariant(
  lib.includes("struct FocusPanelPlacementProbe")
    && lib.includes("fn focus_panel_placement_probe(")
    && lib.includes("window.outer_position()")
    && lib.includes("window.outer_size()")
    && lib.includes("focus_panel_placement_position(")
    && lib.includes("descriptor.scale_factor")
    && lib.includes("clamp_top_left(descriptor.work_area, actual_size, actual_position)")
    && lib.includes("fully_within_work_area")
    && lib.includes("edge_aligned")
    && lib.includes("focus_panel_placement_probe,"),
  "physical monitor diagnostics must read actual Focus HWND geometry, compare it with the selected monitor work-area inset anchor, and remain registered",
);
invariant(
  topology.includes("WM_ENTERSIZEMOVE")
    && topology.includes("WM_EXITSIZEMOVE")
    && topology.includes("display_recovery_suspended()")
    && placement.includes("pub(crate) fn planned_timer_position(")
    && lib.includes("fn animate_focus_surface_presentation_internal(")
    && lib.includes("windows::suspend_focus_display_recovery()")
    && /render_mode_raster_frame\(\s*&window,\s*lease,\s*&incoming,\s*progress,\s*Some\(GeometryPoint/.test(lib)
    && frameHold.includes("BeginDeferWindowPos(2)")
    && frameHold.includes("EndDeferWindowPos(batch)")
    && lib.includes("focus_frame_hold::begin_mode_transition(&window, visible, &png)")
    && lib.includes("restore_focus_native_snapshot_protected")
    && !lib.includes("FOCUS_CROSS_DPI_VIEWPORT_SETTLE_MS"),
  "interactive/programmatic cross-monitor movement must defer competing DPI recovery, protect outgoing and incoming pixels on one raster timeline, and hold through final DPI paint acknowledgement",
);
invariant(
  verifyConfig.includes("windows.length === 2")
    && !verifyConfig.includes("timer.html")
    && !ci.includes('"dist/timer.html"'),
  "repository config/CI contracts must enforce the two-entry production build",
);

console.log("Single-Focus architecture invariants passed.");
