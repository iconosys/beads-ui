import { execFileSync, spawnSync } from "node:child_process";
import { lstatSync } from "node:fs";
import { PR_SCOPE, TEST_SCOPE_VAR, testJobs } from "./test-jobs.mjs";

function run(args, env = process.env) {
  const result = spawnSync("npx", ["--no-install", ...args], { stdio: "inherit", env });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

const [base, head = "HEAD"] = process.argv.slice(2);
if (!base) throw new Error("usage: node scripts/pr-check.mjs <base> [head]");

const diff = execFileSync(
  "git",
  ["diff", "--name-status", "--no-renames", "-z", `${base}...${head}`, "--"],
  { encoding: "utf8" },
).split("\0");
const paths = [];
const files = [];
for (let index = 0; index < diff.length - 1; index += 2) {
  const [status, path] = [diff[index], diff[index + 1]];
  paths.push(path);
  if (status !== "D" && lstatSync(path).isFile()) files.push(`./${path}`);
}

if (files.length) run(["biome", "check", "--no-errors-on-unmatched", "--", ...files]);
if (paths.every((path) => path.startsWith("docs/") || path.endsWith(".md"))) {
  console.log("No workspace tasks for a documentation-only or empty diff.");
  process.exit(0);
}

const rootConfig = /^(?:package(?:-lock)?\.json|turbo\.json|tsconfig[^/]*\.json|biome\.json)$/;
run(
  [
    "turbo",
    "run",
    "lint",
    "typecheck",
    "test",
    "--only",
    `--concurrency=${testJobs()}`,
    ...(paths.some((path) => rootConfig.test(path)) ? [] : [`--filter=...[${base}...${head}]`]),
  ],
  { ...process.env, [TEST_SCOPE_VAR]: PR_SCOPE },
);
