// Develop-only diagnostic runner: preserve the entire existing visual suite,
// including capture groups and strict validators, but collect independent failures.
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

if (process.platform !== "win32") throw new Error("Windows Edge visual verification requires Windows");
const { scripts } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const commands = scripts["test:visual-regression:windows"].split(" && ").map(command => command.trim());
const capture = /^powershell -NoLogo -NoProfile -ExecutionPolicy Bypass -File scripts\/capture-[a-z0-9-]+\.ps1$/;
const validate = /^node scripts\/validate-[a-z0-9-]+\.mjs$/;
const npmScript = /^npm run ([a-z0-9:-]+)$/;
if (commands.length === 0 || new Set(commands).size !== commands.length
  || commands.some(command => !(capture.test(command) || validate.test(command)
    || (npmScript.test(command) && Object.hasOwn(scripts, command.match(npmScript)[1])
      && command !== "npm run test:visual-regression:windows")))) {
  throw new Error("Cannot safely decompose visual verification command list");
}
const results = [];
for (const command of commands) {
  console.log("\n=== DEVELOP VISUAL: " + command + " ===");
  // Only the validated, repository-owned literal commands above are executed.
  // Each runs in a separate process, so a failed group cannot suppress later evidence.
  const args = command.split(" ");
  const child = capture.test(command)
    ? spawnSync("powershell.exe", args.slice(1), { stdio: "inherit" })
    : validate.test(command)
      ? spawnSync(process.execPath, args.slice(1), { stdio: "inherit" })
      : spawnSync("cmd.exe", ["/d", "/c", command], { stdio: "inherit", windowsVerbatimArguments: true });
  const result = child.status === 0 && !child.error ? "PASS" : "FAIL";
  results.push({ command, result, status: child.status, signal: child.signal, error: child.error?.message });
  console.log("VISUAL_RESULT " + JSON.stringify(results.at(-1)));
}
const failed = results.filter(result => result.result !== "PASS");
console.log("VISUAL_SUMMARY " + JSON.stringify({ total: results.length, passed: results.length - failed.length, failed }));
if (failed.length) process.exitCode = 1;
