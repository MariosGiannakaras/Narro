import assert from "node:assert/strict";
import fs from "node:fs";
const read = path => fs.readFileSync(new URL("../" + path, import.meta.url), "utf8");
const bar = read("src/MainTitleBar.tsx");
const css = read("src/mainTitleBar.css");
const shell = read("src/AppShell.tsx");
const native = read("src-tauri/src/lib.rs");
assert.ok(shell.includes("<MainTitleBar fixtureMode={fixtureMode} />"));
assert.equal((bar.match(/data-window-action=/g) || []).length, 3);
assert.ok(bar.includes("data-tauri-drag-region") && css.includes("app-region: no-drag"));
assert.ok(bar.includes('if (fixtureMode || !isTauri() || inFlight.current) return;'));
assert.ok(bar.includes("await main.minimize()") && bar.includes("await main.toggleMaximize()")
  && bar.includes("await main.close()") && !bar.includes("main.destroy()"));
assert.ok(bar.includes("main.onResized(") && bar.includes("await main.isMaximized()")
  && bar.includes("disposed = true") && bar.includes("stop?.()"));
assert.ok(bar.includes('aria-label={maximized ? "Restore" : "Maximize"}')
  && bar.includes('role="alert"'));
const builder = native.slice(native.indexOf("fn build_main_window("), native.indexOf("async fn show_or_recreate_main("));
assert.ok(builder.includes("WebviewWindowBuilder::from_config(app_handle, config)"));
const entry = native.slice(native.indexOf("async fn present_focus_for_blitz("), native.indexOf("pub(crate) fn revalidate_open_focus_panel_after_display_change"));
assert.ok(entry.includes("main_focus_morph::safe_restored_state(&main)?")
  && entry.includes("main.inner_size()")
  && entry.includes("main_focus_raster::Raster::begin"));
console.log("Main caption and unchanged native Focus handoff contracts passed.");
