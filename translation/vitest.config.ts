import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { testJobs } from "../scripts/test-jobs.mjs";

const coreSrc = fileURLToPath(new URL("../plugins/beads-ui/core/src/", import.meta.url));

export default defineConfig({
  resolve: {
    alias: [{ find: /^\.\/core\/src\/(.*)$/, replacement: `${coreSrc}$1` }],
  },
  test: {
    maxWorkers: testJobs(),
    fsModuleCachePath: fileURLToPath(new URL("node_modules/.vitest-cache/", import.meta.url)),
    include: ["test/**/*.test.ts"],
  },
});
