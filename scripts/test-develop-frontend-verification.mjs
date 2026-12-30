// Develop-only admission regression: test the actual runner with isolated
// npm commands and real child exit codes. Never use a failed/stale build.
import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

const root = mkdtempSync(join(tmpdir(), "narro-develop-admission-"));
try {
  for (const [name, contractFails, buildFails, invalidList] of [
    ["all-pass", false, false, false],
    ["contract-fails", true, false, false],
    ["build-fails", false, true, false],
    ["both-fail", true, true, false],
    ["invalid-command-list", false, false, true],
  ]) {
    const dir = join(root, name);
    mkdirSync(join(dir, "scripts"), { recursive: true });
    mkdirSync(join(dir, "dist"));
    writeFileSync(join(dir, "dist", "stale.txt"), "stale");
    copyFileSync(new URL("./run-develop-frontend-verification.mjs", import.meta.url),
      join(dir, "scripts", "run-develop-frontend-verification.mjs"));
    writeFileSync(join(dir, "package.json"), JSON.stringify({ private: true, scripts: {
      "preflight:frontend": invalidList ? "npm run contract" : "npm run contract && npm run build",
      contract: "node -e \"process.exit(" + Number(contractFails) + ")\"",
      build: "node scripts/build.mjs",
    }}));
    writeFileSync(join(dir, "scripts", "build.mjs"),
      'import fs from "node:fs";\nif (fs.existsSync("dist")) throw new Error("stale build directory");\n'
      + (buildFails ? 'process.exit(1);\n' : 'fs.mkdirSync("dist"); fs.writeFileSync("dist/index.html", "fresh");\n'));
    const output = join(dir, "output.txt");
    const result = spawnSync(process.execPath, [join(dir, "scripts", "run-develop-frontend-verification.mjs")], {
      cwd: dir, env: { ...process.env, GITHUB_OUTPUT: output }, encoding: "utf8", timeout: 30000,
    });
    assert.ifError(result.error);
    assert.equal(result.status, contractFails || buildFails || invalidList ? 1 : 0, name + "\n" + result.stderr);
    if (invalidList) {
      assert(!existsSync(output), "invalid command list must not publish admission");
      assert(existsSync(join(dir, "dist", "stale.txt")), "invalid command list must not run build");
      continue;
    }
    assert.equal(readFileSync(output, "utf8"), "build_ready=" + String(!buildFails) + "\n", name);
    assert(!existsSync(join(dir, "dist", "stale.txt")), "stale artifact must be removed");
    assert.equal(existsSync(join(dir, "dist", "index.html")), !buildFails, "artifact must match fresh build outcome");
    const summaryLine = result.stdout.split("\n").find(line => line.startsWith("DEVELOP_SUMMARY "));
    assert(summaryLine, name + " missing results");
    const summary = JSON.parse(summaryLine.slice("DEVELOP_SUMMARY ".length));
    assert.equal(summary.total, 2);
    assert.deepEqual(summary.failed.map(row => row.name),
      [...(contractFails ? ["contract"] : []), ...(buildFails ? ["build"] : [])]);
  }
} finally {
  rmSync(root, { recursive: true, force: true });
}
console.log("Develop diagnostic admission: five isolated runner cases PASS.");
