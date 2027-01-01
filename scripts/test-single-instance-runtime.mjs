import fs from "node:fs";

const cargo = fs.readFileSync("src-tauri/Cargo.toml", "utf8").replace(/\r\n/g, "\n");
const lib = fs.readFileSync("src-tauri/src/lib.rs", "utf8").replace(/\r\n/g, "\n");
const packageJson = fs.readFileSync("package.json", "utf8").replace(/\r\n/g, "\n");

function invariant(condition, message) {
  if (!condition) throw new Error(`Single-instance runtime contract failed: ${message}`);
}

invariant(
  cargo.includes('tauri-plugin-single-instance = "=2.4.5"'),
  "the Windows foreground-fix single-instance plugin version must remain pinned",
);

const builder = lib.indexOf("tauri::Builder::default()");
const singleInstance = lib.indexOf(".plugin(tauri_plugin_single_instance::init(", builder);
const opener = lib.indexOf(".plugin(tauri_plugin_opener::init())", builder);
const notifications = lib.indexOf(".plugin(tauri_plugin_notification::init())", builder);
const autostart = lib.indexOf(".plugin(tauri_plugin_autostart::init(", builder);

invariant(builder >= 0 && singleInstance > builder, "single-instance plugin must be registered");
invariant(
  singleInstance < opener && singleInstance < notifications && singleInstance < autostart,
  "single-instance plugin must be the first registered Tauri plugin",
);

const callbackEnd = lib.indexOf(".on_window_event", singleInstance);
invariant(callbackEnd > singleInstance, "single-instance callback boundary must precede window-event setup");
const callback = lib.slice(singleInstance, callbackEnd);
invariant(
  callback.includes("request_show_or_recreate_main(app_handle.clone())"),
  "secondary launch must foreground/recreate the existing Main window",
);
for (const forbidden of [
  "initialize_persistence",
  "TimerService::recover",
  "install_background_orchestration",
  "install_background_delivery",
  "shortcuts::install",
]) {
  invariant(!callback.includes(forbidden), `secondary launch callback must not initialize competing authority via ${forbidden}`);
}

const setup = lib.indexOf(".setup(|app|", builder);
// W4 cold upgrade: WebViews dispatched Home, alerts and timer reads while
// SQLite was still migrating. Neither renderer may start in that interval.
const context = lib.slice(lib.indexOf("let context = tauri::generate_context!()"), builder);
invariant(context.includes("MAIN_WINDOW_LABEL") && context.includes("FOCUS_SURFACE_LABEL")
  && context.includes("window.create = false"), "Both Windows WebViews must defer automatic creation");
const ordered = ["initialize_persistence(app)?", "TimerService::recover(connection)",
  "app.manage(timer_service);", "build_main_window(app.handle())", "create_windows_focus_webview(app)?",
  "app.manage(StartupWindowsReady)"];
let previous = setup;
for (const step of ordered) {
  const at = lib.indexOf(step, setup);
  invariant(at > previous, "Startup order must protect cold database reads at " + step);
  previous = at;
}
invariant(callback.indexOf("try_state::<StartupWindowsReady>()") >= 0
  && callback.indexOf("try_state::<StartupWindowsReady>()") < callback.indexOf("request_show_or_recreate_main"),
  "Secondary launch cannot race first window creation");
invariant(singleInstance < setup, "single-instance ownership must be established before persistence/background setup");
invariant(
  packageJson.includes('"test:single-instance-runtime"')
    && packageJson.includes("npm run test:single-instance-runtime"),
  "single-instance regression must run in repository frontend preflight",
);

console.log("Single-instance runtime ownership contracts passed.");
