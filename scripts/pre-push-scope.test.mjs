import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SCOPED = ["test-gate", "mod-and-script-tests", "e2e"];

const TEMPLATE_ONLY = [
  ".copier-answers.yml",
  ".claude/rules/held-docs-fallback.md",
  ".claude/skills/delete-comment/SKILL.md",
  ".github/actionlint.yaml",
  "setup.sh",
  "docs/prompts/goal/riders/README.md",
  "docs/adr/template/0004-pre-commit-hook-set.md",
  "docs/procedures/comment-ratchet.md",
  "scripts/comment_ratchet.py",
  "scripts/check_ruff_version_sync.py",
];

const RUNS_THE_GATE = [
  ".pre-commit-config.yaml",
  "package.json",
  "package-lock.json",
  "turbo.json",
  "README.md",
  "docs/procedures/web-run.md",
  "docs/held/example/record.md",
  "scripts/test-jobs.mjs",
  "scripts/plugin-version.mjs",
  "plugins/beads-ui/refresher/refresher.mjs",
  "plugins/beads-ui/test/hygiene.spec.ts",
  "apps/web/package.json",
  "packages/core/package.json",
];

const E2E_RUNS = [
  ".pre-commit-config.yaml",
  "package.json",
  "package-lock.json",
  "turbo.json",
  "tsconfig.base.json",
  "scripts/test-jobs.mjs",
  "apps/web/package.json",
  "apps/web/src/live/shared-feed.ts",
  "apps/web/server/routes.ts",
  "apps/web/e2e/app-shell.spec.ts",
  "apps/web/test/host-stores.ts",
  "packages/web-ui/src/Analytics.tsx",
  "packages/web-ui/test/review/fixtures.tsx",
  "packages/mcp-server/src/view.ts",
  "plugins/beads-ui/core/src/index.ts",
];

const E2E_SKIPS = [
  "CHANGELOG.md",
  "README.md",
  "docs/procedures/web-run.md",
  "plugins/beads-ui/.claude-plugin/plugin.json",
  "plugins/beads-ui/refresher/refresher.mjs",
  "plugins/beads-ui/test/refresher.spec.ts",
  "packages/web-ui/test/inline-edit/handoff-status.test.tsx",
  "packages/bd-node/test/bd-adapter.test.ts",
  "apps/web/test/allowlist.test.ts",
  "scripts/plugin-version.mjs",
];

function hook(id) {
  const block = readFileSync(join(ROOT, ".pre-commit-config.yaml"), "utf8")
    .split(/^ {6}- id: /m)
    .slice(1)
    .find((b) => b.startsWith(`${id}\n`));
  assert.ok(block, `no ${id} hook in .pre-commit-config.yaml`);
  return {
    stages: block.match(/^ {8}stages: \[(.*)\]$/m)?.[1],
    alwaysRun: block.match(/^ {8}always_run: (.*)$/m)?.[1],
    exclude: block.match(/^ {8}exclude: '(.*)'$/m)?.[1],
    files: block.match(/^ {8}files: '(.*)'$/m)?.[1],
  };
}

function runs(id, path) {
  const { exclude, files } = hook(id);
  return (!files || new RegExp(files).test(path)) && !new RegExp(exclude).test(path);
}

for (const id of SCOPED) {
  test(`should run the ${id} pre-push hook only when a push changes a path the suites exercise`, () => {
    const { stages, alwaysRun, exclude } = hook(id);
    assert.equal(stages, "pre-push");
    assert.equal(alwaysRun, "false");
    assert.ok(exclude, `${id} declares no exclude`);
    const skipped = new RegExp(exclude);
    for (const path of TEMPLATE_ONLY) {
      assert.ok(skipped.test(path), `${path} should not trigger ${id}`);
    }
    for (const path of id === "e2e" ? E2E_RUNS : RUNS_THE_GATE) {
      assert.ok(runs(id, path), `${path} should trigger ${id}`);
    }
  });
}

test("should run the e2e pre-push hook only for a path the browser suites read", () => {
  for (const path of E2E_SKIPS) {
    assert.ok(!runs("e2e", path), `${path} should not trigger e2e`);
    assert.ok(
      runs("test-gate", path) || runs("mod-and-script-tests", path),
      `${path} should still run a unit gate`,
    );
  }
});

test("should skip the same template-only paths in every scoped pre-push hook", () => {
  const excludes = new Set(SCOPED.map((id) => hook(id).exclude));
  assert.equal(excludes.size, 1);
});
