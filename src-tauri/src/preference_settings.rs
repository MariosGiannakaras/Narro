use crate::autostart;
use crate::domain::preferences::{is_local_sound_id, FocusPanelSide, PreferencesPayload};
use crate::error::{CommandError, CommandResult};
use crate::persistence;
use crate::persistence::preferences::{initialize_preferences, mutate_preferences};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use tauri::{Emitter, Manager};

pub const PREFERENCES_CHANGED_EVENT: &str = "preferences-changed";
static PREFERENCES_GATE: Mutex<()> = Mutex::new(());
// Process-local commit order for events and snapshots; not a DB schema version.
// Every read takes PREFERENCES_GATE to pair the loaded record with its epoch.
static PREFERENCES_COMMIT_REVISION: AtomicU64 = AtomicU64::new(0);

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GeneralSettingsSnapshot {
    pub selected_monitor_key: Option<String>,
    pub focus_panel_side: String,
    pub remember_timer_position_on_restart: bool,
    pub open_on_login: bool,
    pub autostart_enabled: bool,
    pub reopen_last_list: bool,
    pub hide_task_times: bool,
    pub auto_parse_est_from_title: bool,
    pub timezone: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct FocusSettingsSnapshot {
    pub pomodoro_enabled: bool,
    pub pomodoro_work_seconds: u32,
    pub pomodoro_break_seconds: u32,
    pub default_break_seconds: u32,
    pub scrolling_title: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AlertSettingsSnapshot {
    pub timed_alerts_enabled: bool,
    pub task_alert_interval_seconds: u32,
    pub task_alert_sound: Option<String>,
    pub task_alert_volume_percent: u8,
    pub animated_timer_flash: bool,
    pub notification_alerts_enabled: bool,
    pub notification_sound: Option<String>,
    pub notification_volume_percent: u8,
    pub schedule_reminders_enabled: bool,
    pub reminder_lead_seconds: u32,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CelebrationSettingsSnapshot {
    pub show_success_screen: bool,
    pub fun_gif: bool,
    pub success_sound_enabled: bool,
    pub success_sound: Option<String>,
    pub success_sound_volume_percent: u8,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PreferenceSettingsSnapshot {
    pub schema_version: u32,
    pub commit_revision: String,
    pub general: GeneralSettingsSnapshot,
    pub focus: FocusSettingsSnapshot,
    pub alerts: AlertSettingsSnapshot,
    pub celebration: CelebrationSettingsSnapshot,
    pub local_sound_catalog_available: bool,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PreferenceSettingsPatch {
    pub selected_monitor_key: Option<String>,
    pub focus_panel_side: Option<String>,
    pub remember_timer_position_on_restart: Option<bool>,
    pub open_on_login: Option<bool>,
    pub reopen_last_list: Option<bool>,
    pub hide_task_times: Option<bool>,
    pub auto_parse_est_from_title: Option<bool>,
    pub timezone: Option<String>,
    pub pomodoro_enabled: Option<bool>,
    pub pomodoro_work_seconds: Option<u32>,
    pub pomodoro_break_seconds: Option<u32>,
    pub default_break_seconds: Option<u32>,
    pub scrolling_title: Option<bool>,
    pub timed_alerts_enabled: Option<bool>,
    pub task_alert_interval_seconds: Option<u32>,
    pub task_alert_sound: Option<String>,
    pub task_alert_volume_percent: Option<u8>,
    pub animated_timer_flash: Option<bool>,
    pub notification_alerts_enabled: Option<bool>,
    pub notification_sound: Option<String>,
    pub notification_volume_percent: Option<u8>,
    pub schedule_reminders_enabled: Option<bool>,
    pub reminder_lead_seconds: Option<u32>,
    pub show_success_screen: Option<bool>,
    pub fun_gif: Option<bool>,
    pub success_sound_enabled: Option<bool>,
    pub success_sound: Option<String>,
    pub success_sound_volume_percent: Option<u8>,
}

#[derive(Debug, Clone)]
struct PreparedPatch {
    patch: PreferenceSettingsPatch,
    side: Option<FocusPanelSide>,
}

fn preference_error(message: impl Into<String>) -> CommandError {
    CommandError::new("PREFERENCE_SETTINGS_FAILED", message)
}

fn app_data_dir(app_handle: &tauri::AppHandle) -> CommandResult<PathBuf> {
    app_handle.path().app_data_dir().map_err(|error| {
        preference_error(format!(
            "failed to resolve Narro app-data directory for Preferences: {error}"
        ))
    })
}

fn open_database(app_dir: &Path) -> CommandResult<rusqlite::Connection> {
    let connection = rusqlite::Connection::open(app_dir.join("narro.db"))
        .map_err(|error| preference_error(format!("failed to open Narro database: {error}")))?;
    persistence::configure_connection(&connection).map_err(|error| {
        preference_error(format!("failed to configure Narro database: {error}"))
    })?;
    Ok(connection)
}

fn parse_side(value: Option<&str>) -> CommandResult<Option<FocusPanelSide>> {
    value
        .map(|value| match value {
            "left" => Ok(FocusPanelSide::Left),
            "right" => Ok(FocusPanelSide::Right),
            _ => Err(CommandError::invalid_argument(
                "patch.focusPanelSide",
                "must be left or right",
            )),
        })
        .transpose()
}

fn normalize_optional_token(value: String) -> Option<String> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        None
    } else {
        Some(trimmed.to_owned())
    }
}

fn validate_sound_patch(field: &'static str, value: Option<&str>) -> CommandResult<()> {
    if let Some(value) = value {
        if !is_local_sound_id(value) {
            return Err(CommandError::invalid_argument(
                field,
                "must reference a bundled local Narro sound",
            ));
        }
    }
    Ok(())
}

fn validate_volume_patch(field: &'static str, value: Option<u8>) -> CommandResult<()> {
    if value.is_some_and(|percent| percent > 100) {
        return Err(CommandError::invalid_argument(
            field,
            "must be between 0 and 100",
        ));
    }
    Ok(())
}

fn prepare_patch(patch: PreferenceSettingsPatch) -> CommandResult<PreparedPatch> {
    let side = parse_side(patch.focus_panel_side.as_deref())?;
    // Validate at the Rust command boundary as well as in the UI: direct typed
    // patches must never persist an unknown IANA zone. Empty/whitespace means
    // Automatic (follow Windows) and remains a supported clear operation.
    if let Some(timezone) = patch
        .timezone
        .as_deref()
        .map(str::trim)
        .filter(|zone| !zone.is_empty())
    {
        crate::scheduling::validate_timezone_identifier(timezone).map_err(|_| {
            CommandError::invalid_argument(
                "patch.timezone",
                "must be a valid IANA timezone or empty for Automatic",
            )
        })?;
    }
    validate_sound_patch("patch.taskAlertSound", patch.task_alert_sound.as_deref())?;
    validate_volume_patch(
        "patch.taskAlertVolumePercent",
        patch.task_alert_volume_percent,
    )?;
    validate_sound_patch(
        "patch.notificationSound",
        patch.notification_sound.as_deref(),
    )?;
    validate_volume_patch(
        "patch.notificationVolumePercent",
        patch.notification_volume_percent,
    )?;
    validate_sound_patch("patch.successSound", patch.success_sound.as_deref())?;
    validate_volume_patch(
        "patch.successSoundVolumePercent",
        patch.success_sound_volume_percent,
    )?;
    Ok(PreparedPatch { patch, side })
}

fn apply_patch(payload: &mut PreferencesPayload, prepared: &PreparedPatch) {
    let patch = &prepared.patch;
    if let Some(value) = &patch.selected_monitor_key {
        payload.general.selected_monitor_key = normalize_optional_token(value.clone());
    }
    if let Some(value) = prepared.side {
        payload.general.focus_panel_side = value;
    }
    if let Some(value) = patch.remember_timer_position_on_restart {
        payload.general.remember_timer_position_on_restart = value;
    }
    if let Some(value) = patch.open_on_login {
        payload.general.open_on_login = value;
    }
    if let Some(value) = patch.reopen_last_list {
        payload.general.reopen_last_list = value;
        if !value {
            payload.general.last_list_id = None;
        }
    }
    if let Some(value) = patch.hide_task_times {
        payload.general.hide_task_times = value;
    }
    if let Some(value) = patch.auto_parse_est_from_title {
        payload.general.auto_parse_est_from_title = value;
    }
    if let Some(value) = &patch.timezone {
        payload.general.timezone = normalize_optional_token(value.clone());
    }
    if let Some(value) = patch.pomodoro_enabled {
        payload.focus.pomodoro_enabled = value;
    }
    if let Some(value) = patch.pomodoro_work_seconds {
        payload.focus.pomodoro_work_seconds = value;
    }
    if let Some(value) = patch.pomodoro_break_seconds {
        payload.focus.pomodoro_break_seconds = value;
    }
    if let Some(value) = patch.default_break_seconds {
        payload.focus.default_break_seconds = value;
    }
    if let Some(value) = patch.scrolling_title {
        payload.focus.scrolling_title = value;
    }
    if let Some(value) = patch.timed_alerts_enabled {
        payload.alerts.timed_alerts_enabled = value;
    }
    if let Some(value) = patch.task_alert_interval_seconds {
        payload.alerts.task_alert_interval_seconds = value;
    }
    if let Some(value) = &patch.task_alert_sound {
        payload.alerts.task_alert_sound = Some(value.clone());
    }
    if let Some(value) = patch.task_alert_volume_percent {
        payload.alerts.task_alert_volume_percent = value;
    }
    if let Some(value) = patch.animated_timer_flash {
        payload.alerts.animated_timer_flash = value;
    }
    if let Some(value) = patch.notification_alerts_enabled {
        payload.alerts.notification_alerts_enabled = value;
    }
    if let Some(value) = &patch.notification_sound {
        payload.alerts.notification_sound = Some(value.clone());
    }
    if let Some(value) = patch.notification_volume_percent {
        payload.alerts.notification_volume_percent = value;
    }
    if let Some(value) = patch.schedule_reminders_enabled {
        payload.alerts.schedule_reminders_enabled = value;
    }
    if let Some(value) = patch.reminder_lead_seconds {
        payload.alerts.reminder_lead_seconds = value;
    }
    if let Some(value) = patch.show_success_screen {
        payload.celebration.show_success_screen = value;
    }
    if let Some(value) = patch.fun_gif {
        payload.celebration.fun_gif = value;
    }
    if let Some(value) = patch.success_sound_enabled {
        payload.celebration.success_sound_enabled = value;
    }
    if let Some(value) = &patch.success_sound {
        payload.celebration.success_sound = Some(value.clone());
    }
    if let Some(value) = patch.success_sound_volume_percent {
        payload.celebration.success_sound_volume_percent = value;
    }
}

fn snapshot(
    schema_version: u32,
    payload: PreferencesPayload,
    autostart_enabled: bool,
    commit_revision: u64,
) -> PreferenceSettingsSnapshot {
    PreferenceSettingsSnapshot {
        schema_version,
        commit_revision: commit_revision.to_string(),
        general: GeneralSettingsSnapshot {
            selected_monitor_key: payload.general.selected_monitor_key,
            focus_panel_side: match payload.general.focus_panel_side {
                FocusPanelSide::Left => "left".to_owned(),
                FocusPanelSide::Right => "right".to_owned(),
            },
            remember_timer_position_on_restart: payload.general.remember_timer_position_on_restart,
            open_on_login: payload.general.open_on_login,
            autostart_enabled,
            reopen_last_list: payload.general.reopen_last_list,
            hide_task_times: payload.general.hide_task_times,
            auto_parse_est_from_title: payload.general.auto_parse_est_from_title,
            timezone: payload.general.timezone,
        },
        focus: FocusSettingsSnapshot {
            pomodoro_enabled: payload.focus.pomodoro_enabled,
            pomodoro_work_seconds: payload.focus.pomodoro_work_seconds,
            pomodoro_break_seconds: payload.focus.pomodoro_break_seconds,
            default_break_seconds: payload.focus.default_break_seconds,
            scrolling_title: payload.focus.scrolling_title,
        },
        alerts: AlertSettingsSnapshot {
            timed_alerts_enabled: payload.alerts.timed_alerts_enabled,
            task_alert_interval_seconds: payload.alerts.task_alert_interval_seconds,
            task_alert_sound: payload.alerts.task_alert_sound,
            task_alert_volume_percent: payload.alerts.task_alert_volume_percent,
            animated_timer_flash: payload.alerts.animated_timer_flash,
            notification_alerts_enabled: payload.alerts.notification_alerts_enabled,
            notification_sound: payload.alerts.notification_sound,
            notification_volume_percent: payload.alerts.notification_volume_percent,
            schedule_reminders_enabled: payload.alerts.schedule_reminders_enabled,
            reminder_lead_seconds: payload.alerts.reminder_lead_seconds,
        },
        celebration: CelebrationSettingsSnapshot {
            show_success_screen: payload.celebration.show_success_screen,
            fun_gif: payload.celebration.fun_gif,
            success_sound_enabled: payload.celebration.success_sound_enabled,
            success_sound: payload.celebration.success_sound,
            success_sound_volume_percent: payload.celebration.success_sound_volume_percent,
        },
        // The catalog is bundled in the renderer as Narro-owned local synthesis recipes.
        // Backend validation accepts only the matching stable IDs, so no remote media token
        // can enter the persisted Preferences payload.
        local_sound_catalog_available: true,
    }
}

fn load_record(
    app_handle: &tauri::AppHandle,
) -> CommandResult<(crate::domain::preferences::PreferencesRecord, bool)> {
    let app_dir = app_data_dir(app_handle)?;
    let mut connection = open_database(&app_dir)?;
    let now = chrono::Utc::now().to_rfc3339();
    let record = initialize_preferences(&mut connection, &now)
        .map_err(|error| preference_error(format!("failed to read Preferences: {error}")))?;
    let autostart_enabled = autostart::status(app_handle)?.enabled;
    Ok((record, autostart_enabled))
}

#[tauri::command]
pub fn get_preference_settings(
    app_handle: tauri::AppHandle,
) -> CommandResult<PreferenceSettingsSnapshot> {
    let _gate = PREFERENCES_GATE
        .lock()
        .map_err(|_| preference_error("Preferences mutation lock is poisoned"))?;
    let (record, autostart_enabled) = load_record(&app_handle)?;
    Ok(snapshot(
        record.schema_version,
        record.payload,
        autostart_enabled,
        PREFERENCES_COMMIT_REVISION.load(Ordering::SeqCst),
    ))
}

fn restore_autostart(app_handle: &tauri::AppHandle, enabled: bool) -> CommandResult<()> {
    if enabled {
        autostart::enable(app_handle)?;
    } else {
        autostart::disable(app_handle)?;
    }
    Ok(())
}

// Navigation is private bookkeeping. Do not reapply native settings or
// broadcast preference changes for each board selection.
pub(crate) fn remember_list(
    conn: &mut rusqlite::Connection,
    id: crate::domain::ids::ListId,
) -> CommandResult<()> {
    let Some(record) = persistence::preferences::get_preferences(conn)
        .map_err(|error| preference_error(error.to_string()))?
    else {
        return Ok(());
    };
    let general = record.payload.general;
    if !general.reopen_last_list || general.last_list_id == Some(id) {
        return Ok(());
    }
    let list = persistence::lists::get_list(conn, id)
        .map_err(|error| preference_error(error.to_string()))?;
    if list.archived_at.is_some() {
        return Ok(());
    }
    mutate_preferences(conn, &chrono::Utc::now().to_rfc3339(), |payload| {
        if payload.general.reopen_last_list {
            payload.general.last_list_id = Some(id);
        }
    })
    .map_err(|error| preference_error(error.to_string()))?;
    Ok(())
}

#[tauri::command(rename_all = "camelCase")]
pub async fn remember_open_list(
    app_handle: tauri::AppHandle,
    list_id: crate::domain::ids::ListId,
) -> CommandResult<()> {
    let app_dir = app_data_dir(&app_handle)?;
    crate::blocking_read::read("REMEMBER_LIST_FAILED", move || {
        let _gate = PREFERENCES_GATE
            .lock()
            .map_err(|_| preference_error("Preferences mutation lock is poisoned"))?;
        remember_list(&mut open_database(&app_dir)?, list_id)
    })
    .await
}

#[tauri::command(rename_all = "camelCase")]
pub fn update_preference_settings(
    app_handle: tauri::AppHandle,
    patch: PreferenceSettingsPatch,
) -> CommandResult<PreferenceSettingsSnapshot> {
    let _gate = PREFERENCES_GATE
        .lock()
        .map_err(|_| preference_error("Preferences mutation lock is poisoned"))?;
    let prepared = prepare_patch(patch)?;
    let app_dir = app_data_dir(&app_handle)?;
    let mut connection = open_database(&app_dir)?;
    let now = chrono::Utc::now().to_rfc3339();

    let previous_autostart = autostart::status(&app_handle)?.enabled;
    let requested_autostart = prepared.patch.open_on_login;
    let native_changed = requested_autostart.is_some_and(|value| value != previous_autostart);

    if let Some(enabled) = requested_autostart {
        if native_changed {
            restore_autostart(&app_handle, enabled)?;
        }
    }

    let saved = mutate_preferences(&mut connection, &now, |payload| {
        apply_patch(payload, &prepared);
    });

    let record = match saved {
        Ok(record) => record,
        Err(error) => {
            if native_changed {
                if let Err(rollback_error) = restore_autostart(&app_handle, previous_autostart) {
                    return Err(preference_error(format!(
                        "failed to save Preferences: {error}; Windows autostart rollback also failed: {rollback_error}"
                    )));
                }
            }
            return Err(preference_error(format!(
                "failed to save Preferences: {error}"
            )));
        }
    };

    // The DB commit already succeeded, even if later OS verification or Timer
    // position sync fails and the caller must receive a partial-save error.
    let commit_revision = PREFERENCES_COMMIT_REVISION.fetch_add(1, Ordering::SeqCst) + 1;
    let observed_autostart = autostart::status(&app_handle)?.enabled;
    if record.payload.general.open_on_login != observed_autostart {
        return Err(preference_error(
            "saved open-on-login preference does not match Windows autostart state",
        ));
    }

    let committed = snapshot(
        record.schema_version,
        record.payload,
        observed_autostart,
        commit_revision,
    );
    let timer_position_sync_error =
        if prepared.patch.remember_timer_position_on_restart == Some(true) {
            // The preference is already committed. If an existing in-session
            // drag cannot be saved for the next process, preserve the truth:
            // broadcast the new setting, then surface a partial-save error.
            // The frontend refreshes the authoritative snapshot on rejection.
            crate::floating_placement::sync_session_position_on_preference_change(&app_handle).err()
        } else {
            None
        };
    if let Err(error) = app_handle.emit(PREFERENCES_CHANGED_EVENT, committed.clone()) {
        eprintln!("Warning: Preferences committed, but cross-window broadcast failed: {error}");
    }
    if let Some(error) = timer_position_sync_error {
        return Err(preference_error(format!(
            "The Timer restart setting was saved, but the current moved Timer position could not be saved for the next launch: {error}"
        )));
    }
    Ok(committed)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn partial_patch_preserves_unrelated_preference_families() {
        let mut payload = PreferencesPayload::default();
        payload.shortcuts.go_to_narro_enabled = false;
        payload.general.timezone = Some("Europe/Athens".into());
        let original_shortcuts = payload.shortcuts.clone();

        let prepared = prepare_patch(PreferenceSettingsPatch {
            scrolling_title: Some(true),
            default_break_seconds: Some(12 * 60),
            ..PreferenceSettingsPatch::default()
        })
        .expect("prepare patch");

        apply_patch(&mut payload, &prepared);
        assert!(payload.focus.scrolling_title);
        assert_eq!(payload.focus.default_break_seconds, 12 * 60);
        assert_eq!(payload.general.timezone.as_deref(), Some("Europe/Athens"));
        assert_eq!(payload.shortcuts, original_shortcuts);
    }

    #[test]
    fn sound_patch_rejects_remote_or_unknown_ids_and_invalid_volume() {
        assert!(prepare_patch(PreferenceSettingsPatch {
            task_alert_sound: Some("https://example.com/sound.wav".into()),
            ..PreferenceSettingsPatch::default()
        })
        .is_err());
        assert!(prepare_patch(PreferenceSettingsPatch {
            notification_sound: Some("unknown-sound".into()),
            ..PreferenceSettingsPatch::default()
        })
        .is_err());
        assert!(prepare_patch(PreferenceSettingsPatch {
            success_sound: Some("victory-bell".into()),
            success_sound_volume_percent: Some(100),
            ..PreferenceSettingsPatch::default()
        })
        .is_ok());
        assert!(prepare_patch(PreferenceSettingsPatch {
            task_alert_volume_percent: Some(101),
            ..PreferenceSettingsPatch::default()
        })
        .is_err());
    }

    #[test]
    fn disabling_reopen_forgets_the_previous_list() {
        let mut payload = PreferencesPayload::default();
        payload.general.reopen_last_list = true;
        payload.general.last_list_id = Some(crate::domain::ids::ListId::generate());
        for enabled in [false, true] {
            let prepared = prepare_patch(PreferenceSettingsPatch {
                reopen_last_list: Some(enabled),
                ..PreferenceSettingsPatch::default()
            })
            .unwrap();
            apply_patch(&mut payload, &prepared);
            assert_eq!(payload.general.reopen_last_list, enabled);
            assert_eq!(payload.general.last_list_id, None);
        }
    }

    #[test]
    fn toggling_success_screen_preserves_saved_fun_gif() {
        let mut payload = PreferencesPayload::default();
        payload.celebration.show_success_screen = true;
        payload.celebration.fun_gif = true;
        for enabled in [false, true] {
            let prepared = prepare_patch(PreferenceSettingsPatch {
                show_success_screen: Some(enabled),
                ..PreferenceSettingsPatch::default()
            })
            .expect("prepare patch");
            apply_patch(&mut payload, &prepared);
            assert_eq!(payload.celebration.show_success_screen, enabled);
            assert!(payload.celebration.fun_gif);
        }
    }

    #[test]
    fn success_sound_toggle_is_independent_of_success_screen_and_preserves_other_preferences() {
        let mut payload = PreferencesPayload::default();
        assert!(payload.celebration.success_sound_enabled);
        let off = prepare_patch(PreferenceSettingsPatch {
            success_sound_enabled: Some(false),
            ..PreferenceSettingsPatch::default()
        })
        .expect("prepare independent success sound disable");
        apply_patch(&mut payload, &off);
        assert!(!payload.celebration.success_sound_enabled);
        assert!(!payload.celebration.show_success_screen);
        let on = prepare_patch(PreferenceSettingsPatch {
            success_sound_enabled: Some(true),
            success_sound: Some("victory-bell".into()),
            ..PreferenceSettingsPatch::default()
        })
        .expect("prepare independent re-enable");
        apply_patch(&mut payload, &on);
        assert!(payload.celebration.success_sound_enabled);
        assert_eq!(
            payload.celebration.success_sound.as_deref(),
            Some("victory-bell")
        );
    }

    #[test]
    fn empty_monitor_and_timezone_tokens_clear_optional_values() {
        let mut payload = PreferencesPayload::default();
        payload.general.selected_monitor_key = Some("monitor-a".into());
        payload.general.timezone = Some("Europe/Athens".into());
        let prepared = prepare_patch(PreferenceSettingsPatch {
            selected_monitor_key: Some("  ".into()),
            timezone: Some("".into()),
            ..PreferenceSettingsPatch::default()
        })
        .expect("prepare patch");
        apply_patch(&mut payload, &prepared);
        assert!(payload.general.selected_monitor_key.is_none());
        assert!(payload.general.timezone.is_none());
    }

    #[test]
    fn direct_timezone_patch_rejects_unknown_zones_before_any_write() {
        for invalid in [
            "Mars/Olympus",
            "Europe/ThisDoesNotExist",
            "https://example.invalid",
            "Europe/Athens\\nInjected",
            &"X".repeat(129),
        ] {
            assert!(
                prepare_patch(PreferenceSettingsPatch {
                    timezone: Some(invalid.into()),
                    ..PreferenceSettingsPatch::default()
                })
                .is_err(),
                "direct preference patch accepted invalid timezone: {invalid:?}",
            );
        }
    }

    #[test]
    fn timezone_patch_accepts_valid_iana_alias_and_automatic_without_changing_other_settings() {
        let mut payload = PreferencesPayload::default();
        payload.general.timezone = Some("Mars/PreviouslySaved".into());
        payload.shortcuts.go_to_narro_enabled = false;
        // Legacy persisted values are not rewritten by unrelated patches.
        let unrelated = prepare_patch(PreferenceSettingsPatch {
            scrolling_title: Some(true),
            ..PreferenceSettingsPatch::default()
        })
        .expect("unrelated patch must not invalidate a pre-existing legacy setting");
        apply_patch(&mut payload, &unrelated);
        assert_eq!(
            payload.general.timezone.as_deref(),
            Some("Mars/PreviouslySaved")
        );
        assert!(!payload.shortcuts.go_to_narro_enabled);

        for zone in [
            "Europe/Athens",
            "America/New_York",
            "UTC",
            "  Europe/Athens  ",
        ] {
            let prepared = prepare_patch(PreferenceSettingsPatch {
                timezone: Some(zone.into()),
                ..PreferenceSettingsPatch::default()
            })
            .expect("known IANA timezone");
            apply_patch(&mut payload, &prepared);
            assert_eq!(payload.general.timezone.as_deref(), Some(zone.trim()));
            assert!(!payload.shortcuts.go_to_narro_enabled);
        }

        let automatic = prepare_patch(PreferenceSettingsPatch {
            timezone: Some("   ".into()),
            ..PreferenceSettingsPatch::default()
        })
        .expect("Automatic uses an empty token");
        apply_patch(&mut payload, &automatic);
        assert!(payload.general.timezone.is_none());
    }

    #[test]
    fn panel_side_tokens_are_strict() {
        assert!(prepare_patch(PreferenceSettingsPatch {
            focus_panel_side: Some("left".into()),
            ..PreferenceSettingsPatch::default()
        })
        .is_ok());
        assert!(prepare_patch(PreferenceSettingsPatch {
            focus_panel_side: Some("center".into()),
            ..PreferenceSettingsPatch::default()
        })
        .is_err());
    }
}
