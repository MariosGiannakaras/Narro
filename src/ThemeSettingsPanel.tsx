import { type ComponentProps, type ReactNode } from "react";
import {
  BlitzPanelPreferenceSection,
  GeneralPreferenceRows,
  LowerPreferenceSections,
  TimePreferenceRows,
} from "./PreferenceSettingsSections";
import {
  PreferenceSettingsRuntimeProvider,
  usePreferenceSettingsRuntime,
} from "./PreferenceSettingsRuntime";
import { useThemeRuntime } from "./ThemeRuntime";
import type { ThemePreference } from "./themeApi";
import { WindowsShortcutSettingsPanel } from "./WindowsShortcutSettingsPanel";
import { TagSettings } from "./TaskTags";
import { SettingsWorkspaceView } from "./SettingsWorkspaceView";
import "./themeSettingsPanel.css";

type ThemeSettingsPanelViewProps = {
  theme: ThemePreference;
  pending?: boolean;
  error?: string | null;
  onSelectTheme: (theme: ThemePreference) => void;
  loadingContent?: ReactNode;
  beforeGeneral?: ReactNode;
  generalChildren?: ReactNode;
  timeChildren?: ReactNode;
  children?: ReactNode;
};

const THEME_OPTIONS: Array<{ value: ThemePreference; label: string; description: string }> = [
  { value: "system", label: "System", description: "Follow your Windows color mode" },
  { value: "dark", label: "Dark", description: "Use Narro's dark surfaces" },
  { value: "light", label: "Light", description: "Use Narro's light surfaces" },
];

function ThemeChoiceRow({ theme, pending, onSelectTheme }: Pick<ThemeSettingsPanelViewProps, "theme" | "pending" | "onSelectTheme">) {
  return (
        <div className="theme-settings__row">
          <div className="theme-settings__copy">
            <strong>Theme</strong>
            <span className="type-metadata">System follows your current Windows light or dark preference.</span>
          </div>
          <div className="theme-settings__segments" role="group" aria-label="Theme">
            {THEME_OPTIONS.map((option) => {
              const selected = option.value === theme;
              return (
                <button
                  key={option.value}
                  type="button"
                  className={`theme-settings__segment motion-interactive${selected ? " theme-settings__segment--selected" : ""}`}
                  aria-pressed={selected}
                  aria-label={`${option.label} theme — ${option.description}`}
                  disabled={pending}
                  data-theme-option={option.value}
                  onClick={() => onSelectTheme(option.value)}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
        </div>
  );
}

export function ThemeSettingsPanelView({
  theme,
  pending = false,
  error = null,
  onSelectTheme,
  loadingContent,
  beforeGeneral,
  generalChildren,
  timeChildren,
  children,
}: ThemeSettingsPanelViewProps) {
  return (
    <section className="theme-settings" data-theme-settings="true" aria-labelledby="theme-settings-title">
      <header className="theme-settings__header">
        <p className="theme-settings__eyebrow type-metadata">Settings</p>
        <h1 id="theme-settings-title" className="type-page-title">Preferences</h1>
        <p className="theme-settings__intro">Manage Narro's local Windows appearance and shortcuts.</p>
      </header>

      {loadingContent ?? <div className="theme-settings__ready">
      {beforeGeneral}

      <section className="theme-settings__section preference-settings__section" aria-labelledby="theme-general-title">
        <div className="theme-settings__section-heading">
          <div>
            <p className="theme-settings__section-kicker type-metadata">Appearance</p>
            <h2 id="theme-general-title" className="type-section-title">General</h2>
          </div>
          {pending ? <span className="theme-settings__saving" role="status">Saving…</span> : null}
        </div>

        <ThemeChoiceRow theme={theme} pending={pending} onSelectTheme={onSelectTheme} />

        {generalChildren}
        {error ? <div className="theme-settings__error" role="alert">{error}</div> : null}
      </section>

      {timeChildren ? (
        <section className="theme-settings__section preference-settings__section"
          aria-labelledby="theme-time-title" data-preferences-time-section="true">
          <div className="theme-settings__section-heading">
            <h2 id="theme-time-title" className="type-section-title">Time</h2>
          </div>
          {timeChildren}
        </section>
      ) : null}

      {children}
      </div>}
    </section>
  );
}

// Shared production workspace composition; fixtures supply deterministic read
// snapshots and the real presentation without invoking native mutations.
export function MainSettingsView({
  shared, monitors, theme, pending, error, onSelectTheme, preferenceError,
  pendingStatus, loadingContent, tags, shortcuts, onRequestClose,
}: {
  shared: ComponentProps<typeof GeneralPreferenceRows> | null;
  monitors: ComponentProps<typeof BlitzPanelPreferenceSection>["monitors"];
  theme: ThemePreference;
  pending: boolean;
  error: string | null;
  onSelectTheme: (theme: ThemePreference) => void;
  preferenceError?: ReactNode;
  pendingStatus?: ReactNode;
  loadingContent?: ReactNode;
  tags: ReactNode;
  shortcuts: ReactNode;
  onRequestClose: () => void;
}) {
  const general = shared ? <>
    {preferenceError}{pendingStatus}
    <section className="theme-settings__section preference-settings__section" aria-label="General">
      <GeneralPreferenceRows {...shared} />
    </section>
    <section className="theme-settings__section preference-settings__section" aria-label="Time">
      <h2 className="type-section-title">Time</h2>
      <TimePreferenceRows {...shared} />
    </section>
  </> : loadingContent;
  const focus = shared ? <>
    {preferenceError}{pendingStatus}
    <BlitzPanelPreferenceSection {...shared} monitors={monitors} />
    <LowerPreferenceSections {...shared} group="focus" />
  </> : loadingContent;
  const notifications = shared ? <>
    {preferenceError}{pendingStatus}
    <LowerPreferenceSections {...shared} group="notifications" />
  </> : loadingContent;
  const appearance = (
    <section className="theme-settings__section preference-settings__section" aria-label="Appearance">
      <h2 className="type-section-title">Appearance</h2>
      {pending ? <span className="theme-settings__saving" role="status">Saving…</span> : null}
      <ThemeChoiceRow theme={theme} pending={pending} onSelectTheme={onSelectTheme} />
      {error ? <div className="theme-settings__error" role="alert">{error}</div> : null}
    </section>
  );
  return <SettingsWorkspaceView onRequestClose={onRequestClose}
    groups={{ general, focus, notifications, appearance, tags, shortcuts }} />;
}

function ThemeSettingsPanelContent({ onOpenShortcuts, onRequestClose }: { onOpenShortcuts?: () => void; onRequestClose?: () => void }) {
  const { theme, pending, error: themeError, saveTheme } = useThemeRuntime();
  const preferences = usePreferenceSettingsRuntime();
  // Preserve the native save outcome for SoundPreferenceControl's rollback
  // and single-flight lifecycle. Void-discarding this Promise made rejected
  // writes indistinguishable from a successfully committed volume.
  const save = (patch: Parameters<typeof preferences.save>[0], key: Parameters<typeof preferences.save>[1]) =>
    preferences.save(patch, key);

  const beforeGeneral = preferences.snapshot ? (
    <>
      {preferences.error ? (
        <div className="theme-settings__error preference-settings__error" role="alert">
          {preferences.error}
        </div>
      ) : null}
      <BlitzPanelPreferenceSection
        snapshot={preferences.snapshot}
        monitors={preferences.monitors}
        pendingKey={preferences.pendingKey}
        onSave={save}
      />
    </>
  ) : null;

  const loadingContent = !preferences.snapshot ? (
    preferences.loading ? (
      <div className="preference-settings__skeleton" data-preferences-skeleton="true"
        role="status" aria-label="Preparing preferences" aria-busy="true">
        <div aria-hidden="true">
          <section className="preference-settings__skeleton-section">
            <strong>Blitz Panel</strong>
            <div className="preference-settings__skeleton-row">
              <span>Monitor</span>
              <div className="preference-settings__skeleton-monitors">
                {[0, 1, 2].map((index) => (
                  <div key={index} className="preference-settings__skeleton-monitor">
                    <span className="preference-settings__skeleton-screen" />
                    <span className="preference-settings__skeleton-line" />
                  </div>
                ))}
              </div>
            </div>
            <div className="preference-settings__skeleton-row">
              <span>Panel side</span>
              <span className="preference-settings__skeleton-control" />
            </div>
            <div className="preference-settings__skeleton-row">
              <span>Keep Timer position after restart</span>
              <span className="preference-settings__skeleton-switch" />
            </div>
          </section>
          <section className="preference-settings__skeleton-section">
            <strong>General</strong>
            <div className="preference-settings__skeleton-row">
              <span>Theme</span>
              <span className="preference-settings__skeleton-control" />
            </div>
            <div className="preference-settings__skeleton-row">
              <span>Start with Windows</span>
              <span className="preference-settings__skeleton-switch" />
            </div>
          </section>
        </div>
      </div>
    ) : (
      <div className="preference-settings__status" role="alert">
        <p>Preferences could not be opened.</p>
        {preferences.error ? <p>{preferences.error}</p> : null}
        <button type="button" className="motion-interactive" data-preferences-retry="true"
          onClick={preferences.retryInitialLoad}>
          Retry
        </button>
      </div>
    )
  ) : null;

  if (onRequestClose) {
    const snapshot = preferences.snapshot;
    return <MainSettingsView
      shared={snapshot ? { snapshot, pendingKey: preferences.pendingKey, onSave: save } : null}
      monitors={preferences.monitors}
      theme={theme} pending={pending} error={themeError} onSelectTheme={next => void saveTheme(next)}
      preferenceError={preferences.error && snapshot
        ? <div className="theme-settings__error" role="alert">{preferences.error}</div> : null}
      pendingStatus={preferences.pendingKey !== null
        ? <span className="theme-settings__saving" role="status">Saving…</span> : null}
      loadingContent={loadingContent}
      tags={<TagSettings />} shortcuts={<WindowsShortcutSettingsPanel />}
      onRequestClose={onRequestClose} />;
  }

  return (
    <ThemeSettingsPanelView
      theme={theme}
      pending={pending}
      error={themeError}
      onSelectTheme={(next) => void saveTheme(next)}
      loadingContent={loadingContent}
      beforeGeneral={beforeGeneral}
      generalChildren={preferences.snapshot ? (
        <GeneralPreferenceRows
          snapshot={preferences.snapshot}
          pendingKey={preferences.pendingKey}
          onSave={save}
        />
      ) : null}
      timeChildren={preferences.snapshot ? (
        <TimePreferenceRows
          snapshot={preferences.snapshot}
          pendingKey={preferences.pendingKey}
          onSave={save}
        />
      ) : null}
    >
      {preferences.snapshot ? (
        <LowerPreferenceSections
          snapshot={preferences.snapshot}
          pendingKey={preferences.pendingKey}
          onSave={save}
        />
      ) : null}
      {onOpenShortcuts ? (
        <section className="theme-settings__section" data-shortcuts-dialog-entry="true"
          aria-labelledby="theme-shortcuts-title">
          <div className="theme-settings__section-heading">
            <div>
              <p className="theme-settings__section-kicker type-metadata">Windows</p>
              <h2 id="theme-shortcuts-title" className="type-section-title">Shortcuts</h2>
            </div>
            <button type="button" className="theme-settings__shortcut-entry motion-interactive"
              onClick={onOpenShortcuts}>
              View shortcuts
            </button>
          </div>
          <p className="type-metadata">
            Review the three global shortcuts and seven fixed in-app bindings in a dedicated window.
          </p>
        </section>
      ) : <WindowsShortcutSettingsPanel />}
    </ThemeSettingsPanelView>
  );
}

export function ThemeSettingsPanel({ onOpenShortcuts, onRequestClose }: { onOpenShortcuts?: () => void; onRequestClose?: () => void } = {}) {
  return (
    <PreferenceSettingsRuntimeProvider>
      <ThemeSettingsPanelContent onOpenShortcuts={onOpenShortcuts} onRequestClose={onRequestClose} />
    </PreferenceSettingsRuntimeProvider>
  );
}
