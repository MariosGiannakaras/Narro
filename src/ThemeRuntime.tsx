import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { listen } from "@tauri-apps/api/event";
import { formatInvokeError } from "./diagnosticApi";
import {
  getThemePreference,
  isThemePreference,
  setThemePreference,
  THEME_PREFERENCE_CHANGED_EVENT,
  type ThemePreference,
} from "./themeApi";

type ThemeRuntimeValue = {
  theme: ThemePreference;
  pending: boolean;
  error: string | null;
  saveTheme: (theme: ThemePreference) => Promise<void>;
};

const ThemeRuntimeContext = createContext<ThemeRuntimeValue | null>(null);

function rootTheme(): ThemePreference {
  const candidate = document.documentElement.dataset.theme;
  return isThemePreference(candidate) ? candidate : "system";
}

export function applyThemePreference(theme: ThemePreference) {
  document.documentElement.dataset.theme = theme;
}

export function ThemeRuntimeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<ThemePreference>(rootTheme);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const mountedRef = useRef(false);
  const writeInFlightRef = useRef(false);
  const readEpochRef = useRef(0);
  const currentThemeRef = useRef(theme);

  const publish = (next: ThemePreference) => {
    currentThemeRef.current = next;
    applyThemePreference(next);
    setTheme(next);
  };

  const reconcile = async () => {
    const epoch = ++readEpochRef.current;
    try {
      const persisted = await getThemePreference();
      if (!mountedRef.current || epoch !== readEpochRef.current) return;
      publish(persisted);
      setError(null);
    } catch (failure: unknown) {
      if (mountedRef.current && epoch === readEpochRef.current) setError(formatInvokeError(failure));
    }
  };

  useEffect(() => {
    mountedRef.current = true;
    let disposed = false;
    let stopListening: (() => void) | undefined;

    applyThemePreference(rootTheme());

    const install = async () => {
      try {
        const unlisten = await listen<ThemePreference>(
          THEME_PREFERENCE_CHANGED_EVENT,
          (event) => {
            if (disposed) return;
            if (!isThemePreference(event.payload)) {
              setError("[THEME_PREFERENCE_FAILED] Received an invalid theme preference event.");
              return;
            }
            // Events carry a value but not a commit revision. A fresh persisted
            // read, not IPC arrival order, determines the current theme.
            void reconcile();
          },
        );
        if (disposed) { unlisten(); return; }
        stopListening = unlisten;
      } catch (failure: unknown) {
        if (!disposed) setError(formatInvokeError(failure));
      }
      if (!disposed) await reconcile();
    };
    void install();
    const onFocus = () => { void reconcile(); };
    window.addEventListener("focus", onFocus);
    return () => {
      disposed = true;
      mountedRef.current = false;
      ++readEpochRef.current;
      window.removeEventListener("focus", onFocus);
      stopListening?.();
    };
  }, []);

  async function saveTheme(next: ThemePreference) {
    if (writeInFlightRef.current || next === currentThemeRef.current) return;
    writeInFlightRef.current = true;
    ++readEpochRef.current;
    setPending(true);
    setError(null);
    try {
      await setThemePreference(next);
      // A newer external commit may already exist. Never preview the selection
      // or publish an unversioned write response over a later persisted theme.
      if (mountedRef.current) await reconcile();
    } catch (failure: unknown) {
      if (mountedRef.current) {
        await reconcile();
        if (mountedRef.current) setError(formatInvokeError(failure));
      }
    } finally {
      writeInFlightRef.current = false;
      if (mountedRef.current) setPending(false);
    }
  }

  const value: ThemeRuntimeValue = { theme, pending, error, saveTheme };
  return <ThemeRuntimeContext.Provider value={value}>{children}</ThemeRuntimeContext.Provider>;
}

export function useThemeRuntime(): ThemeRuntimeValue {
  const value = useContext(ThemeRuntimeContext);
  if (!value) {
    throw new Error("useThemeRuntime must be used inside ThemeRuntimeProvider");
  }
  return value;
}
