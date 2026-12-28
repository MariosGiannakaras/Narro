import type { ReactNode } from "react";
import {
  DEFAULT_NOTIFICATION_SOUND,
  DEFAULT_SUCCESS_SOUND,
  DEFAULT_TASK_ALERT_SOUND,
} from "./localSoundCatalog";
import { SoundPreferenceControl } from "./SoundPreferenceControl";
import { TimezonePreferenceSelector } from "./TimezonePreferenceSelector";
import { findSelectedMonitor, type MonitorDescriptor } from "./diagnosticApi";
import type {
  FocusPanelSidePreference,
  PreferenceSettingsPatch,
  PreferenceSettingsSnapshot,
} from "./preferencesApi";
import type { PreferencePendingKey } from "./PreferenceSettingsRuntime";
import "./preferenceSettingsSections.css";
import "./successSoundPreference.css";

type CommonProps = {
  snapshot: PreferenceSettingsSnapshot;
  monitors: MonitorDescriptor[];
  pendingKey: PreferencePendingKey | null;
  onSave: (
    patch: PreferenceSettingsPatch,
    key: PreferencePendingKey,
  ) => void | Promise<boolean>;
};

const MINUTE_OPTIONS = [5, 10, 15, 20, 25, 30, 45, 60] as const;

function Switch({
  checked,
  disabled = false,
  label,
  onChange,
  saving,
}: {
  checked: boolean;
  disabled?: boolean;
  label: string;
  onChange: (checked: boolean) => void;
  saving: boolean;
}) {
  return (
    <button
      type="button"
      className="preference-settings__switch motion-interactive"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      aria-disabled={saving || undefined}
      data-switch-state={checked ? "on" : "off"}
      onClick={() => {
        if (!saving) onChange(!checked);
      }}
    >
      <span aria-hidden="true" />
    </button>
  );
}

function Row({
  title,
  detail,
  children,
  infoGlyph = false,
  nested = false,
  unavailable = false,
}: {
  title: string;
  detail: string;
  children: ReactNode;
  infoGlyph?: boolean;
  nested?: boolean;
  unavailable?: boolean;
}) {
  return (
    <div
      className={`preference-settings__row${nested ? " preference-settings__row--nested" : ""}`}
      data-preference-unavailable={unavailable ? "true" : "false"}
    >
      <div className="preference-settings__copy">
        <strong>{infoGlyph ? <span className="preference-settings__info-glyph" aria-hidden="true">i</span> : null}{title}</strong>
        <span className="type-metadata">{detail}</span>
      </div>
      <div className="preference-settings__control">{children}</div>
    </div>
  );
}

function DurationSelect({
  valueSeconds,
  disabled,
  label,
  onChange,
}: {
  valueSeconds: number;
  disabled: boolean;
  label: string;
  onChange: (seconds: number) => void;
}) {
  const valueMinutes = Math.max(1, Math.round(valueSeconds / 60));
  const values = MINUTE_OPTIONS.includes(valueMinutes as (typeof MINUTE_OPTIONS)[number])
    ? MINUTE_OPTIONS
    : [...MINUTE_OPTIONS, valueMinutes].sort((a, b) => a - b);
  return (
    <select
      aria-label={label}
      value={valueMinutes}
      disabled={disabled}
      onChange={(event) => onChange(Number(event.target.value) * 60)}
    >
      {values.map((minutes) => <option key={minutes} value={minutes}>{minutes} min{minutes === 1 ? "" : "s"}</option>)}
    </select>
  );
}

function monitorLabel(monitor: MonitorDescriptor): string {
  const name = monitor.friendlyName?.trim() || `Display ${monitor.index + 1}`;
  return `${name} · ${monitor.size.width}×${monitor.size.height} · ${Math.round(monitor.scaleFactor * 100)}%`;
}

export function BlitzPanelPreferenceSection({
  snapshot,
  monitors,
  pendingKey,
  onSave,
}: CommonProps) {
  const selected = snapshot.general.selectedMonitorKey ?? "";
  const resolvedSelectedMonitor = selected ? findSelectedMonitor(selected, monitors) : null;
  const selectedStillAvailable = !selected || resolvedSelectedMonitor !== null;
  const automaticSelected = !selected;
  return (
    <section className="theme-settings__section preference-settings__section" aria-labelledby="preferences-blitz-panel-title">
      <div className="theme-settings__section-heading">
        <div>
          <p className="theme-settings__section-kicker type-metadata">Window placement</p>
          <h2 id="preferences-blitz-panel-title" className="type-section-title">Blitz Panel</h2>
        </div>
      </div>
      <Row
        title="Monitor"
        detail={selectedStillAvailable
          ? "Choose which Windows work area owns the Focus Panel."
          : "The saved display is unavailable. Choose a current display or use the primary display automatically."}
      >
        <div className="preference-settings__monitor-options" data-preferences-monitor-selector="true">
          <div className="preference-settings__monitor-grid" role="group" aria-label="Focus Panel monitor">
            <button type="button" className="preference-settings__monitor-option motion-interactive"
              aria-pressed={automaticSelected}
              data-preference-monitor="automatic" data-selected={automaticSelected ? "true" : "false"}
              disabled={pendingKey !== null}
              onClick={() => onSave({ selectedMonitorKey: "" }, "monitor")}>
              <span className="preference-settings__monitor-preview" aria-hidden="true">
                <span className="preference-settings__monitor-preview-screen" />
              </span>
              <strong>Automatic</strong>
              <span className="type-metadata">Primary display</span>
            </button>
            {monitors.map((monitor) => {
              const isSelected = resolvedSelectedMonitor?.key === monitor.key;
              return (
                <button key={monitor.key} type="button"
                  className="preference-settings__monitor-option motion-interactive"
                  aria-label={`Screen ${monitor.index + 1}: ${monitorLabel(monitor)}`}
                  aria-pressed={isSelected}
                  data-preference-monitor={monitor.key}
                  data-selected={isSelected ? "true" : "false"}
                  disabled={pendingKey !== null}
                  onClick={() => onSave({ selectedMonitorKey: monitor.key }, "monitor")}>
                  <span className="preference-settings__monitor-preview" aria-hidden="true">
                    <span className="preference-settings__monitor-preview-screen">
                      {monitor.desktopPreviewDataUrl ? (
                        <img src={monitor.desktopPreviewDataUrl} alt="" draggable={false} data-preference-monitor-desktop-preview="true" />
                      ) : (
                        <span data-preference-monitor-dimensions="true">
                          {monitor.size.width}×{monitor.size.height}
                        </span>
                      )}
                    </span>
                  </span>
                  <strong>{monitor.friendlyName?.trim() || `Screen ${monitor.index + 1}`}</strong>
                  <span className="type-metadata">{monitor.size.width}×{monitor.size.height}</span>
                </button>
              );
            })}
          </div>
          {!selectedStillAvailable ? (
            <p className="preference-settings__monitor-unavailable type-metadata" role="status"
              data-saved-monitor-unavailable="__saved_monitor_unavailable__">
              Saved display unavailable. Select an available screen or Automatic to recover.
            </p>
          ) : null}
        </div>
      </Row>
      <Row infoGlyph title="Panel side" detail="Place the Focus Panel near the selected monitor's left or right edge, with a small top and side gap.">
        <div className="theme-settings__segments" role="group" aria-label="Blitz Panel Side">
          {(["left", "right"] as FocusPanelSidePreference[]).map((side) => {
            const selectedSide = snapshot.general.focusPanelSide === side;
            return (
              <button
                key={side}
                type="button"
                className={`theme-settings__segment motion-interactive${selectedSide ? " theme-settings__segment--selected" : ""}`}
                aria-pressed={selectedSide}
                disabled={pendingKey !== null}
                data-panel-side={side}
                onClick={() => onSave({ focusPanelSide: side }, "side")}
              >
                {side === "left" ? "Left" : "Right"}
              </button>
            );
          })}
        </div>
      </Row>
      <Row
        title="Keep Timer position after restart"
        detail="Off: every new Narro launch starts the Timer at the Panel. On: remember the last moved Timer position across launches. During one run the Timer always remembers where you dragged it."
      >
        <Switch
          checked={snapshot.general.rememberTimerPositionOnRestart}
          saving={pendingKey !== null}
          label="Keep Floating Timer position after restarting Narro"
          onChange={(rememberTimerPositionOnRestart) =>
            onSave({ rememberTimerPositionOnRestart }, "timerPositionRestart")}
        />
      </Row>
    </section>
  );
}

export function GeneralPreferenceRows({
  snapshot,
  pendingKey,
  onSave,
}: Pick<CommonProps, "snapshot" | "pendingKey" | "onSave">) {
  const autostartMatches = snapshot.general.openOnLogin === snapshot.general.autostartEnabled;
  return (
    <>
      <Row
        title="Start with Windows"
        detail={autostartMatches
          ? "Start Narro automatically when Windows starts."
          : "Saved preference and Windows autostart are out of sync; toggling this will reconcile them."}
      >
        <Switch
          checked={snapshot.general.openOnLogin}
          saving={pendingKey !== null}
          label="Start Narro with Windows"
          onChange={(openOnLogin) => onSave({ openOnLogin }, "openOnLogin")}
        />
      </Row>
      <Row title="Reopen last list" detail="Start with the last list you opened. If unavailable, show Home.">
        <Switch
          checked={snapshot.general.reopenLastList}
          saving={pendingKey !== null}
          label="Reopen last list on startup"
          onChange={(reopenLastList) => onSave({ reopenLastList }, "reopenLastList")}
        />
      </Row>
      <Row title="Hide EST / Time Taken" detail="Keep task timing quieter until you hover or focus a task.">
        <Switch
          checked={snapshot.general.hideTaskTimes}
          saving={pendingKey !== null}
          label="Hide task EST and Time Taken"
          onChange={(hideTaskTimes) => onSave({ hideTaskTimes }, "hideTaskTimes")}
        />
      </Row>
      <Row infoGlyph title="Auto-parse EST from title" detail="Recognize a supported estimate suffix when creating a task.">
        <Switch
          checked={snapshot.general.autoParseEstFromTitle}
          saving={pendingKey !== null}
          label="Auto-parse EST from task title"
          onChange={(autoParseEstFromTitle) => onSave({ autoParseEstFromTitle }, "autoParseEst")}
        />
      </Row>
    </>
  );
}

// SS-C07 presents Time as a separate section. Preserve the saved value and
// existing selector/validation authority while regrouping its presentation.
export function TimePreferenceRows({
  snapshot,
  pendingKey,
  onSave,
}: Pick<CommonProps, "snapshot" | "pendingKey" | "onSave">) {
  return (
    <Row infoGlyph title="Timezone" detail="Select a time zone for reports and scheduled tasks, or follow your Windows time zone.">
      <TimezonePreferenceSelector
        timezone={snapshot.general.timezone}
        disabled={pendingKey !== null}
        onChange={(timezone) => onSave({ timezone }, "timezone")}
      />
    </Row>
  );
}

export function LowerPreferenceSections({
  snapshot,
  pendingKey,
  onSave,
  group = "all",
}: Pick<CommonProps, "snapshot" | "pendingKey" | "onSave"> & { group?: "all" | "focus" | "notifications" }) {
  const busy = pendingKey !== null;
  const soundUnavailable = !snapshot.localSoundCatalogAvailable;
  return (
    <>
      {group !== "notifications" ? (
      <section className="theme-settings__section preference-settings__section" aria-labelledby="preferences-blitz-mode-title">
        <div className="theme-settings__section-heading">
          <div>
            <p className="theme-settings__section-kicker type-metadata">Focus timing</p>
            <h2 id="preferences-blitz-mode-title" className="type-section-title">Blitz mode settings</h2>
          </div>
        </div>
        <Row title="Pomodoros" detail="Use sprint and break durations instead of task EST for new Focus starts.">
          <Switch
            checked={snapshot.focus.pomodoroEnabled}
            saving={busy}
            label="Enable Pomodoros"
            onChange={(pomodoroEnabled) => onSave({ pomodoroEnabled }, "pomodoro")}
          />
        </Row>
        {snapshot.focus.pomodoroEnabled ? (
          <>
        <Row title="Work sprint" detail="Length of each Pomodoro work interval." nested>
          <DurationSelect
            valueSeconds={snapshot.focus.pomodoroWorkSeconds}
            disabled={busy || !snapshot.focus.pomodoroEnabled}
            label="Pomodoro work sprint"
            onChange={(pomodoroWorkSeconds) => onSave({ pomodoroWorkSeconds }, "pomodoroWork")}
          />
        </Row>
        <Row title="Pomodoro break" detail="Automatic break length after a completed sprint." nested>
          <DurationSelect
            valueSeconds={snapshot.focus.pomodoroBreakSeconds}
            disabled={busy || !snapshot.focus.pomodoroEnabled}
            label="Pomodoro break duration"
            onChange={(pomodoroBreakSeconds) => onSave({ pomodoroBreakSeconds }, "pomodoroBreak")}
          />
        </Row>
                  </>
        ) : null}
        <Row title="Default break length" detail="Used by Start Break in Focus and the in-app shortcut.">
          <DurationSelect
            valueSeconds={snapshot.focus.defaultBreakSeconds}
            disabled={busy}
            label="Default manual break duration"
            onChange={(defaultBreakSeconds) => onSave({ defaultBreakSeconds }, "defaultBreak")}
          />
        </Row>
        <Row title="Scrolling title on live timer" detail="Scroll long live-task titles instead of keeping them truncated.">
          <Switch
            checked={snapshot.focus.scrollingTitle}
            saving={busy}
            label="Scrolling title on live timer"
            onChange={(scrollingTitle) => onSave({ scrollingTitle }, "scrollingTitle")}
          />
        </Row>
      </section>
      ) : null}

      {group !== "focus" ? <>
      <section className="theme-settings__section preference-settings__section" aria-labelledby="preferences-alerts-title">
        <div className="theme-settings__section-heading">
          <div>
            <p className="theme-settings__section-kicker type-metadata">Attention</p>
            <h2 id="preferences-alerts-title" className="type-section-title">Alerts</h2>
          </div>
        </div>
        <Row title="Timed alerts during a task" detail="Enable periodic local reminders while focused.">
          <Switch
            checked={snapshot.alerts.timedAlertsEnabled}
            saving={busy}
            label="Timed task alerts"
            onChange={(timedAlertsEnabled) => onSave({ timedAlertsEnabled }, "timedAlerts")}
          />
        </Row>
        {snapshot.alerts.timedAlertsEnabled ? (
          <>
        <Row title="Task alert interval" detail="How often a timed task alert may occur." nested>
          <DurationSelect
            valueSeconds={snapshot.alerts.taskAlertIntervalSeconds}
            disabled={busy || !snapshot.alerts.timedAlertsEnabled}
            label="Task alert interval"
            onChange={(taskAlertIntervalSeconds) => onSave({ taskAlertIntervalSeconds }, "taskAlertInterval")}
          />
        </Row>
        <Row
          title="Task alert sound"
          detail={soundUnavailable
            ? "The local Narro sound catalog is unavailable."
            : "Choose a bundled local Narro sound. Starting another preview stops the current one."}
          nested
          unavailable={soundUnavailable}
        >
          {soundUnavailable ? (
            <button type="button" disabled className="preference-settings__unavailable">Preview unavailable</button>
          ) : (
            <SoundPreferenceControl
              selectedSound={snapshot.alerts.taskAlertSound}
              defaultSound={DEFAULT_TASK_ALERT_SOUND}
              volumePercent={snapshot.alerts.taskAlertVolumePercent}
              disabled={!snapshot.alerts.timedAlertsEnabled}
                saving={busy}
              soundLabel="Task alert sound"
              volumeLabel="Task alert volume"
              onSoundChange={(taskAlertSound) => onSave({ taskAlertSound }, "taskAlertSound")}
              onVolumeCommit={(taskAlertVolumePercent) => onSave(
                { taskAlertVolumePercent },
                "taskAlertVolume",
              )}
            />
          )}
        </Row>
        <Row title="Animated flash on timer" detail="Briefly highlight the active task and timer when a timed alert occurs.">
          <Switch
            checked={snapshot.alerts.animatedTimerFlash}
            saving={busy}
            label="Animated timer flash"
            onChange={(animatedTimerFlash) => onSave({ animatedTimerFlash }, "timerFlash")}
          />
        </Row>
                  </>
        ) : null}
        <Row title="Notification alerts" detail="Allow local Windows notification alerts for relevant timer events.">
          <Switch
            checked={snapshot.alerts.notificationAlertsEnabled}
            saving={busy}
            label="Notification alerts"
            onChange={(notificationAlertsEnabled) => onSave({ notificationAlertsEnabled }, "notificationAlerts")}
          />
        </Row>
        {snapshot.alerts.notificationAlertsEnabled ? (
          <>
        <Row
          title="Notification sound"
          detail={soundUnavailable
            ? "The local Narro sound catalog is unavailable."
            : "Choose the bundled local sound used by notification-alert preferences."}
          nested
          unavailable={soundUnavailable}
        >
          {soundUnavailable ? (
            <button type="button" disabled className="preference-settings__unavailable">Preview unavailable</button>
          ) : (
            <SoundPreferenceControl
              selectedSound={snapshot.alerts.notificationSound}
              defaultSound={DEFAULT_NOTIFICATION_SOUND}
              volumePercent={snapshot.alerts.notificationVolumePercent}
              disabled={!snapshot.alerts.notificationAlertsEnabled}
                saving={busy}
              soundLabel="Notification sound"
              volumeLabel="Notification sound volume"
              onSoundChange={(notificationSound) => onSave(
                { notificationSound },
                "notificationSound",
              )}
              onVolumeCommit={(notificationVolumePercent) => onSave(
                { notificationVolumePercent },
                "notificationVolume",
              )}
            />
          )}
        </Row>
                  </>
        ) : null}
        <Row title="Schedule reminders" detail="Enable local reminders for scheduled tasks.">
          <Switch
            checked={snapshot.alerts.scheduleRemindersEnabled}
            saving={busy}
            label="Schedule reminders"
            onChange={(scheduleRemindersEnabled) => onSave({ scheduleRemindersEnabled }, "scheduleReminders")}
          />
        </Row>
        {snapshot.alerts.scheduleRemindersEnabled ? (
          <>
        <Row title="Reminder timing" detail="Lead time before the scheduled task." nested>
          <DurationSelect
            valueSeconds={snapshot.alerts.reminderLeadSeconds}
            disabled={busy || !snapshot.alerts.scheduleRemindersEnabled}
            label="Schedule reminder lead time"
            onChange={(reminderLeadSeconds) => onSave({ reminderLeadSeconds }, "reminderLead")}
          />
        </Row>
                </>
        ) : null}
        </section>

      <section className="theme-settings__section preference-settings__section" aria-labelledby="preferences-celebration-title">
        <div className="theme-settings__section-heading">
          <div>
            <p className="theme-settings__section-kicker type-metadata">Completion</p>
            <h2 id="preferences-celebration-title" className="type-section-title">Celebrate task completion</h2>
          </div>
        </div>
        <Row title="Show success screen" detail="Show the full celebration. When off, choose Next, Break or Close in a compact row.">
          <Switch
            checked={snapshot.celebration.showSuccessScreen}
            saving={busy}
            label="Show success screen"
            onChange={(showSuccessScreen) => onSave({ showSuccessScreen }, "successScreen")}
          />
        </Row>
        {snapshot.celebration.showSuccessScreen ? (
          <>
        <Row title="Fun GIF" detail="Show a brief offline celebration animation on the success screen." nested>
          <Switch
            checked={snapshot.celebration.funGif}
            disabled={!snapshot.celebration.showSuccessScreen}
            saving={busy}
            label="Fun GIF on success screen"
            onChange={(funGif) => onSave({ funGif }, "funGif")}
          />
        </Row>
                  </>
        ) : null}
        <Row
          title="Success sound effect"
          detail={soundUnavailable
            ? "The local Narro sound catalog is unavailable."
            : "Control the bundled completion sound independently of the success screen."}
          nested
          unavailable={soundUnavailable}
        >
          <div className="preference-settings__success-sound-actions">
            {soundUnavailable ? (
              <button type="button" disabled className="preference-settings__unavailable">Preview unavailable</button>
            ) : (
              <SoundPreferenceControl
                selectedSound={snapshot.celebration.successSound}
                defaultSound={DEFAULT_SUCCESS_SOUND}
                volumePercent={snapshot.celebration.successSoundVolumePercent}
                disabled={!snapshot.celebration.successSoundEnabled}
                saving={busy}
                soundLabel="Success sound"
                volumeLabel="Success sound volume"
                onSoundChange={(successSound) => onSave({ successSound }, "successSound")}
                onVolumeCommit={(successSoundVolumePercent) => onSave(
                  { successSoundVolumePercent },
                  "successSoundVolume",
                )}
              />
            )}
            <Switch
              checked={snapshot.celebration.successSoundEnabled}
              saving={busy}
              label="Success sound effect"
              onChange={(successSoundEnabled) => onSave(
                { successSoundEnabled },
                "successSoundEnabled",
              )}
            />
          </div>
        </Row>
      </section>
      </> : null}
    </>
  );
}
