import { readFile } from "node:fs/promises";

function invariant(condition, message) {
  if (!condition) throw new Error(`M8 Preferences contract failed: ${message}`);
}

async function read(path) {
  return readFile(new URL(`../${path}`, import.meta.url), "utf8");
}

const [
  rust,
  lib,
  domain,
  api,
  diagnosticApi,
  runtime,
  sections,
  themePanel,
  liveActions,
  focusPanel,
  liveMetrics,
  taskCard,
  listBoard,
  searchPalette,
  parser,
  focusRoot,
  completionSuccess,
  fixture,
  capture,
  validator,
  css,
  soundControl,
  soundCatalog,
  reminderService,
  scheduleReminderEffects,
  packageText,
] = await Promise.all([
  read("src-tauri/src/preference_settings.rs"),
  read("src-tauri/src/lib.rs"),
  read("src-tauri/src/domain/preferences.rs"),
  read("src/preferencesApi.ts"),
  read("src/diagnosticApi.ts"),
  read("src/PreferenceSettingsRuntime.tsx"),
  read("src/PreferenceSettingsSections.tsx"),
  read("src/ThemeSettingsPanel.tsx"),
  read("src/FocusLiveActions.tsx"),
  read("src/FocusPanel.tsx"),
  read("src/FocusLiveMetrics.tsx"),
  read("src/TaskCard.tsx"),
  read("src/ListBoard.tsx"),
  read("src/SearchPalette.tsx"),
  read("src/taskEstimateParser.ts"),
  read("src/FocusSurfaceCoordinator.tsx"),
  read("src/FocusCompletionSuccess.tsx"),
  read("src/themeSettingsVisualFixture.tsx"),
  read("scripts/capture-theme-settings-fixtures.ps1"),
  read("scripts/validate-theme-settings-captures.mjs"),
  read("src/preferenceSettingsSections.css"),
  read("src/SoundPreferenceControl.tsx"),
  read("src/localSoundCatalog.ts"),
  read("src-tauri/src/reminder_service.rs"),
  read("src-tauri/src/persistence/schedule_reminder_effects.rs"),
  read("package.json"),
]);

invariant(
  !sections.includes("Refresh displays") && !themePanel.includes("onRefreshMonitors")
    && runtime.includes("Promise.all([getPreferenceSettings(), listPreferenceMonitors()])"),
  "U-R05 must load monitor previews with Preferences and keep the existing cards without an extra Refresh control",
);

for (const needle of [
  "pub struct PreferenceSettingsSnapshot",
  "pub struct PreferenceSettingsPatch",
  "mutate_preferences(&mut connection",
  "PREFERENCES_GATE",
  "PREFERENCES_CHANGED_EVENT",
  "previous_autostart",
  "restore_autostart",
  "saved open-on-login preference does not match Windows autostart state",
]) {
  invariant(rust.includes(needle), `Rust Preferences boundary is missing ${needle}`);
}
invariant(
  rust.indexOf("let saved = mutate_preferences") < rust.indexOf("app_handle.emit(PREFERENCES_CHANGED_EVENT"),
  "Preferences event must be emitted only after persistence commits",
);
invariant(
  rust.includes("crate::scheduling::validate_timezone_identifier(timezone)"),
  "Rust must validate direct preference timezone patches using the authoritative IANA parser",
);
invariant(
  rust.includes('CommandError::invalid_argument(\n                "patch.timezone"'),
  "invalid direct timezone patches must return a typed argument error",
);
invariant(
  rust.includes("direct_timezone_patch_rejects_unknown_zones_before_any_write"),
  "unknown IANA timezone regression is missing",
);
invariant(
  rust.includes("timezone_patch_accepts_valid_iana_alias_and_automatic_without_changing_other_settings"),
  "valid/Automatic/legacy timezone preservation regression is missing",
);
invariant(lib.includes("pub mod preference_settings;"), "Preferences Rust module is not registered");
const shortcutsDialogSource = await read("src/WindowsShortcutsDialog.tsx");
const shortcutsDialogCss = await read("src/windowsShortcutsDialog.css");
const shortcutSettingsSource = await read("src/WindowsShortcutSettingsPanel.tsx");
const shortcutSettingsCss = await read("src/windowsShortcutSettingsPanel.css");
const modalSource = await read("src/PreferencesDialog.tsx");
const modalCss = await read("src/preferencesDialog.css");
const shellSource = await read("src/AppShell.tsx");
invariant(shellSource.includes("setPreferencesOpen(true)"), "full Preferences opens as overlay, not a route replacement");
invariant(modalSource.includes('role="dialog"'), "full Preferences has native dialog semantics");
invariant(modalSource.includes('aria-modal="true"'), "full Preferences traps focus and owns input");
invariant(modalSource.includes('aria-labelledby="theme-settings-title"'), "dialog labels current Preferences heading");
invariant(modalCss.includes("overflow-y: auto"), "full Preferences has bounded internal scroll");
invariant(modalSource.includes("openerRef.current?.focus()"), "full Preferences returns focus to utility opener");
invariant(shellSource.includes("<WindowsShortcutsDialog"), "Main can open dedicated shortcuts modal");
invariant(shellSource.includes("setPreferencesOpen(false);\n            setShortcutsOpen(true);"),
  "dedicated Shortcuts replaces, rather than nests under, the Preferences modal");
invariant(shellSource.includes("setShortcutsOpen(false);\n          setPreferencesOpen(true);"),
  "closing shortcuts restores Preferences without resetting the current destination");
invariant(themePanel.includes("onOpenShortcuts={onOpenShortcuts}")
  && themePanel.includes('data-shortcuts-dialog-entry="true"'),
  "Preferences exposes real access to dedicated Shortcuts dialog");
invariant(shortcutsDialogSource.includes('role="dialog"')
  && shortcutsDialogSource.includes('aria-modal="true"'),
  "Shortcuts has its own accessible modal owner");
invariant(shortcutsDialogSource.includes('event.key === "Escape"')
  && shortcutsDialogSource.includes('event.key !== "Tab"')
  && shortcutsDialogSource.includes("event.stopPropagation()"),
  "Shortcuts owns Escape and bidirectional Tab containment");
invariant(shortcutsDialogSource.includes("closeRef.current?.focus({ preventScroll: true })")
  && shortcutsDialogSource.includes("openerRef.current?.isConnected"),
  "Shortcuts initial focus and focus-return recovery");
invariant(shortcutsDialogSource.includes('window.addEventListener("keydown", recoverOrphanedKey)')
  && shortcutsDialogSource.includes('window.removeEventListener("keydown", recoverOrphanedKey)')
  && shortcutsDialogSource.includes('event.defaultPrevented')
  && shortcutsDialogSource.includes('activeDialogs[activeDialogs.length - 1] !== dialog')
  && shortcutsDialogSource.includes('event.target instanceof Node && dialog.contains(event.target)'),
  "Shortcuts must recover orphaned pending-save Tab/Escape only while the topmost modal owns input");
invariant(shortcutsDialogSource.includes("<WindowsShortcutSettingsPanel />")
  && shortcutSettingsSource.includes("APP_SHORTCUT_ROWS")
  && shortcutSettingsSource.includes("SHORTCUT_ROWS"),
  "Shortcuts must reuse existing three global + seven fixed in-app authority");
invariant(shortcutsDialogCss.includes("color-scheme: light")
  && shortcutsDialogCss.includes("overflow-y: auto"),
  "the dedicated source light modal preserves bounded scrolling");

// Frozen C38/C39/C40: only directly evidenced source-visual alignment is
// applied; registration/error behavior and all saved preferences stay intact.
function rowHasDecorativeInfo(title) {
  const row = sections.match(new RegExp('<Row\\b[^>]*\\btitle="' + title + '"[^>]*>', 's'))?.[0];
  invariant(Boolean(row), "Preferences row missing: " + title);
  return /\binfoGlyph\b/.test(row);
}
for (const [title, expected] of [
  ["Panel side", true],
  ["Auto-parse EST from title", true],
  ["Timezone", true],
  ["Monitor", false],
  ["Hide EST / Time Taken", false],
]) {
  invariant(rowHasDecorativeInfo(title) === expected,
    "SS-C07 decorative info glyph inventory mismatch: " + title);
}
invariant(themePanel.includes("preferences.save(patch, key);")
    && !themePanel.includes("void preferences.save(patch, key);"),
  "C44 must propagate the native success/failure Promise through ThemeSettingsPanel to the focused SoundPreferenceControl");
invariant(sections.includes("export function TimePreferenceRows(")
    && sections.includes('onSave({ timezone }, "timezone")')
    && sections.includes('infoGlyph title="Timezone"'),
  "C40 must preserve existing saved timezone handler in its source Time section");
invariant(themePanel.includes("timeChildren={preferences.snapshot ? (")
    && themePanel.includes("data-preferences-time-section")
    && themePanel.includes('id="theme-time-title"')
    && fixture.includes("timeChildren={("),
  "C40 must update production and visual fixtures without losing Time");

invariant(sections.includes('detail="Show a brief offline celebration animation on the success screen."'),
  "Fun GIF help must describe user-visible functionality, not internal source-parity work");
invariant(shortcutsDialogCss.includes(".windows-shortcuts-dialog__surface .windows-shortcuts__row")
    && shortcutsDialogCss.includes("min-height: 44px")
    && shortcutsDialogCss.includes(".windows-shortcuts-dialog__surface .windows-shortcuts__rows")
    && shortcutsDialogCss.includes("gap: 0;"),
  "SS-C17 ten-row dedicated modal must have scoped compact rows without changing reused control semantics");
invariant(shortcutSettingsSource.includes('row.chord.split(" + ").map(')
    && shortcutSettingsSource.includes('className="windows-shortcuts__keycaps"')
    && shortcutSettingsCss.includes(".windows-shortcuts__keycaps")
    && shortcutsDialogCss.includes(".windows-shortcuts__intro"),
  "C38 source shortcut keys must be individually rendered and dense descriptions remain accessible");
invariant(shortcutsDialogCss.includes(".windows-shortcuts__copy > .type-metadata:not(.windows-shortcuts__status)")
    && shortcutsDialogCss.includes(".windows-shortcuts__status--error")
    && shortcutsDialogCss.includes("flex-basis: 100%"),
  "Compact shortcut layout must retain accessible descriptions and visible conflict/error feedback");
invariant(shortcutsDialogCss.includes("@media (max-width: 35rem)"),
  "Narrow Windows Shortcuts dialog must remain able to stack its controls");

invariant(lib.includes("preference_settings::get_preference_settings"), "Preferences read command is not registered");
invariant(lib.includes("preference_settings::update_preference_settings"), "Preferences update command is not registered");
invariant(domain.includes("pub const PREFERENCES_SCHEMA_VERSION: u32 = 5"), "independent success sound toggle must use versioned v5 payload");

for (const needle of [
  'invoke<PreferenceSettingsSnapshot>("get_preference_settings")',
  'invoke<PreferenceSettingsSnapshot>("update_preference_settings"',
  'invoke<MonitorDescriptor[]>("list_monitors")',
]) {
  invariant(api.includes(needle), `renderer Preferences API is missing ${needle}`);
}
invariant(
  diagnosticApi.includes("parsePersistedMonitorName")
    && diagnosticApi.includes("const compatible = monitors.filter")
    && diagnosticApi.includes("compatible.length === 1")
    && diagnosticApi.includes("findSelectedMonitor"),
  "monitor selection must preserve physical-display identity across DPI/work-area descriptor changes",
);
invariant(
  sections.includes("findSelectedMonitor(selected, monitors)")
    && sections.includes("__saved_monitor_unavailable__")
    && sections.includes("Saved display unavailable"),
  "Preferences must resolve DPI-compatible monitor keys and expose a distinct stale value so Automatic can clear it",
);
invariant(
  sections.includes('data-preferences-monitor-selector="true"')
    && sections.includes('data-preference-monitor="automatic"')
    && sections.includes('data-preference-monitor={monitor.key}')
    && sections.includes('data-preference-monitor-dimensions="true"'),
  "full Preferences monitor selector must render calibrated selectable screen previews",
);
invariant(
  sections.includes('aria-pressed={automaticSelected}')
    && sections.includes('aria-pressed={isSelected}')
    && sections.includes('onSave({ selectedMonitorKey: "" }, "monitor")')
    && sections.includes('onSave({ selectedMonitorKey: monitor.key }, "monitor")')
    && sections.includes('data-saved-monitor-unavailable="__saved_monitor_unavailable__"'),
  "monitor buttons must preserve persisted identity and explicit unavailable/Automatic recovery",
);
const nativeMonitorDisplay = await read("src-tauri/src/monitor_display.rs");
const nativeDescriptor = await read("src-tauri/src/windows/mod.rs");
const quickPreferences = await read("src/FocusQuickPreferences.tsx");
const quickCss = await read("src/focusQuickPreferences.css");
invariant(
  nativeDescriptor.includes("pub friendly_name: Option<String>")
    && nativeDescriptor.includes("pub desktop_preview_data_url: Option<String>")
    && diagnosticApi.includes("friendlyName?: string | null;")
    && diagnosticApi.includes("desktopPreviewDataUrl?: string | null;")
    && lib.includes("descriptor.friendly_name = monitor_display::friendly_name(descriptor.name.as_deref());")
    && /descriptor\.desktop_preview_data_url\s*=\s*monitor_display::desktop_preview_data_url\(descriptor\.name\.as_deref\(\),\s*descriptor\.size\)/s.test(lib)
    && lib.includes("fn list_monitors(app_handle: tauri::AppHandle)")
    && nativeMonitorDisplay.includes("EnumDisplayDevicesW(")
    && nativeMonitorDisplay.includes("eq_ignore_ascii_case(display_name)")
    && nativeMonitorDisplay.includes("active_count == 1")
    && nativeMonitorDisplay.includes("fallback_count == 1"),
  "U-R04 must resolve display-model labels by the exact placement adapter identity and fail closed on ambiguous devices",
);
invariant(
  nativeMonitorDisplay.includes("CreateDCW(device.as_ptr(), device.as_ptr(), null(), null())")
    && !nativeMonitorDisplay.includes("GetDC(null_mut())")
    && nativeMonitorDisplay.includes("CreateCompatibleBitmap(")
    && nativeMonitorDisplay.includes("PatBlt(")
    && nativeMonitorDisplay.includes("GetDIBits(")
    && nativeMonitorDisplay.includes("StretchBlt(")
    && nativeMonitorDisplay.includes("SetStretchBltMode(memory_dc, HALFTONE)")
    && nativeMonitorDisplay.includes("PREVIEW_WIDTH: u32 = 192")
    && nativeMonitorDisplay.includes("PREVIEW_HEIGHT: u32 = 108")
    && nativeMonitorDisplay.includes("writer.finish().ok()?;")
    && nativeMonitorDisplay.includes("data:image/png;base64,")
    && sections.includes('data-preference-monitor-desktop-preview="true"')
    && quickPreferences.includes('data-focus-quick-monitor-desktop-preview="true"')
    && sections.includes("monitor.friendlyName?.trim()")
    && quickPreferences.includes("monitor.friendlyName?.trim()")
    && diagnosticApi.includes("const compatible = monitors.filter((monitor) => monitor.name === savedName)"),
  "U-R05 must capture only an ephemeral bounded native desktop image in existing frames without altering the persisted monitor key",
);
invariant(
  !nativeMonitorDisplay.includes("std::fs")
    && !nativeMonitorDisplay.includes("std::process")
    && !nativeMonitorDisplay.includes("reqwest")
    && sections.includes("onSave({ selectedMonitorKey: monitor.key }, \"monitor\")")
    && quickPreferences.includes('onSave({ selectedMonitorKey: monitor.key }, "monitor")')
    && (await read("src/preferenceSettingsSections.css")).includes(".preference-settings__monitor-preview-screen > img")
    && quickCss.includes(".focus-quick-preferences__screen-preview > img"),
  "monitor desktop thumbnails must be read-only, memory-only, bounded and occupy existing card geometry",
);

const monitorCss = await read("src/preferenceSettingsSections.css");
invariant(monitorCss.includes('.preference-settings__monitor-option[data-selected="true"]')
  && monitorCss.includes('linear-gradient(125deg, var(--color-accent-start), var(--color-accent-end)) border-box'),
  "monitor selected border must use calibrated existing accent gradient",
);
invariant(
  sections.includes("with a small top and side gap.")
    && !sections.includes("work-area edge."),
  "Panel placement Preferences copy must reflect the nonzero native edge inset, not claim flush alignment",
);
invariant(
  sections.includes('checked={snapshot.general.rememberTimerPositionOnRestart}')
    && sections.includes('onSave({ rememberTimerPositionOnRestart }, "timerPositionRestart")')
    && api.includes("rememberTimerPositionOnRestart: boolean;")
    && rust.includes("remember_timer_position_on_restart")
    && domain.includes("#[serde(default)]"),
  "Settings must round-trip Timer restart-position opt-in without breaking old preference payloads",
);
invariant(runtime.includes("PREFERENCES_CHANGED_EVENT"), "Preferences runtime must consume cross-window committed updates");
invariant(!runtime.includes("setInterval("), "Preferences runtime must not poll");
invariant(
  rust.includes("let timer_position_sync_error =")
    && rust.includes("if let Some(error) = timer_position_sync_error")
    && rust.includes("The Timer restart setting was saved, but the current moved Timer position could not be saved")
    && rust.indexOf("app_handle.emit(PREFERENCES_CHANGED_EVENT, committed.clone())")
      < rust.indexOf("if let Some(error) = timer_position_sync_error"),
  "Partial Timer retention sync failure must broadcast the committed preference and report a truthful error",
);

invariant(
  runtime.includes("const latest = await getPreferenceSettings();")
    && runtime.includes("snapshotRevisionRef.current === readRevision")
    && runtime.includes("publishSnapshot(latest)")
    && runtime.includes("revision < latestCommitRevisionRef.current"),
  "failed writes must refresh authoritative Preferences without regressing newer events",
);

invariant(
  reminderService.includes("schedule_reminders_enabled")
    && reminderService.includes("reminder_lead_seconds")
    && reminderService.includes("dispatch_schedule_preference_due_with"),
  "Schedule-reminder Preferences must drive the authoritative background reminder service",
);
invariant(
  scheduleReminderEffects.includes("schedule_preference_reminder_effects")
    && scheduleReminderEffects.includes("ON CONFLICT(task_id, scheduled_local_date, scheduled_local_time, timezone) DO NOTHING"),
  "Schedule-reminder Preferences must use a durable idempotent effect ledger",
);

for (const label of [
  "Blitz Panel",
  "Monitor",
  "Panel side",
  "Start with Windows",
  "Hide EST / Time Taken",
  "Auto-parse EST from title",
  "Timezone",
  "Blitz mode settings",
  "Pomodoros",
  "Default break length",
  "Scrolling title on live timer",
  "Alerts",
  "Timed alerts during a task",
  "Animated flash on timer",
  "Notification alerts",
  "Schedule reminders",
  "Celebrate task completion",
  "Show success screen",
  "Fun GIF",
  "Success sound",
]) {
  invariant(sections.includes(label), `Preferences surface is missing ${label}`);
}
invariant(sections.includes("Briefly highlight the active task and timer when a timed alert occurs."), "Timed-alert helper must explain the visual effect without implementation jargon");
invariant(sections.includes("Show the full celebration. When off, choose Next, Break or Close in a compact row."), "Success-screen helper must explain the user action");
invariant(sections.includes("Show a brief offline celebration animation on the success screen."), "Celebration helper must accurately describe bundled offline behavior");
invariant(sections.includes("SoundPreferenceControl"), "sound rows must use the shared local preview/volume control");
for (const field of [
  "taskAlertSound",
  "taskAlertVolumePercent",
  "notificationSound",
  "notificationVolumePercent",
  "successSound",
  "successSoundEnabled",
  "successSoundVolumePercent",
]) {
  const rustField = field === "successSoundEnabled" ? "success_sound_enabled" : field;
  invariant(api.includes(field) && rust.includes(rustField), `typed sound preference field ${field} must cross Rust/renderer boundaries`);
}
for (const label of ["Futuristic Ding", "Melodic Bell", "Quick Chime", "Victory Bell"]) {
  invariant(soundCatalog.includes(label), `local sound catalog is missing ${label}`);
}
invariant(soundControl.includes('type="range"'), "sound control must expose the evidenced volume affordance");
invariant(soundControl.includes('data-sound-volume-trigger="true"'), "anchored speaker volume trigger");
invariant(soundControl.includes('data-sound-volume-popover="true"'), "conditional rather than persistent volume popover");
invariant(soundControl.includes('aria-expanded={volumeOpen}'), "accessible volume disclosure state");
invariant(soundControl.includes('event.key === "Escape"'), "popover Escape dismissal");
invariant(soundControl.includes('onPointerUp={() => void commitVolume()}'), "pointer release persists volume");
invariant(soundControl.includes('onBlur={() => void commitVolume()}'), "volume blur persists adjusted value");
invariant(css.includes("writing-mode: vertical-lr"), "vertical volume adjustment source layout");
invariant(sections.includes('label="Success sound effect"'), "source independent success sound switch");
invariant(sections.includes('onChange={(successSoundEnabled) => onSave('), "success sound switch must persist separately");
invariant(sections.includes('!snapshot.celebration.successSoundEnabled'), "sound preview is gated when sound switch off");
invariant(domain.includes("legacy_v4_payload_without_success_sound_toggle_preserves_implicit_on"), "old stored Preferences preserve former implicit sound");
invariant(runtime.includes('"successSoundEnabled"'), "independent toggle has its own pending mutation key");
invariant(soundControl.includes("playLocalSoundPreview"), "sound control must expose local preview playback");
invariant(soundCatalog.includes("stopLocalSoundPlayback();"), "new local sound playback must stop the previous playback before starting");
invariant(!/https?:\/\//.test(soundCatalog), "local sound catalog must not contain remote media dependencies");
invariant(!/fetch\s*\(/.test(soundCatalog), "local sound catalog must not fetch media");
invariant(!/https?:\/\//.test(sections), "Preferences must not introduce remote sound/media dependencies");
for (const parent of [
  "snapshot.focus.pomodoroEnabled ? (",
  "snapshot.alerts.timedAlertsEnabled ? (",
  "snapshot.alerts.notificationAlertsEnabled ? (",
  "snapshot.alerts.scheduleRemindersEnabled ? (",
  "snapshot.celebration.showSuccessScreen ? (",
]) {
  invariant(sections.includes(parent), `parent-off Preferences children must be conditionally hidden: ${parent}`);
}
invariant(
  sections.includes("disabled={busy || !snapshot.focus.pomodoroEnabled}")
    && sections.includes("disabled={busy || !snapshot.alerts.timedAlertsEnabled}")
    && sections.includes("disabled={busy || !snapshot.alerts.scheduleRemindersEnabled}"),
  "visible duration controls must remain mutation-gated during saves and parent state changes",
);
const funGifSwitch = sections.match(/<Switch\s+checked=\{snapshot\.celebration\.funGif\}[\s\S]*?\/>/)?.[0] ?? "";
invariant(
  funGifSwitch.includes("disabled={!snapshot.celebration.showSuccessScreen}")
    && funGifSwitch.includes("saving={busy}"),
  "Fun GIF must be unavailable when its parent is off and mutation-gated while saving",
);
invariant(
  sections.includes("disabled={disabled}")
    && sections.includes("aria-disabled={saving || undefined}")
    && sections.includes("if (!saving) onChange(!checked);"),
  "switches must keep keyboard focus during the save lock while rejecting repeat activation",
);
invariant(themePanel.includes("beforeGeneral") && themePanel.includes("generalChildren"), "Preferences composition slots are missing");

invariant(!liveActions.includes("DEFAULT_MANUAL_BREAK_MS"), "manual break must no longer use the M7 hard-coded default");
invariant(liveActions.includes("startManualBreakTimer(defaultBreakMs, timer)"), "Start Break must use persisted defaultBreakSeconds");
invariant(liveActions.includes("usePreferenceSettingsProjection(fixtureMode)"), "Focus actions must receive live Preferences updates");
invariant(focusPanel.includes("scrollingTitleEnabled = preferences.snapshot?.focus.scrollingTitle"), "Focus scrolling-title preference is not live");
invariant(focusPanel.includes("hideTaskTimes = preferences.snapshot?.general.hideTaskTimes"), "Focus hide-times preference is not live");
invariant(liveMetrics.includes('data-focus-times-hidden={hideTaskTimes ? "true" : "false"}'), "live metrics hide-times contract is missing");
invariant(taskCard.includes('data-task-times-hidden={hideTaskTimes ? "true" : "false"}'), "List task hide-times contract is missing");
invariant(css.includes("@media (prefers-reduced-motion: reduce)"), "Preferences switches need reduced-motion handling");

for (const source of [listBoard, searchPalette, focusPanel]) {
  invariant(source.includes("parseEstimateSuffix"), "all task-create surfaces must use the shared EST parser when enabled");
}
invariant(parser.includes("ESTIMATE_SUFFIX"), "EST suffix parser is missing");
invariant(parser.includes("titleWithoutSuffix"), "EST suffix parser must return the normalized visible title");
for (const source of [listBoard, searchPalette, focusPanel]) {
  invariant(source.includes("titleWithoutSuffix"), "auto-parsed task creation must persist the title without the parsed EST suffix");
}
invariant(liveActions.includes("showSuccessScreen"), "Done must read the persisted success-screen preference");
invariant(liveActions.includes("onCompletionSuccess?.({"), "success-screen-enabled Done must gate next-task start behind success state");
invariant(
  focusRoot.includes("startNextTaskFromSuccess")
    && focusRoot.includes("<FocusCompletionSuccess")
    && focusRoot.includes("onCompletionSuccess={recordCompletionSuccess}"),
  "The single Focus coordinator must own the explicit success-screen Next Task transition for both presentations",
);
invariant(completionSuccess.includes("Next · ${state.nextTask.title}"), "success state must expose explicit Next Task");
invariant(completionSuccess.includes("Take a Break"), "success state must expose the directly evidenced Take a Break choice");
invariant(
  listBoard.includes("autoParseEstFromTitle")
    && searchPalette.includes("autoParseEstFromTitle")
    && focusPanel.includes("autoParseEstFromTitle"),
  "auto-parse preference must gate every supported task-create path",
);

for (const state of ["preferences-upper", "preferences-middle", "preferences-lower"]) {
  invariant(capture.includes(state), `Windows capture is missing ${state}`);
  invariant(validator.includes(`theme-settings-${state}`) || validator.includes('["upper", "middle", "lower"]'), `validator is missing ${state}`);
}
invariant(fixture.includes("preferenceSnapshot"), "Preferences visual fixture needs a deterministic snapshot");
invariant(fixture.includes("preferenceMonitors"), "Preferences visual fixture needs deterministic monitors");

const pkg = JSON.parse(packageText);
invariant(pkg.scripts["test:ui-preferences"] === "node scripts/test-ui-preferences.mjs", "Preferences test script registration differs");
invariant(
  pkg.scripts["test:local-sound-catalog"] === "node --experimental-strip-types scripts/test-local-sound-catalog.mjs",
  "local sound catalog test script registration differs",
);
invariant(pkg.scripts["preflight:frontend"].includes("npm run test:ui-preferences"), "frontend preflight must include Preferences contracts");
invariant(pkg.scripts["preflight:frontend"].includes("npm run test:local-sound-catalog"), "frontend preflight must include local sound contracts");
invariant(pkg.scripts["preflight:frontend"].includes("npm run test:est-title-parser"), "frontend preflight must include EST parser tests");

const livePanelQuickSettings = await read("src/FocusQuickPreferences.tsx");
invariant(
  livePanelQuickSettings.includes('saveQuickPreferenceWithLivePlacement(')
    && livePanelQuickSettings.includes('() => applyFocusSurfacePresentation("panel")')
    && livePanelQuickSettings.includes('pendingKey={preferences.pendingKey ?? livePlacementKey}')
    && livePanelQuickSettings.includes('error={livePlacementError ?? preferences.error}'),
  "Focus Quick Preferences must await saved native Panel placement and surface its failure",
);
invariant(
  pkg.scripts["preflight:frontend"].includes("npm run test:quick-preference-placement"),
  "Frontend preflight must cover committed Quick Preferences native placement ordering",
);

await import("./test-sound-volume-escape-cancel.mjs");
await import("./test-settings-initial-read-retry.mjs");
console.log("M8 Preferences contracts passed.");
