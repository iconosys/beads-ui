import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";

const entry = fileURLToPath(new URL("./pr-check.mjs", import.meta.url));

function check(t, changes, biomeStatus = 0) {
  const cwd = mkdtempSync(join(tmpdir(), "pr-check-test-"));
  t.after(() => rmSync(cwd, { recursive: true }));
  mkdirSync(join(cwd, "bin"));
  writeFileSync(
    join(cwd, "bin", "git"),
    `#!${process.execPath}
if (!process.argv.includes("base...head")) process.exit(2);
process.stdout.write(JSON.parse(process.env.TEST_DIFF));
`,
    { mode: 0o700 },
  );
  writeFileSync(
    join(cwd, "bin", "npx"),
    `#!${process.execPath}
const args = process.argv.slice(2);
console.log(JSON.stringify(args));
if (args[1] === "biome") process.exit(Number(process.env.TEST_BIOME_STATUS));
if (process.env.BEADS_UI_TEST_SCOPE !== "pr") process.exit(2);
`,
    { mode: 0o700 },
  );
  for (const [status, path] of changes) {
    if (status === "D") continue;
    mkdirSync(join(cwd, path, ".."), { recursive: true });
    writeFileSync(join(cwd, path), "{}\n");
  }
  const result = spawnSync(process.execPath, [entry, "base", "head"], {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: [join(cwd, "bin"), process.env.PATH].join(delimiter),
      BEADS_UI_TEST_JOBS: "1",
      TEST_DIFF: JSON.stringify(`${changes.flat().join("\0")}\0`),
      TEST_BIOME_STATUS: String(biomeStatus),
    },
  });
  const calls = result.stdout
    .split("\n")
    .filter((line) => line.startsWith("["))
    .map((line) => JSON.parse(line));
  return { calls, status: result.status, stderr: result.stderr };
}

const biome = ["--no-install", "biome", "check", "--no-errors-on-unmatched", "--"];
const turbo = [
  "--no-install",
  "turbo",
  "run",
  "lint",
  "typecheck",
  "test",
  "--only",
  "--concurrency=1",
];

it("should run only Biome when all changes are documentation", (t) => {
  const result = check(t, [
    ["M", "apps/web/README.md"],
    ["A", "docs/example config.json"],
  ]);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.calls, [
    [...biome, "./apps/web/README.md", "./docs/example config.json"],
  ]);
});

it("should check remaining files and run affected tasks when a source file is deleted", (t) => {
  const result = check(t, [
    ["D", "apps/web/old.ts"],
    ["A", "README.md"],
  ]);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.calls, [
    [...biome, "./README.md"],
    [...turbo, "--filter=...[base...head]"],
  ]);
});

it("should run every workspace's unit tasks when only root config changes", (t) => {
  for (const path of [
    "package.json",
    "package-lock.json",
    "turbo.json",
    "tsconfig.base.json",
    "biome.json",
  ]) {
    const result = check(t, [["M", path]]);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(result.calls, [[...biome, `./${path}`], turbo]);
  }
});

it("should fail the check when Biome fails", (t) => {
  const result = check(t, [["M", "packages/a/src.ts"]], 3);
  assert.equal(result.status, 3, result.stderr);
  assert.deepEqual(result.calls, [[...biome, "./packages/a/src.ts"]]);
});
