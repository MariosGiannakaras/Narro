import { access, readFile } from "node:fs/promises";
import path from "node:path";

const root = process.cwd();

function invariant(condition, message) {
  if (!condition) {
    throw new Error(`Configuration invariant failed: ${message}`);
  }
}

async function readJson(relativePath) {
  const absolutePath = path.join(root, relativePath);
  try {
    return JSON.parse(await readFile(absolutePath, "utf8"));
  } catch (error) {
    throw new Error(`Unable to parse ${relativePath}: ${error.message}`, { cause: error });
  }
}

async function readText(relativePath) {
  const absolutePath = path.join(root, relativePath);
  try {
    return await readFile(absolutePath, "utf8");
  } catch (error) {
    throw new Error(`Unable to read ${relativePath}: ${error.message}`, { cause: error });
  }
}

async function requireFile(relativePath) {
  try {
    await access(path.join(root, relativePath));
  } catch (error) {
    throw new Error(`Required repository file is missing: ${relativePath}`, { cause: error });
  }
}

const [
  packageJson,
  tauriConfig,
  tauriCiConfig,
  tauriPhysicalConfig,
  tauriDiagnosticConfig,
  capability,
] = await Promise.all([
  readJson("package.json"),
  readJson("src-tauri/tauri.conf.json"),
  readJson("src-tauri/tauri.ci.conf.json"),
  readJson("src-tauri/tauri.physical.conf.json"),
  readJson("src-tauri/tauri.diagnostic.conf.json"),
  readJson("src-tauri/capabilities/default.json"),
]);

invariant(packageJson.name === "narro", "package name must remain 'narro'");
invariant(tauriConfig.productName === "Narro", "Tauri productName must remain 'Narro'");
invariant(
  typeof tauriConfig.identifier === "string" && tauriConfig.identifier.trim().length > 0,
  "Tauri identifier must be non-empty",
);
invariant(
  packageJson.version === tauriConfig.version,
  "package.json and tauri.conf.json versions must match",
);
invariant(tauriConfig.build?.frontendDist === "../dist", "frontendDist must be ../dist");
invariant(
  tauriConfig.build?.beforeBuildCommand === "npm run build",
  "normal Tauri builds must retain the frontend beforeBuildCommand",
);
invariant(
  tauriCiConfig.build?.beforeBuildCommand === null,
  "CI Tauri override must reuse the preflight-built frontend instead of rebuilding it",
);
invariant(
  packageJson.scripts?.["tauri:ci"] === "tauri build --config src-tauri/tauri.ci.conf.json",
  "tauri:ci must build with the CI config override",
);
invariant(
  packageJson.scripts?.["tauri:physical-ci"] === "tauri build --config src-tauri/tauri.physical.conf.json",
  "tauri:physical-ci must build with the production-window physical config overlay",
);
invariant(
  packageJson.scripts?.["tauri:diagnostic-ci"]
    === "tauri build --no-bundle --config src-tauri/tauri.diagnostic.conf.json",
  "tauri:diagnostic-ci must build the isolated Main-diagnostics/product-Focus config",
);
invariant(
  tauriPhysicalConfig.build?.beforeBuildCommand === "node scripts/build-physical-frontend.mjs"
    && tauriPhysicalConfig.build?.frontendDist === "../dist-physical"
    && JSON.stringify(tauriPhysicalConfig.build?.features) === '["physical-observability"]'
    && tauriPhysicalConfig.app === undefined,
  "physical CI config must isolate test-only tracing without overriding production window URLs",
);
const diagnosticWindows = tauriDiagnosticConfig.app?.windows ?? [];
const diagnosticMain = diagnosticWindows.find((window) => window.label === "main");
const diagnosticFocus = diagnosticWindows.find((window) => window.label === "focusSurface");
invariant(
  tauriDiagnosticConfig.build?.beforeBuildCommand === null
    && diagnosticWindows.length === 2,
  "diagnostic CI config must reuse preflight dist and define exactly main + focusSurface",
);
invariant(
  diagnosticMain?.url === "index.html?diagnostics=1",
  "diagnostic artifact must enable diagnostics only in Main",
);
invariant(
  diagnosticFocus?.url === "focus.html",
  "diagnostic artifact must retain the real product Focus surface",
);
invariant(
  tauriDiagnosticConfig.identifier === "com.mariosg.Narro.M1Diagnostic"
    && tauriDiagnosticConfig.identifier !== tauriConfig.identifier,
  "diagnostic artifact must use a distinct Tauri identifier so app-data/WebView state cannot share the production Narro namespace",
);
invariant(
  !JSON.stringify(tauriDiagnosticConfig).includes("runtimeVisual"),
  "diagnostic artifact must never activate runtimeVisual fixtures",
);
invariant(tauriConfig.bundle?.active === true, "Windows bundle generation must remain enabled");

invariant(
  packageJson.scripts?.["test:ci-tiering"] === "node scripts/test-ci-tiering.mjs",
  "CI tiering contract test must be registered",
);

const windows = tauriConfig.app?.windows;
invariant(Array.isArray(windows), "Tauri app.windows must be an array");
invariant(windows.length === 2, "Narro must define exactly main and one persistent focusSurface WebView");

const labels = windows.map((window) => window.label);
invariant(new Set(labels).size === labels.length, "Tauri window labels must be unique");
invariant(
  [...labels].sort().join(",") === "focusSurface,main",
  "window labels must be exactly main and focusSurface",
);

for (const window of windows) {
  invariant(
    Number.isFinite(window.width) && window.width > 0,
    `window '${window.label}' width must be positive and finite`,
  );
  invariant(
    Number.isFinite(window.height) && window.height > 0,
    `window '${window.label}' height must be positive and finite`,
  );
}

const mainWindow = windows.find((window) => window.label === "main");
const focusWindow = windows.find((window) => window.label === "focusSurface");
invariant(mainWindow?.url === "index.html", "main must load index.html");
for (const [label, config] of [["production", tauriConfig], ["CI", tauriCiConfig], ["diagnostic", tauriDiagnosticConfig]]) {
  const main = config.app?.windows?.find((window) => window.label === "main");
  invariant(main?.dragDropEnabled === false,
    `${label} Main must permit Windows HTML5 task drag/drop by disabling Tauri's native handler`);
  invariant(main?.decorations === false && main.resizable !== false && main.maximizable !== false
    && main.minimizable !== false && main.closable !== false,
    `${label} Main must have custom chrome and retain native resize/window actions`);
  invariant(main.title === mainWindow.title && main.width === mainWindow.width && main.height === mainWindow.height,
    `${label} Main must share production title and initial geometry`);
}
const nativeWindowSource = await readText("src-tauri/src/lib.rs");
const recreatedMainBuilder = nativeWindowSource.slice(nativeWindowSource.indexOf("fn build_main_window("),
  nativeWindowSource.indexOf("async fn show_or_recreate_main("));
invariant(recreatedMainBuilder.includes("WebviewWindowBuilder::from_config(app_handle, config)")
  && recreatedMainBuilder.includes(".find(|window| window.label == MAIN_WINDOW_LABEL)")
  && !recreatedMainBuilder.includes(".inner_size(")
  && !recreatedMainBuilder.includes(".title("),
  "recreated Main must inherit the effective startup configuration including diagnostic URL and HTML5 drag/drop");
const mainChromeCapability = await readJson("src-tauri/capabilities/main-chrome.json");
invariant(mainChromeCapability.windows?.join(",") === "main"
  && ["core:window:allow-minimize", "core:window:allow-toggle-maximize", "core:window:allow-close", "core:window:allow-start-dragging"]
    .every(permission => mainChromeCapability.permissions.includes(permission))
  && mainChromeCapability.permissions.length === 4,
  "custom window actions must be scoped only to Main");
invariant(focusWindow?.url === "focus.html", "focusSurface must load focus.html");
invariant(focusWindow?.visible === false, "focusSurface must start hidden");
invariant(focusWindow?.decorations === false, "focusSurface must remain frameless");
invariant(focusWindow?.transparent === true, "focusSurface must retain a transparent native/WebView canvas");
invariant(
  focusWindow?.width === 340 && focusWindow?.height === 700,
  "focusSurface must use the validated fixed 340x700 logical host",
);
invariant(
  focusWindow?.alwaysOnTop !== true,
  "focusSurface starts in Panel presentation and must not start topmost",
);

// Keep the packaged WebViews local. Development HMR must not relax production.
const policy = tauriConfig.app?.security?.csp;
const requiredSources = {
  "default-src": "'none'",
  "base-uri": "'none'",
  "form-action": "'none'",
  "script-src": "'self'",
  "style-src": "'self'",
  "style-src-attr": "'unsafe-inline'",
  "connect-src": "'self' ipc: http://ipc.localhost",
  "img-src": "'self' data: blob:",
  "font-src": "'self'",
  "media-src": "'self' blob:",
};
for (const [directive, sources] of Object.entries(requiredSources)) {
  invariant(policy?.[directive] === sources, `Unexpected production CSP for ${directive}`);
}
invariant(Object.keys(policy).length === Object.keys(requiredSources).length,
  "Review new CSP directives before expanding production access");
const sharedPermissions = [
  "core:default",
  { identifier: "opener:allow-open-url", allow: [{ url: "https://*" }, { url: "http://*" }] },
];
invariant(JSON.stringify(capability.permissions) === JSON.stringify(sharedPermissions)
  && !capability.remote, "Only local windows may open explicit HTTP(S) Notes links");

const capabilityWindows = capability.windows;
invariant(Array.isArray(capabilityWindows), "capability windows must be an array");
invariant(
  new Set(capabilityWindows).size === capabilityWindows.length,
  "capability window labels must be unique",
);
invariant(
  [...capabilityWindows].sort().join(",") === "focusSurface,main",
  "default capability must cover exactly main and focusSurface",
);

await Promise.all([
  requireFile("index.html"),
  requireFile("focus.html"),
  requireFile("src-tauri/icons/narro-tray-64.png"),
  requireFile("scripts/verify-physical-validation-build.ps1"),
  requireFile("scripts/prepare-m7-physical-session.ps1"),
  requireFile("scripts/test-ci-tiering.mjs"),
]);

console.log("Repository configuration invariants: PASS");
