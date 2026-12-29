import { readFile } from "node:fs/promises";

const [rust, lib, api, button, main, board, preferences, windows, topology, region, coordinator, morph, pixels, capture, startBlitzNative] = await Promise.all([
  readFile(new URL("../src-tauri/src/focus_entry.rs", import.meta.url), "utf8"),
  readFile(new URL("../src-tauri/src/lib.rs", import.meta.url), "utf8"),
  readFile(new URL("../src/focusEntryApi.ts", import.meta.url), "utf8"),
  readFile(new URL("../src/BlitzEntryButton.tsx", import.meta.url), "utf8"),
  readFile(new URL("../src/main.tsx", import.meta.url), "utf8"),
  readFile(new URL("../src/ListBoard.tsx", import.meta.url), "utf8"),
  readFile(new URL("../src-tauri/src/domain/preferences.rs", import.meta.url), "utf8"),
  readFile(new URL("../src-tauri/src/windows/mod.rs", import.meta.url), "utf8"),
  readFile(new URL("../src-tauri/src/windows/topology.rs", import.meta.url), "utf8"),
  readFile(new URL("../src-tauri/src/timer_region.rs", import.meta.url), "utf8"),
  readFile(new URL("../src/FocusSurfaceCoordinator.tsx", import.meta.url), "utf8"),
  readFile(new URL("../src-tauri/src/main_focus_morph.rs", import.meta.url), "utf8"),
  readFile(new URL("../src-tauri/src/main_focus_raster.rs", import.meta.url), "utf8"),
  readFile(new URL("../src-tauri/src/focus_frame_capture.rs", import.meta.url), "utf8"),
  readFile(new URL("../src-tauri/src/focus_entry.rs", import.meta.url), "utf8"),
]);

function requireText(haystack, needle, label) {
  if (!haystack.includes(needle)) throw new Error(`Missing ${label}: ${needle}`);
}

// Stage timings must be correlated per capture and compiled out of quiet builds.
for (const stage of [
  "requested", "gui-entered", "preview-requested", "callback-entered",
  "stream-read-finished", "preview-submit-failed", "dispatch-failed", "worker-returned",
]) {
  const call = new RegExp('\\[cfg\\(feature = "physical-observability"\\)\\]\\s+'
    + '(?:if dispatched\\.is_err\\(\\) \\{\\s+)?(?:timing|gui_timing|callback_timing)\\.mark\\("' + stage + '"');
  if (!call.test(capture)) throw new Error("Missing observer-only capture timing stage: " + stage);
}
requireText(capture, '"captureId": self.id', "per-capture timing identity");
requireText(capture, '"elapsedUs": self.started.elapsed().as_micros()', "monotonic capture timing");
requireText(capture, '"focus-frame-decode-timing"', "separate decode timing");
requireText(capture, "capture_with_timeout(window, Duration::from_secs(3))", "regular Focus capture deadline");
requireText(capture, "recv_timeout(timeout)", "configured capture deadline enforced on the worker");
requireText(lib, "BLITZ_MAIN_FRAME_BUDGET: Duration = Duration::from_millis(350)", "bounded optional Main morph readback");

requireText(morph, "run_on_main_thread", "opaque reveal executes on the HWND owner");
requireText(morph, "recv_timeout(Duration::from_secs(2))", "native reveal acknowledgement is bounded");
requireText(morph, "reveal_opaque_on_window_thread(&target)", "acknowledgement follows the actual reveal");
if (/\.0\s+as\s+\*mut\s+(?:std::ffi::)?c_void/.test(morph)) {
  throw new Error("The Windows HWND already contains a c_void pointer; do not add same-type casts rejected by Clippy.");
}

for (const [haystack, needle, label] of [
  [rust, "scheduling::focus_eligibility_at", "authoritative M4 Focus eligibility reuse"],
  [rust, "active_lists(conn)?", "active-list priority source"],
  [rust, "ACTIVE_MANUAL_LANES", "scheduled task projection across manual lanes"],
  [rust, "left.list_rank", "list priority ordering"],
  [rust, "left.task.sort_rank", "task priority ordering"],
  [rust, "FocusEligibility::Eligible", "eligible-only candidate selection"],
  [rust, "preferences.focus.pomodoro_enabled", "Pomodoro preference precedence"],
  [rust, "TimerMode::EstCountdown", "EST countdown mode"],
  [rust, "TimerMode::CountUp", "count-up fallback mode"],
  [rust, "NoEligibleTodayTasks", "typed no-eligible result"],
  [rust, "AlreadyActive", "idempotent active-session result"],
  [rust, "timer_service.snapshot()", "authoritative runtime snapshot gate"],
  [lib, "pub mod focus_entry;", "Focus entry module registration"],
  [lib, "focus_entry::start_blitz,", "Start Blitz command registration"],
  [lib, "fn load_focus_panel_placement_preferences(", "native placement preference read boundary"],
  [lib, "persistence::preferences::get_preferences(&connection)", "persisted placement preference source"],
  [lib, "preferences.general.selected_monitor_key", "selected monitor preference"],
  [lib, "preferences.general.focus_panel_side", "Focus Panel side preference"],
  [lib, "Some(monitor_key) =>", "saved monitor branch"],
  [lib, "resolve_monitor_by_key(app_handle, &monitor_key)?", "saved monitor resolution"],
  [lib, "fn parse_persisted_monitor_name(", "persisted monitor identity parser"],
  [lib, "descriptor.name.as_deref() == Some(saved_name.as_str())", "DPI/work-area tolerant selected-monitor identity"],
  [lib, ".primary_monitor()", "primary monitor fallback when no monitor is selected"],
  [lib, "monitor_descriptor(0, &monitor)?", "validated primary monitor descriptor"],
  [lib, "descriptor.scale_factor", "target-monitor DPI scale propagation"],
  [lib, "fit_focus_host_for_target_scale(", "deterministic target-monitor host sizing"],
  [lib, "timer_region::apply_full_host(window)", "Panel full-host region independent of stale window DPI"],
  [lib, "fn apply_panel_native(", "single-host native Panel geometry boundary"],
  [lib, "focus_panel_placement_position(", "native DPI-scaled Panel work-area inset"],
  [lib, "fn position_focus_panel(", "explicit diagnostic/Preferences Panel positioning command"],
  [lib, "fn present_focus_panel(app_handle: tauri::AppHandle)", "production native Focus presentation command"],
  [lib, "preferred_focus_panel_work_area(app_handle)", "preference-aware production placement"],
  [lib, "pub(crate) fn revalidate_open_focus_panel_after_display_change(", "open-panel display revalidation boundary"],
  [lib, "current_focus_surface_mode() != Some(FocusSurfaceMode::Panel)", "Panel-mode revalidation guard"],
  [lib, ".is_visible()", "visible Focus-surface revalidation guard"],
  [lib, "position_focus_panel,", "Panel positioning command registration"],
  [lib, "present_focus_panel", "production Panel presentation registration"],
  [lib, 'const FOCUS_PANEL_REQUEST_EVENT: &str = "focus-panel-requested";', "visible Blitz target-Panel coordinator request"],
  [coordinator, 'subscribe<FocusPanelRequest>("focus-panel-requested"', "persistent coordinator Blitz Panel request listener"],
  [coordinator, 'deferredPanelResumeNonceRef.current = request.resumeNonce', "Blitz Panel request transition deferral with provenance"],
  [lib, "Err(CommandError::stale_monitor_selection())", "stale selected-monitor rejection"],
  [preferences, "selected_monitor_key: None", "safe no-selection default"],
  [preferences, "focus_panel_side: FocusPanelSide::Right", "default right side"],
  [windows, "pub fn focus_panel_edge_position(", "M1 physical work-area edge helper"],
  [windows, "pub fn focus_panel_inset_position(", "M1 work-area-safe nonzero Panel inset helper"],
  [windows, "supports_monitors_with_negative_desktop_coordinates", "negative desktop coordinate regression"],
  [topology, "WM_DISPLAY_CHANGE", "event-driven display-change trigger"],
  [topology, "WM_DPICHANGED", "event-driven DPI trigger"],
  [topology, "WM_ENTERSIZEMOVE", "native interactive-move entry trigger"],
  [topology, "WM_EXITSIZEMOVE", "native interactive-move exit trigger"],
  [topology, "display_recovery_suspended()", "DPI recovery deferral during active movement"],
  [topology, "RECOVERY_DIRTY.load(Ordering::Acquire)", "deferred recovery replay after movement"],
  [topology, "WM_SETTING_CHANGE", "event-driven work-area trigger"],
  [topology, "SPI_SETWORKAREA", "work-area setting filter"],
  [topology, "is_power_resume_event(wparam)", "resume-triggered display revalidation"],
  [topology, "recover_visible_windows(&recovery_handle)", "generic Main visible-area recovery first"],
  [topology, "crate::revalidate_open_focus_panel_after_display_change(&recovery_handle)", "presentation-aware open Panel revalidation"],
  [topology, "crate::revalidate_open_timer_after_display_change(", "presentation-aware open Timer revalidation"],
  [topology, "OBSERVED_WINDOW_LABELS: [&str; 1] = [FOCUS_SURFACE_LABEL]", "single Focus HWND display observer"],
  [topology, 'RECOVERABLE_WINDOW_LABELS: [&str; 1] = ["main"]', "generic recovery excludes presentation-aware Focus host"],
  [topology, "display_geometry_messages_schedule_recovery", "native trigger regression test"],
  [topology, "only_resume_power_events_request_display_revalidation", "resume trigger regression test"],
  [region, "FOCUS_HOST_WIDTH_LOGICAL: f64 = 340.0", "validated single-host width"],
  [region, "FOCUS_HOST_HEIGHT_LOGICAL: f64 = 700.0", "validated single-host maximum height"],
  [api, 'invoke<StartBlitzOutcome>("start_blitz"', "typed Start Blitz IPC"],
  [api, 'invoke<void>("present_focus_for_blitz", { reducedMotion })', "reduced-motion-aware native Blitz Focus presentation IPC"],
  [button, 'data-start-blitz="true"', "explicit Start Blitz control"],
  [button, "const outcome = await startBlitz();", "click-only authoritative start request"],
  [button, 'outcome.status === "no_eligible_today_tasks"', "no-eligible UI handling"],
  [button, 'window.matchMedia("(prefers-reduced-motion: reduce)").matches', "reduced-motion native morph bypass flag"],
  [button, "await presentFocusForBlitz(reducedMotion);", "post-commit native Focus presentation"],
  [lib, "const BLITZ_MAIN_MORPH_MS: u64 = 220;", "source-calibrated finite Board-to-Focus duration"],
  [lib, "focus_frame_capture::capture_with_timeout(", "Main WebView CapturePreview path"],
  [lib, "main_focus_raster::Raster::begin(&main, main_snapshot, visible, &frame)", "separate bounded Board pixel raster"],
  [lib, "animate_main_focus_rect(", "native pixel-only geometry morph"],
  [lib, "recover_after_blitz_raster_failure(", "cleanup and visible rollback after raster failure"],
  [pixels, '"initial pixel popup frame did not paint"', "paint confirmation before Main hides"],
  [lib, "main_focus_morph::safe_restored_state(&main)?", "unsafe Main state direct-handoff guard"],
  [pixels, "SetWindowPos(", "separate native top-level raster rect authority"],
  [pixels, "DwmFlush()", "finite pixel compositor-step flush"],
  [pixels, "// Unowned WS_POPUP", "unowned popup survives Main hide"],
  [morph, ".is_maximized()", "maximized Main morph bypass"],
  [morph, ".is_fullscreen()", "fullscreen Main morph bypass"],
  [capture, "MAX_CAPTURE_PNG_BYTES", "bounded large Main WebView capture limit"],
  [capture, "png_bytes.len() as u64 > MAX_CAPTURE_PNG_BYTES", "same bounded Main capture limit through decode"],
  [lib, "let transition = match tauri::async_runtime::spawn_blocking", "morph worker failure enters common recovery path"],
  [button, "Focus session is active", "committed-start presentation failure distinction"],
  [board, 'laneKey === "today" ? <BlitzEntryButton visuallyMuted={!hasActionableTodayPreview(unfilteredLane.tasks)} /> : null', "production Today-lane entry surface"],
]) {
  requireText(haystack, needle, label);
}

if (main.includes("<BlitzEntryButton />")) {
  throw new Error("Blitz entry must live in the Today lane rather than a global post-App strip.");
}

if (button.includes("useEffect") || api.includes("useEffect")) {
  throw new Error("Start Blitz must require an explicit user action and cannot run from a render effect.");
}
for (const source of [rust, api, button]) {
  if (source.includes("openUrl") || source.includes("plugin-opener")) {
    throw new Error("Focus entry must not open task-note URLs or introduce opener side effects.");
  }
}
for (const forbidden of [
  "present_focus_panel",
  "focus_surface_mode_panel",
  "focus_surface_focus",
  "available_monitors",
  "primary_monitor",
  "focus_panel_edge_position",
  "set_position",
]) {
  if (api.includes(forbidden)) {
    throw new Error(`Production Focus entry renderer must not own native placement via ${forbidden}.`);
  }
}

const startCall = button.indexOf("const outcome = await startBlitz();");
const presentationCall = button.indexOf("await presentFocusForBlitz(reducedMotion);", startCall);
if (startCall < 0 || presentationCall < startCall) {
  throw new Error("Focus presentation must occur only after authoritative Start Blitz resolves.");
}
for (const forbidden of [
  "fadeBoardBeforeFocusPresentation",
  "BLITZ_BOARD_FADE_MS",
  "data-blitz-focus-transition",
]) {
  if (button.includes(forbidden)) {
    throw new Error(`Board-to-Focus entry must not retain renderer fade behavior: ${forbidden}`);
  }
}

// V10/P431-10: the global shortcut reveals a hidden *Panel* first, before
// the renderer receives the Timer-toggle event. Its hidden reveal must use
// the same safe primary fallback as the first unpinned Timer, not abort on a
// disconnected saved monitor. Visible Panel commands still reject stale keys.
const shortcutShowStart = lib.indexOf("pub(crate) fn show_current_focus_surface(");
const shortcutShowEnd = lib.indexOf("#[tauri::command]", shortcutShowStart);
const shortcutShow = lib.slice(shortcutShowStart, shortcutShowEnd);
const hiddenStart = lib.indexOf("fn prepare_hidden_focus_panel_for_reveal(");
const hiddenEnd = lib.indexOf("pub(crate) fn show_current_focus_surface(", hiddenStart);
const hiddenPreparation = lib.slice(hiddenStart, hiddenEnd);
if (
  shortcutShowStart < 0 || shortcutShowEnd < shortcutShowStart
  || hiddenStart < 0 || hiddenEnd < hiddenStart
  || !shortcutShow.includes("needs_hidden_panel_reveal_anchor(presentation, visible)")
  || !shortcutShow.includes("prepare_hidden_focus_panel_for_reveal(app_handle, &window)?")
  || !shortcutShow.includes("apply_focus_surface_presentation_internal(app_handle, presentation, None)?")
  || !hiddenPreparation.includes("panel_anchor_for_initial_timer(app_handle)?")
  || !hiddenPreparation.includes("apply_panel_native(window, work_area, scale_factor, side)")
  || !hiddenPreparation.includes("restore_focus_native_snapshot(window, &snapshot)")
  || !hiddenPreparation.includes("announce_focus_surface_presentation(app_handle, FocusSurfacePresentation::Panel)")
  || !lib.includes("fn absent_monitor_fallback_applies_only_to_hidden_panel_reveal()")
  || !lib.includes('Err(error) if error.code == "MONITOR_SELECTION_STALE"')
) {
  throw new Error("Hidden initial Focus shortcut must safely fall back only for unavailable saved display, preserve rollback and strict explicit placement");
}

const savedMonitorBranch = lib.indexOf("Some(monitor_key) =>");
const savedMonitorResolution = lib.indexOf("resolve_monitor_by_key(app_handle, &monitor_key)?", savedMonitorBranch);
const primaryFallback = lib.indexOf(".primary_monitor()", savedMonitorResolution);
if (savedMonitorBranch < 0 || savedMonitorResolution < savedMonitorBranch || primaryFallback < savedMonitorResolution) {
  throw new Error("Saved monitor selection must resolve exactly before the no-selection primary-monitor fallback.");
}

const genericRecovery = topology.indexOf("recover_visible_windows(&recovery_handle)");
const panelRevalidation = topology.indexOf(
  "crate::revalidate_open_focus_panel_after_display_change(&recovery_handle)",
);
const timerRevalidation = topology.indexOf(
  "crate::revalidate_open_timer_after_display_change(",
  panelRevalidation,
);
const timerSave = topology.indexOf("save_if_timer_visible(&recovery_handle)", timerRevalidation);
if (
  genericRecovery < 0
  || panelRevalidation < genericRecovery
  || timerRevalidation < panelRevalidation
  || timerSave < timerRevalidation
) {
  throw new Error("Main recovery must precede presentation-aware Panel/Timer revalidation and Timer placement persistence.");
}

const revalidationStart = lib.indexOf("pub(crate) fn revalidate_open_focus_panel_after_display_change(");
const revalidationEnd = lib.indexOf("pub(crate) fn revalidate_open_timer_after_display_change(", revalidationStart);
const revalidationBlock = lib.slice(revalidationStart, revalidationEnd);
if (
  revalidationStart < 0
  || revalidationEnd < revalidationStart
  || revalidationBlock.includes("set_focus")
  || revalidationBlock.includes(".show()")
) {
  throw new Error("Display-change Panel revalidation must not show or focus the Focus surface.");
}

const applyPresentationStart = lib.indexOf("fn apply_focus_surface_presentation_internal(");
const applyPresentationEnd = lib.indexOf("fn focus_runtime_capture_checkpoint(", applyPresentationStart);
const applyPresentationBlock = lib.slice(applyPresentationStart, applyPresentationEnd);
const applyNativeTargetStart = lib.indexOf("fn apply_focus_native_target(");
const applyNativeTargetEnd = lib.indexOf("fn planned_focus_presentation_position(", applyNativeTargetStart);
const applyNativeTargetBlock = lib.slice(applyNativeTargetStart, applyNativeTargetEnd);
if (
  applyPresentationStart < 0
  || applyPresentationEnd < applyPresentationStart
  || applyNativeTargetStart < 0
  || applyNativeTargetEnd < applyNativeTargetStart
  || !applyPresentationBlock.includes("previous == target && target != FocusSurfacePresentation::Panel")
  || !applyPresentationBlock.includes("apply_focus_native_target(app_handle, &window, previous, target, compact_frame)")
  || !applyNativeTargetBlock.includes("FocusSurfacePresentation::Panel => preferred_focus_panel_work_area(app_handle)")
  || !applyNativeTargetBlock.includes("apply_panel_native(window, work_area, scale_factor, side)")
) {
  throw new Error("Explicit Panel presentation must reapply current monitor/side preferences even when Panel is already the committed mode.");
}

const applyTimerStart = lib.indexOf("fn apply_timer_native(");
const applyTimerEnd = lib.indexOf("fn apply_focus_native_target(", applyTimerStart);
const applyTimerBlock = lib.slice(applyTimerStart, applyTimerEnd);
if (
  applyTimerStart < 0
  || applyTimerEnd < applyTimerStart
  || !applyTimerBlock.includes("!already_visible && !floating_placement::has_effective_timer_position(app_handle)?")
  || !applyTimerBlock.includes("panel_anchor_for_initial_timer(app_handle)")
  || !lib.includes('Err(error) if error.code == "MONITOR_SELECTION_STALE"')
  || !applyTimerBlock.includes("apply_panel_native(window, work_area, scale_factor, side)?")
  || !applyTimerBlock.includes("floating_placement::restore_for_timer(app_handle, window, expanded)?")
) {
  throw new Error("Hidden first Timer reveal must inherit Panel origin only when no user/legacy Timer position exists.");
}

const blitzPresentationStart = lib.indexOf("async fn present_focus_for_blitz(");
const blitzPresentationEnd = lib.indexOf("pub(crate) fn revalidate_open_focus_panel_after_display_change(", blitzPresentationStart);
const blitzPresentation = lib.slice(blitzPresentationStart, blitzPresentationEnd);
const visibleBranchStart = blitzPresentation.indexOf("if visible {");
const hiddenBranchStart = blitzPresentation.indexOf("// Prepare the retained hidden Focus host", visibleBranchStart);
const visibleBranch = blitzPresentation.slice(visibleBranchStart, hiddenBranchStart);
const hiddenBranch = blitzPresentation.slice(hiddenBranchStart);
if (
  blitzPresentationStart < 0
  || blitzPresentationEnd < blitzPresentationStart
  || visibleBranchStart < 0
  || hiddenBranchStart < visibleBranchStart
  || !visibleBranch.includes("set_focus()")
  || !visibleBranch.includes("request_blitz_panel_after_reveal(&app_handle)")
  || visibleBranch.includes("apply_focus_surface_presentation_internal")
  || !hiddenBranch.includes("apply_focus_surface_presentation_internal(")
  || !hiddenBranch.includes("FocusSurfacePresentation::Panel")
  || !hiddenBranch.includes("show_focus_after_blitz_entry(&app_handle, &main, &focus)")
  || !hiddenBranch.includes("focus_frame_capture::capture_with_timeout(")
  || !hiddenBranch.includes("animate_main_focus_rect(")
) {
  throw new Error("Blitz Focus entry must preserve the visible coordinator path and use the bounded native morph only for hidden Focus.");
}

const rasterBegin = hiddenBranch.indexOf("main_focus_raster::Raster::begin(&main, main_snapshot, visible, &frame)");
const morphStart = hiddenBranch.indexOf("animate_main_focus_rect(", rasterBegin);
const handoff = pixels.slice(pixels.indexOf("fn handoff_main_to_popup("), pixels.indexOf("pub(crate) struct Raster"));
const popupShow = pixels.slice(pixels.indexOf("fn show_stationary_popup("), pixels.indexOf("fn move_popup("));
const popupMove = pixels.slice(pixels.indexOf("fn move_popup("), pixels.indexOf("fn handoff_main_to_popup("));
if (
  !pixels.includes("const BOARD_RASTER_EX_STYLE: u32 = 0x08000080 | WS_EX_TOPMOST;")
  || !pixels.includes("CreateWindowExW(\n                        BOARD_RASTER_EX_STYLE,")
  || !popupShow.includes("SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOZORDER | SWP_SHOWWINDOW")
  || !popupShow.includes("!popup_is_topmost(popup)")
  || !popupMove.includes("SWP_NOACTIVATE | SWP_NOZORDER")
  || !popupMove.includes("!popup_is_topmost(popup)")
  || !pixels.includes("move_popup(hwnd, rect.position.x, rect.position.y, width, height)?")
  || !pixels.includes("fn temporary_raster_remains_above_ordinary_window_when_it_is_raised()")
) {
  throw new Error("The unowned Board pixel lease must reserve topmost without activation, preserve z-order during motion and test actual Win32 ordering.");
}
const popupShown = handoff.indexOf("show_stationary_popup(popup)?");
const popupPaint = handoff.indexOf("UpdateWindow(popup)", popupShown);
const paintGuard = handoff.indexOf("if pixels.is_null() || !unsafe { (*pixels).painted }", popupPaint);
const paintFailure = handoff.indexOf("initial pixel popup frame did not paint", paintGuard);
const gdiFlush = handoff.indexOf("GdiFlush()", paintFailure);
const gdiFailure = handoff.indexOf("submit stationary Board popup GDI batch", gdiFlush);
const preHideFlush = handoff.indexOf("DwmFlush()", gdiFailure);
const presentGuard = handoff.indexOf("if presented < 0 || !popup_visible || !main_visible", preHideFlush);
const presentFailure = handoff.indexOf("stationary Board popup submission barrier failed", presentGuard);
const toolkitHide = handoff.indexOf("owner.hide()", popupShown);
const flush = handoff.indexOf("DwmFlush()", toolkitHide);
if (!handoff.includes("disable_fade(1)?")
  || popupShown < 0 || popupPaint < popupShown || paintGuard < popupPaint
  || paintFailure < paintGuard || gdiFlush < paintFailure || gdiFailure < gdiFlush
  || preHideFlush < gdiFailure || presentGuard < preHideFlush
  || presentFailure < presentGuard || toolkitHide < presentFailure || flush < toolkitHide
  || !handoff.slice(presentGuard, toolkitHide).includes("!popup_is_topmost(popup)")
  || !handoff.slice(presentGuard, toolkitHide).includes("return Err(CommandError::new(")
  || !handoff.slice(flush).includes("!popup_is_topmost(popup)")
  || handoff.includes("SWP_HIDEWINDOW")
  || handoff.indexOf("IsWindowVisible(main)", flush) < flush
  || !handoff.includes("disable_fade(0)")
  || !pixels.includes("handoff_main_to_popup(&main_window, main as Handle, hwnd)?")
) {
  throw new Error("Board morph must validate paint and submit the stationary popup through GDI/DWM before hiding Main through its toolkit, then flush before motion.");
}
const failedHandoff = pixels.slice(pixels.indexOf("if let Err(mut error) = prepared"));
const restoreMainUnderRaster = failedHandoff.indexOf("crate::main_focus_morph::reveal_opaque(&main_window)");
if (restoreMainUnderRaster < 0 || failedHandoff.indexOf("DestroyWindow(hwnd)") < restoreMainUnderRaster) {
  throw new Error("If the initial Board handoff fails after hiding Main, restore its frame before removing the raster.");
}

const successFocusReveal = hiddenBranch.indexOf("main_focus_morph::reveal_opaque(&focus)");
const successRelease = hiddenBranch.indexOf(".release()\n        .map_err(|error| recover_main_after_blitz_reveal_failure(&main, &focus, error))?", successFocusReveal);
const successPanelRequest = hiddenBranch.indexOf(
  "request_blitz_panel_after_reveal(&app_handle)",
  successFocusReveal,
);
const successRevealRecovery = hiddenBranch.indexOf(
  "recover_main_after_blitz_reveal_failure(",
  successFocusReveal,
);
if (
  rasterBegin < 0
  || morphStart < rasterBegin
  || successFocusReveal < 0
  || successFocusReveal < morphStart
  || hiddenBranch.slice(morphStart, successFocusReveal).includes("raster.release()")
  || successRelease < successFocusReveal
  || successPanelRequest < successFocusReveal
  || successRevealRecovery < successFocusReveal
  || hiddenBranch.includes("main_focus_morph::set_outer_rect(&main")
  || hiddenBranch.includes("main.set_size(")
) {
  throw new Error(
    "P3-M6-01/06 must morph separate pixels without Main HWND resizing, reveal opaque Focus, release raster and request the Panel handshake.",
  );
}

const rasterRecoveryStart = lib.indexOf("fn recover_after_blitz_raster_failure(");
const rasterRecoveryEnd = lib.indexOf("fn show_focus_after_blitz_entry(", rasterRecoveryStart);
const rasterRecovery = lib.slice(rasterRecoveryStart, rasterRecoveryEnd);
if (
  rasterRecoveryStart < 0
  || rasterRecoveryEnd < rasterRecoveryStart
  || rasterRecovery.indexOf("raster.release().err()") < 0
  || rasterRecovery.indexOf("recover_main_after_blitz_reveal_failure(main, focus, primary)") < 0
  || rasterRecovery.indexOf("recover_main_after_blitz_reveal_failure(main, focus, primary)") > rasterRecovery.indexOf("raster.release().err()")
) {
  throw new Error("Focus reveal recovery must restore a live window before releasing the raster and attempt cleanup even if rollback fails.");
}

const revealRecoveryStart = lib.indexOf("fn recover_main_after_blitz_reveal_failure(");
const revealRecoveryEnd = lib.indexOf("fn show_focus_after_blitz_entry(", revealRecoveryStart);
const revealRecovery = lib.slice(revealRecoveryStart, revealRecoveryEnd);
if (
  revealRecoveryStart < 0
  || revealRecoveryEnd < revealRecoveryStart
  || !revealRecovery.includes("show_and_focus(main)")
  || !revealRecovery.includes("focus.hide()")
  || !revealRecovery.includes("FOCUS_PRESENTATION_RECOVERY_FAILED")
) {
  throw new Error("Blitz reveal rollback must restore Main and explicitly account for Focus rollback failure.");
}

const directHandoffStart = lib.indexOf("fn show_focus_after_blitz_entry(");
const directHandoffEnd = lib.indexOf("async fn present_focus_for_blitz(", directHandoffStart);
const directHandoff = lib.slice(directHandoffStart, directHandoffEnd);
if (
  directHandoffStart < 0
  || directHandoffEnd < directHandoffStart
  || !directHandoff.includes("recover_main_after_blitz_reveal_failure(main, focus, error)")
  || !directHandoff.includes('map_window_error(MAIN_WINDOW_LABEL, "hide after Blitz entry", error)')
  || !directHandoff.includes("request_blitz_panel_after_reveal(app_handle)")
) {
  throw new Error("Direct Blitz handoff must fail-and-rollback instead of swallowing partial Focus/Main presentation failures.");
}

const panelRequestHelperStart = lib.indexOf("fn request_blitz_panel_after_reveal(");
const panelRequestHelperEnd = lib.indexOf("fn show_focus_after_blitz_entry(", panelRequestHelperStart);
const panelRequestHelper = lib.slice(panelRequestHelperStart, panelRequestHelperEnd);
if (
  panelRequestHelperStart < 0
  || panelRequestHelperEnd < panelRequestHelperStart
  || !panelRequestHelper.includes("focus_home_pause_nonce()?")
  || !panelRequestHelper.includes("FocusPanelRequestPayload { resume_nonce }")
) {
  throw new Error("Blitz Panel handshake must bind the coordinator request to current Home-pause provenance.");
}
for (const required of [
  "const handleBlitzPanelRequest = useCallback(async (resumeNonce: string | null) => {",
  'await requestModeRef.current("panel");',
  "await waitForPresentedFrameOrThrow();",
  "if (resumeNonce === null) {",
  "setTimerProjectionError(null);",
  "await resumeTimerFromFocusHome(resumeNonce);",
  "deferredPanelResumeNonceRef.current = request.resumeNonce",
  "void handleBlitzPanelRequest(request.resumeNonce);",
]) {
  if (!coordinator.includes(required)) {
    throw new Error(`P3-M6-06 coordinator re-entry handshake is missing: ${required}`);
  }
}

for (const forbidden of [
  "resume_focus_home_pause",
  "timer_resume_focus_home_pause",
  "timer_resume(",
]) {
  if (startBlitzNative.includes(forbidden)) {
    throw new Error(`Blitz domain start must leave a Home-paused timer paused until post-reveal guarded resume: ${forbidden}`);
  }
}

const handler = lib.indexOf("tauri::generate_handler![", lib.indexOf(".invoke_handler("));
const registeredPresentation = lib.indexOf("present_focus_for_blitz", handler);
if (handler < 0 || registeredPresentation < handler) {
  throw new Error("The coordinator-safe Blitz Focus presentation command must be registered in Tauri IPC.");
}

await import("./test-blitz-entry-single-flight.mjs");
console.log("Single-host Focus entry, placement, and display-revalidation contracts passed.");
