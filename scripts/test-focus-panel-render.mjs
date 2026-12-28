import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import { build } from "esbuild";
import { renderToStaticMarkup } from "react-dom/server";

// Share the Windows sample data and JSX, excluding the capture driver and IPC.
const source = fs.readFileSync("src/focusPanelVisualFixture.tsx", "utf8").replace(/\r\n/g, "\n");
const part = (start, end) => {
  const first = source.indexOf(start);
  const last = source.indexOf(end, first);
  assert(first >= 0 && last > first, "Missing Focus fixture boundary " + start);
  return source.slice(first, last);
};
const contents = [
  part('import { FocusPanel }', 'import { TOOLTIP_INTENT_DELAY_MS'),
  'export function sample(requestedScenario: string) {',
  part("const scenarios =", "document.documentElement.dataset.theme"),
  part("function task(", "const noteDocument:"),
  "return (", part("<FocusPanel", "/>,\n  );").trimEnd() + "/>); }",
].join("\n");
const { outputFiles } = await build({
  stdin: { contents, loader: "tsx", resolveDir: "src" },
  bundle: true, write: false, format: "cjs", platform: "node", jsx: "automatic",
  external: ["react", "react-dom", "react/*"], loader: { ".css": "empty" },
});
const mod = { exports: {} };
new Function("module", "exports", "require", outputFiles[0].text)(mod, mod.exports, createRequire(import.meta.url));
const render = scenario => renderToStaticMarkup(mod.exports.sample(scenario));
const running = render("running");
assert.match(running, />0\/4 Done</);
assert.match(running, /aria-valuetext="0 of 4 done"/);
assert.match(running, />Up next · 2</);
assert.match(running, /<details class="focus-panel__time-details">/);
assert.match(running, />01:00:00</);
assert.match(running, />00:22:00</);
assert.match(render("paused-metrics"), /aria-label="Edit Time Taken: 00:22:00"/);
assert.match(render("break"), />0\/4 Done</);
for (const scenario of ["empty", "no-eligible"]) {
  assert.doesNotMatch(render(scenario), /data-focus-next-count/);
}
for (const [scenario, est, taken] of [
  ["success", "01:00:00", "00:22:00"], ["success-late", "00:10:00", "00:11:00"],
  ["success-equal", "00:10:00", "00:10:00"], ["success-no-est", "—", "00:10:00"],
]) {
  const html = render(scenario);
  assert.match(html, />1\/4 Done</);
  assert.match(html, /aria-valuetext="1 of 4 done"/);
  assert(html.includes("<span>EST <strong>" + est + "</strong></span>"));
  assert(html.includes("<span>Taken <strong>" + taken + "</strong></span>"));
}
console.log("Production Panel render passed for Today, queue, pause, break and four completion states.");
