import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { hasActiveModalShortcutBoundary } from "./inAppShortcuts";
import { ActionIcon } from "./ActionIcon";

export const SETTINGS_SECTIONS = [
  ["general", "General"],
  ["focus", "Focus"],
  ["notifications", "Notifications"],
  ["appearance", "Appearance"],
  ["tags", "Tags"],
  ["shortcuts", "Shortcuts"],
] as const;
export type SettingsSection = typeof SETTINGS_SECTIONS[number][0];

export function SettingsWorkspaceView({ groups, onRequestClose }: {
  groups: Record<SettingsSection, ReactNode>;
  onRequestClose: () => void;
}) {
  const [section, setSection] = useState<SettingsSection>("general");
  const headingRef = useRef<HTMLHeadingElement>(null);
  const generalRef = useRef<HTMLButtonElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLElement>(null);

  useLayoutEffect(() => { headingRef.current?.focus({ preventScroll: true }); }, []);
  useLayoutEffect(() => {
    rootRef.current?.closest("main")?.scrollTo({ top: 0 });
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
  }, [section]);

  const escape = () => {
    if (section !== "general") {
      setSection("general");
      generalRef.current?.focus();
    } else onRequestClose();
  };
  useEffect(() => {
    const onOrphanedEscape = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.key !== "Escape" || event.isComposing || hasActiveModalShortcutBoundary()) return;
      if (document.querySelector('[data-search-palette="main"]')) return;
      if (document.activeElement !== document.body || !rootRef.current?.isConnected) return;
      event.preventDefault();
      escape();
    };
    window.addEventListener("keydown", onOrphanedEscape);
    return () => window.removeEventListener("keydown", onOrphanedEscape);
  }, [section, onRequestClose]);

  return (
    <section ref={rootRef} className="theme-settings theme-settings--workspace" data-settings-workspace="true"
      aria-labelledby="theme-settings-title" onKeyDown={event => {
        if (event.defaultPrevented || event.key !== "Escape" || event.nativeEvent.isComposing) return;
        event.preventDefault();
        event.stopPropagation();
        escape();
      }}>
      <header className="theme-settings__header theme-settings__workspace-header">
        <h1 ref={headingRef} id="theme-settings-title" tabIndex={-1} className="type-page-title">Preferences</h1>
        <button type="button" className="theme-settings__shortcut-entry motion-interactive"
          data-preferences-close="true" aria-label="Close Preferences" title="Close Preferences" onClick={onRequestClose}>
          <ActionIcon name="close" size={20} />
        </button>
      </header>
      <div className="theme-settings__workspace-layout">
        <nav className="theme-settings__workspace-nav" aria-label="Preferences sections">
          {SETTINGS_SECTIONS.map(([id, label]) => (
            <button key={id} type="button" ref={id === "general" ? generalRef : undefined}
              data-settings-section={id} aria-current={section === id ? "page" : undefined}
              aria-controls="settings-section-content"
              onClick={() => setSection(id)}>{label}</button>
          ))}
        </nav>
        <div ref={bodyRef} id="settings-section-content" className="theme-settings__workspace-body"
          data-settings-active-section={section} role="region" aria-label={SETTINGS_SECTIONS.find(([id]) => id === section)?.[1]}>
          {groups[section]}
        </div>
      </div>
    </section>
  );
}
