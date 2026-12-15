import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { configDefaults, defineConfig } from "vitest/config";
import { testJobs, testScope } from "../../scripts/test-jobs.mjs";
import { budget } from "../../scripts/time-scale.mjs";
import { liveClientDefines } from "./server/declaration.ts";

const TEST_MS = 300_000;
const STORE_SETUP_MS = 300_000;

const coreSrc = fileURLToPath(new URL("../../plugins/beads-ui/core/src/", import.meta.url));
const testDir = fileURLToPath(new URL("test/", import.meta.url));
const SERVER_IMPORT = /from "(\.\.\/server\/server|\.\/store|\.\/host-stores)\.ts"/;

const serverSuites = () =>
  readdirSync(testDir, { recursive: true, encoding: "utf8" })
    .filter((path) => path.endsWith(".test.ts"))
    .filter((path) => SERVER_IMPORT.test(readFileSync(join(testDir, path), "utf8")))
    .map((path) => `test/${path}`);

export default defineConfig({
  define: liveClientDefines,
  resolve: {
    alias: [
      { find: /^@beads-ui\/core$/, replacement: `${coreSrc}index.ts` },
      { find: /^@beads-ui\/core\/(.*)$/, replacement: `${coreSrc}$1` },
      {
        find: /^@\/(.*)$/,
        replacement: `${fileURLToPath(new URL("./client/", import.meta.url))}$1`,
      },
    ],
  },
  test: {
    maxWorkers: testJobs(),
    fsModuleCachePath: fileURLToPath(new URL("node_modules/.vitest-cache/", import.meta.url)),
    include: ["test/**/*.test.ts"],
    exclude: testScope() ? [...configDefaults.exclude, ...serverSuites()] : configDefaults.exclude,
    globalSetup: ["test/global-setup.ts"],
    testTimeout: budget(TEST_MS),
    hookTimeout: budget(STORE_SETUP_MS),
  },
});
