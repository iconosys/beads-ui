import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "post-merge-deps.mjs");
const scratch = mkdtempSync(join(tmpdir(), "post-merge-deps-test-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

const inherited = Object.fromEntries(
  Object.entries(process.env).filter(
    ([key]) => !key.startsWith("GIT_") && !key.startsWith("PRE_COMMIT_"),
  ),
);
const ENV = {
  ...inherited,
  GIT_AUTHOR_NAME: "t",
  GIT_AUTHOR_EMAIL: "t@example.com",
  GIT_COMMITTER_NAME: "t",
  GIT_COMMITTER_EMAIL: "t@example.com",
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
};

let counter = 0;
function git(cwd, ...args) {
  return execFileSync("git", args, { cwd, env: ENV, encoding: "utf8" }).trim();
}

function commit(cwd, files, message) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(join(cwd, path), text);
  }
  git(cwd, "add", "-A", "--", ...Object.keys(files));
  git(cwd, "commit", "-q", "-m", message);
}

function fastForwarded({ lockChanges, installed }) {
  const dir = join(scratch, `case-${counter++}`);
  const origin = join(dir, "origin");
  const clone = join(dir, "clone");
  const bin = join(dir, "bin");
  mkdirSync(origin, { recursive: true });
  mkdirSync(bin);
  git(origin, "init", "-q", "-b", "main");
  commit(origin, { "package-lock.json": '{"v":1}\n', "README.md": "a\n" }, "base");
  git(dir, "clone", "-q", origin, clone);
  if (installed) mkdirSync(join(clone, "node_modules"));
  commit(
    origin,
    lockChanges ? { "package-lock.json": '{"v":2}\n' } : { "README.md": "b\n" },
    "next",
  );
  git(clone, "fetch", "-q", "origin");
  git(clone, "merge", "-q", "--ff-only", "origin/main");
  const calls = join(dir, "npm-calls");
  writeFileSync(join(bin, "npm"), `#!/bin/sh\necho "$*" >> '${calls}'\n`);
  chmodSync(join(bin, "npm"), 0o755);
  const run = spawnSync(process.execPath, [SCRIPT], {
    cwd: clone,
    env: { ...ENV, PATH: `${bin}:${process.env.PATH}` },
    encoding: "utf8",
  });
  return { run, calls: existsSync(calls) ? readFileSync(calls, "utf8").trim() : "" };
}

test("given a fast-forward that changed package-lock.json in an installed checkout, when the hook runs, then npm ci reinstalls", () => {
  const { run, calls } = fastForwarded({ lockChanges: true, installed: true });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(calls, "ci");
});

test("given a fast-forward that left package-lock.json alone, when the hook runs, then npm is not called", () => {
  const { run, calls } = fastForwarded({ lockChanges: false, installed: true });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(calls, "");
});

test("given a changed lockfile in a checkout that was never installed, when the hook runs, then it installs nothing and says how", () => {
  const { run, calls } = fastForwarded({ lockChanges: true, installed: false });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(calls, "");
  assert.match(run.stderr, /npm ci/);
});
