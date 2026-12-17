#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const LEFT = "left to CI and the scheduled full run";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const [base = "origin/main"] = process.argv.slice(2);
const git = (...args) => spawnSync("git", args, { cwd: root, encoding: "utf8" });

const mergeBase = git("merge-base", base, "HEAD");
if (mergeBase.status !== 0) {
  console.log(`select-tests: no merge-base with ${base}: ${mergeBase.stderr.trim()}`);
  console.log(LEFT);
  process.exit(0);
}
const changed = git("diff", "--name-only", "--no-renames", mergeBase.stdout.trim(), "HEAD")
  .stdout.split("\n")
  .filter((path) => path !== "" && existsSync(join(root, path)));
if (changed.length === 0) {
  console.log(LEFT);
  process.exit(0);
}
const named = git("ls-files")
  .stdout.split("\n")
  .filter((path) => /\.(test|spec)\.[cm]?[jt]sx?$/.test(path) && existsSync(join(root, path)))
  .filter((path) => {
    const text = readFileSync(join(root, path), "utf8");
    return changed.some((file) => file.includes("/") && text.includes(file));
  });

const scratch = mkdtempSync(join(tmpdir(), "select-tests-"));
const report = join(scratch, "vitest.json");
const vitest = spawnSync(
  process.execPath,
  [
    resolve(root, "node_modules/vitest/vitest.mjs"),
    "related",
    "--run",
    "--passWithNoTests",
    "--reporter=default",
    "--reporter=json",
    `--outputFile.json=${report}`,
    ...new Set([...changed, ...named]),
  ],
  { cwd: root, stdio: "inherit" },
);
const ran = existsSync(report) ? JSON.parse(readFileSync(report, "utf8")).numTotalTestSuites : 0;
rmSync(scratch, { recursive: true, force: true });

if (ran === 0) console.log(LEFT);
process.exit(vitest.status ?? 1);
