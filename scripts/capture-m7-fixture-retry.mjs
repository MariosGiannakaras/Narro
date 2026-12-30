import { existsSync, mkdirSync, readFileSync, renameSync } from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

// One observed Windows CI infrastructure failure: the fixture document was
// interactive but its script failed with ERR_NO_BUFFER_SPACE before mounting.
// Never retry a semantic/renderer assertion, timeout, or any partly run fixture.
export function isPreMountBufferFailure(diagnostic, url) {
  const d = diagnostic?.observed;
  const events = diagnostic?.events;
  return diagnostic?.kind === "m7-integration" && diagnostic.url === url
    && diagnostic.failure === "Error: Ready-fixture renderer/network failure: net::ERR_NO_BUFFER_SPACE (see diagnostics)"
    && d?.url === url && d.rootChildren === 0 && d.readyState === "interactive"
    && d.contract === null && d.dataset && Object.keys(d.dataset).length === 0
    && Array.isArray(events) && events.length === 1
    && events[0]?.method === "Network.loadingFailed"
    && events[0].params?.type === "Script"
    && events[0].params?.errorText === "net::ERR_NO_BUFFER_SPACE"
    && events[0].params?.canceled === false;
}

async function main(args) {
  const options = Object.fromEntries(args.map(arg => {
    const split = arg.indexOf("=");
    if (!arg.startsWith("--") || split < 3) throw new Error("Invalid capture argument");
    return [arg.slice(2, split), arg.slice(split + 1)];
  }));
  if (options.kind !== "m7-integration" || !options.profile || !options.html || !options.png || !options.url) {
    throw new Error("Retry wrapper requires exact M7 fixture capture arguments");
  }
  const harness = fileURLToPath(new URL("./capture-ready-fixture-cdp.mjs", import.meta.url));
  const run = attempt => {
    const profile = path.join(options.profile, "attempt-" + attempt);
    mkdirSync(profile, { recursive: false });
    return spawnSync(process.execPath, [harness, ...args.map(arg =>
      arg.startsWith("--profile=") ? "--profile=" + profile : arg)], { stdio: "inherit", windowsHide: true });
  };
  const first = run(1);
  if (first.error) throw first.error;
  if (first.status === 0) return 0;
  let diagnostic;
  try { diagnostic = JSON.parse(readFileSync(options.html + ".diagnostics.json", "utf8")); }
  catch { return first.status ?? 1; }
  if (!isPreMountBufferFailure(diagnostic, options.url)) return first.status ?? 1;
  // Retain every first-attempt artifact. A second attempt must not be able to
  // pass on stale DOM/PNG or silently replace the first failure evidence.
  for (const file of [options.html, options.png, options.html + ".diagnostics.json"]) {
    if (existsSync(file)) renameSync(file, file + ".first-attempt");
  }
  console.warn("M7 capture: pre-mount script buffer exhaustion; one fresh-profile retry, first diagnostics retained.");
  await delay(1500);
  const retry = run(2);
  if (retry.error) throw retry.error;
  return retry.status ?? 1;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2));
}
