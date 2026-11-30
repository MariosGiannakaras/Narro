import { listen } from "@tauri-apps/api/event";
import { useCallback, useEffect, useState } from "react";
import { formatInvokeError } from "./diagnosticApi";
import {
  getPreferenceSettings,
  PREFERENCES_CHANGED_EVENT,
  type PreferenceSettingsSnapshot,
} from "./preferencesApi";

export function usePreferenceSettingsProjection(disabled = false) {
  const [snapshot, setSnapshot] = useState<PreferenceSettingsSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [settled, setSettled] = useState(disabled);
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => {
    setError(null);
    setSettled(false);
    setAttempt((current) => current + 1);
  }, []);

  useEffect(() => {
    if (disabled) {
      setSnapshot(null);
      setError(null);
      setSettled(true);
      return;
    }

    let disposed = false;
    let stopListening: (() => void) | undefined;
    let committed = false;
    let latestRevision: bigint | null = null;
    const publish = (payload: PreferenceSettingsSnapshot, fromEvent: boolean) => {
      if (disposed) return;
      if (payload.commitRevision === undefined) {
        // Compatibility with older sources that do not publish revisions.
        if (latestRevision !== null || (committed && !fromEvent)) return;
      } else {
        const revision = BigInt(payload.commitRevision);
        if (latestRevision !== null && revision < latestRevision) return;
        latestRevision = revision;
      }
      committed = true;
      setSnapshot(payload);
      setError(null);
      setSettled(true);
    };
    setSettled(false);

    // Subscribe first so a commit between mount and read cannot be missed.
    void listen<PreferenceSettingsSnapshot>(PREFERENCES_CHANGED_EVENT, (event) => {
      publish(event.payload, true);
    })
      .then((unlisten) => {
        if (disposed) unlisten();
        else stopListening = unlisten;
      })
      .catch((failure: unknown) => {
        if (!disposed && !committed) setError(formatInvokeError(failure));
      })
      .then(() => disposed ? null : getPreferenceSettings())
      .then((payload) => {
        if (payload !== null) publish(payload, false);
      })
      .catch((failure: unknown) => {
        if (!disposed && !committed) setError(formatInvokeError(failure));
      })
      .finally(() => {
        if (!disposed) setSettled(true);
      });

    return () => {
      disposed = true;
      stopListening?.();
    };
  }, [attempt, disabled]);

  return { snapshot, error, settled, retry };
}
