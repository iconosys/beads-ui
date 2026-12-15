import { fileURLToPath } from "node:url";
import { configDefaults, defineConfig } from "vitest/config";
import { PR_SCOPE, testJobs, testScope } from "../../scripts/test-jobs.mjs";
import { budget } from "../../scripts/time-scale.mjs";

const coreSrc = fileURLToPath(new URL("../../plugins/beads-ui/core/src/", import.meta.url));

export default defineConfig({
  resolve: {
    alias: [
      { find: /^@beads-ui\/core$/, replacement: `${coreSrc}index.ts` },
      { find: /^@beads-ui\/core\/(.*)$/, replacement: `${coreSrc}$1` },
    ],
  },
  test: {
    maxWorkers: testJobs(),
    fsModuleCachePath: fileURLToPath(new URL("node_modules/.vitest-cache/", import.meta.url)),
    include: ["test/**/*.test.ts"],
    exclude:
      testScope() === PR_SCOPE
        ? [...configDefaults.exclude, "test/{dispatch,portable-clients,server}.test.ts"]
        : configDefaults.exclude,
    testTimeout: budget(300_000),
    hookTimeout: budget(300_000),
  },
});
