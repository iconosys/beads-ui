import { fileURLToPath } from "node:url";
import { configDefaults, defineConfig } from "vitest/config";
import { PR_SCOPE, testJobs, testScope } from "../../scripts/test-jobs.mjs";
import { budget } from "../../scripts/time-scale.mjs";

export default defineConfig({
  resolve: {
    alias: { "claude-code/testing": "vitest" },
  },
  test: {
    maxWorkers: testJobs(),
    fsModuleCachePath: fileURLToPath(new URL("node_modules/.vitest-cache/", import.meta.url)),
    include: ["**/*.spec.ts", "core/test/**/*.test.ts"],
    exclude:
      testScope() === PR_SCOPE
        ? [...configDefaults.exclude, "test/{allowlist,hygiene,marketplace,refresher}.spec.ts"]
        : configDefaults.exclude,
    testTimeout: budget(30_000),
    hookTimeout: budget(10_000),
  },
});
