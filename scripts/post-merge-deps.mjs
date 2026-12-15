#!/usr/bin/env node
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";

function git(...args) {
  return spawnSync("git", args, { encoding: "utf8" });
}

const changed = git("diff", "--quiet", "ORIG_HEAD", "HEAD", "--", "package-lock.json").status === 1;
if (!changed) process.exit(0);

const root = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
if (!existsSync(`${root}/node_modules`)) {
  process.stderr.write(
    "post-merge: package-lock.json changed; this checkout has no node_modules, so run npm ci here before using it\n",
  );
  process.exit(0);
}

const has = (tool) => spawnSync("sh", ["-c", `command -v ${tool}`]).status === 0;
const command = [
  ...(has("nice") ? ["nice", "-n", "19"] : []),
  ...(has("ionice") ? ["ionice", "-c3"] : []),
  "npm",
  "ci",
];
process.stderr.write(`post-merge: package-lock.json changed; running ${command.join(" ")}\n`);
const run = spawnSync(command[0], command.slice(1), { cwd: root, stdio: "inherit" });
if (run.status !== 0) {
  process.stderr.write(
    `post-merge: npm ci failed (exit ${run.status}); the checkout's dependencies no longer match package-lock.json until it succeeds\n`,
  );
}
process.exit(0);
