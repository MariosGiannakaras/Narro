import { useEffect, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { formatInvokeError } from "./diagnosticApi";
import "./mainTitleBar.css";

type WindowAction = "minimize" | "maximize" | "close";

export function MainTitleBar({ fixtureMode = false }: { fixtureMode?: boolean }) {
  const [maximized, setMaximized] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const revision = useRef(0);

  useEffect(() => {
    if (fixtureMode || !isTauri()) return;
    const main = getCurrentWindow();
    let disposed = false;
    let stop: (() => void) | undefined;
    async function readMaximized() {
      const current = ++revision.current;
      try {
        const next = await main.isMaximized();
        if (!disposed && current === revision.current) setMaximized(next);
      } catch (failure) {
        if (!disposed && current === revision.current) setError(formatInvokeError(failure));
      }
    }
    void main.onResized(() => { void readMaximized(); })
      .then(unlisten => {
        if (disposed) unlisten();
        else {
          stop = unlisten;
          void readMaximized();
        }
      })
      .catch(failure => {
        if (!disposed) setError(formatInvokeError(failure));
      });
    return () => {
      disposed = true;
      stop?.();
    };
  }, [fixtureMode]);

  async function act(action: WindowAction) {
    if (fixtureMode || !isTauri() || inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setError(null);
    try {
      const main = getCurrentWindow();
      if (action === "minimize") await main.minimize();
      else if (action === "maximize") {
        await main.toggleMaximize();
        const current = ++revision.current;
        const next = await main.isMaximized();
        if (current === revision.current) setMaximized(next);
      } else {
        // Match native Close, not Quit: the existing tray/Focus lifecycle owns
        // process survival and the existing recreation command.
        await main.close();
      }
    } catch (failure) {
      setError(formatInvokeError(failure));
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  return (
    <div className="main-titlebar" data-main-titlebar="true">
      <div className="main-titlebar__drag" data-tauri-drag-region aria-hidden="true" />
      <div className="main-titlebar__controls" role="group" aria-label="Window controls">
        <button type="button" data-window-action="minimize" aria-label="Minimize" title="Minimize"
          aria-disabled={pending} onClick={() => void act("minimize")}>
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M2 6h8" /></svg>
        </button>
        <button type="button" data-window-action="maximize" aria-label={maximized ? "Restore" : "Maximize"}
          title={maximized ? "Restore" : "Maximize"} aria-disabled={pending} onClick={() => void act("maximize")}>
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
            {maximized ? <path d="M4 4V2h6v6H8M2 4h6v6H2z" /> : <rect x="2" y="2" width="8" height="8" />}
          </svg>
        </button>
        <button type="button" data-window-action="close" aria-label="Close window" title="Close window"
          aria-disabled={pending} onClick={() => void act("close")}>
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="m2 2 8 8M10 2l-8 8" /></svg>
        </button>
      </div>
      {error ? <div className="main-titlebar__error" role="alert">{error}</div> : null}
    </div>
  );
}
