// Develop-only diagnostic runner. Execute the exact ordered preflight script
// list, collecting independent failures instead of spending a separate CI
// run on each stale fixture. The original fail-fast main/PR gate is unchanged.
import { appendFileSync, readFileSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";

const { scripts } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const steps = scripts["preflight:frontend"].split(" && ").map(command => {
  const match = /^npm run ([a-z0-9:-]+)$/.exec(command.trim());
  if (!match || !Object.hasOwn(scripts, match[1]) || match[1] === "preflight:frontend") {
    throw new Error("Cannot safely decompose preflight command: " + command);
  }
  return match[1];
});
if (new Set(steps).size !== steps.length || steps.length === 0 || steps.at(-1) !== "build") {
  throw new Error("Unexpected preflight ordering or duplicate step");
}
const results = [];
for (const name of steps) {
  console.log("\n=== DEVELOP VERIFY: " + name + " ===");
  // The final build has independent diagnostic value even if an earlier
  // contract test failed. Only a fresh successful build admits its artifact.
  if (name === "build") rmSync(new URL("../dist", import.meta.url), { recursive: true, force: true });
  const child = spawnSync("npm", ["run", name], { stdio: "inherit", timeout: 180_000 });
  const result = child.status === 0 && !child.error ? "PASS" : "FAIL";
  results.push({ name, result, status: child.status, signal: child.signal, error: child.error?.message });
  console.log("DEVELOP_RESULT " + JSON.stringify(results.at(-1)));
}
const buildReady = results.at(-1)?.name === "build" && results.at(-1)?.result === "PASS";
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `build_ready=${buildReady}\n`);
const failed = results.filter(result => result.result !== "PASS");
console.log("DEVELOP_SUMMARY " + JSON.stringify({ total: results.length, passed: results.length - failed.length, failed }));
if (failed.length) process.exitCode = 1;
