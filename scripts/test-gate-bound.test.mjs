import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const BIN = join(ROOT, "node_modules", ".bin");
const TURBO = join(
  dirname(createRequire(import.meta.url).resolve("turbo/package.json")),
  "bin",
  "turbo",
);
const scratch = mkdtempSync(join(tmpdir(), "test-gate-bound-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

const inherited = Object.fromEntries(
  Object.entries(process.env).filter(
    ([key]) =>
      !key.startsWith("GIT_") &&
      !key.startsWith("PRE_COMMIT_") &&
      key !== "BEADS_UI_TEST_JOBS" &&
      key !== "BEADS_UI_TEST_SCOPE",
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
  TURBO_TELEMETRY_DISABLED: "1",
};
const envWith = (jobs) => (jobs === undefined ? ENV : { ...ENV, BEADS_UI_TEST_JOBS: String(jobs) });

let counter = 0;
const fresh = (name) => {
  counter += 1;
  const dir = join(scratch, `${name}-${counter}`);
  mkdirSync(dir, { recursive: true });
  return dir;
};

function write(dir, path, text) {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), text);
}

function run(command, args, { cwd = ROOT, jobs, scope } = {}) {
  const env =
    scope === undefined ? envWith(jobs) : { ...envWith(jobs), BEADS_UI_TEST_SCOPE: scope };
  return spawnSync(command, args, { cwd, env, encoding: "utf8" });
}

describe("the pre-commit test hooks' path filter", () => {
  const SUITE = ["-e", "console.log(['SUITE', 'RAN'].join(' '))"];

  function repo() {
    const dir = fresh("hook");
    const git = (...args) => execFileSync("git", args, { cwd: dir, env: ENV, encoding: "utf8" });
    git("init", "-q", "-b", "main");
    write(dir, "src/a.ts", "export const a = 1;\n");
    write(dir, "docs/guide.md", "# Guide\n");
    git("add", "-A");
    git("commit", "-q", "-m", "seed");
    return { dir, git };
  }

  const hook = (dir, args = SUITE) =>
    run(process.execPath, [join(ROOT, "scripts", "test-hook.mjs"), process.execPath, ...args], {
      cwd: dir,
    });

  test("should skip the suite when every staged path is docs/** or *.md", () => {
    const { dir, git } = repo();
    write(dir, "docs/guide.md", "# Guide\n\nMore.\n");
    write(dir, "docs/images/board.png", "png");
    write(dir, "README.md", "# Read me\n");
    git("add", "-A");
    const result = hook(dir);
    assert.equal(result.status, 0, result.stderr);
    assert.doesNotMatch(result.stdout, /SUITE RAN/);
    assert.match(result.stdout, /skipped .*every staged path is docs\/\*\* or \*\.md/);
  });

  test("should run the suite when a code path is staged beside docs", () => {
    const { dir, git } = repo();
    write(dir, "docs/guide.md", "# Guide\n\nMore.\n");
    write(dir, "src/a.ts", "export const a = 2;\n");
    git("add", "-A");
    const result = hook(dir);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /SUITE RAN/);
  });

  test("should run the suite when the only staged change deletes a code file", () => {
    const { dir, git } = repo();
    git("rm", "-q", "src/a.ts");
    assert.match(hook(dir).stdout, /SUITE RAN/);
  });

  test("should run the suite when a code file is renamed into docs/", () => {
    const { dir, git } = repo();
    git("mv", "src/a.ts", "docs/a.ts");
    assert.match(hook(dir).stdout, /SUITE RAN/);
  });

  test("should run the suite when nothing is staged", () => {
    const { dir } = repo();
    assert.match(hook(dir).stdout, /SUITE RAN/);
  });

  test("should run the suite under the commit scope", () => {
    const { dir, git } = repo();
    write(dir, "src/a.ts", "export const a = 4;\n");
    git("add", "-A");
    const result = hook(dir, ["-e", "console.log('SCOPE=' + process.env.BEADS_UI_TEST_SCOPE)"]);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /^SCOPE=commit$/m);
  });

  test("should fail with the suite's status when the suite fails", () => {
    const { dir, git } = repo();
    write(dir, "src/a.ts", "export const a = 3;\n");
    git("add", "-A");
    assert.equal(hook(dir, ["-e", "process.exit(3)"]).status, 3);
  });

  test("should put the commit's test hook behind the filter and run the mod's loop in no commit hook", () => {
    const config = readFileSync(join(ROOT, ".pre-commit-config.yaml"), "utf8");
    const hooks = config
      .split(/^ {6}- id: /m)
      .slice(1)
      .map((block) => ({
        id: block.split("\n")[0],
        entry: block.match(/^ {8}entry: (.*)$/m)?.[1] ?? "",
      }));
    assert.equal(
      hooks.find((hook) => hook.id === "npm-test")?.entry,
      "node scripts/test-hook.mjs npm run test:commit",
    );
    assert.deepEqual(
      hooks.filter((hook) => hook.entry.includes("plugin-test.mjs")).map((hook) => hook.id),
      [],
    );
  });
});

function peak(lines, startOf, endOf) {
  let now = 0;
  let max = 0;
  for (const line of lines) {
    if (startOf(line)) max = Math.max(max, ++now);
    else if (endOf(line)) now -= 1;
  }
  return max;
}

function turboCommand(name = "test") {
  const script = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).scripts[name];
  const segment = script.split(" && ").find((part) => part.includes(" turbo "));
  assert.ok(segment, `no turbo command in the root test script: ${script}`);
  const [node, ...args] = segment.split(" ");
  assert.equal(node, "node");
  return args.map((arg) =>
    arg === "turbo" ? TURBO : arg.startsWith("scripts/") ? join(ROOT, arg) : arg,
  );
}

describe("turbo's concurrency", () => {
  function workspace() {
    const dir = fresh("turbo");
    const log = join(dir, "events.log");
    write(
      dir,
      "package.json",
      JSON.stringify({
        name: "fixture",
        private: true,
        packageManager: "npm@11.19.0",
        workspaces: ["packages/*"],
      }),
    );
    write(
      dir,
      "turbo.json",
      JSON.stringify({
        tasks: {
          test: { cache: false },
          "test:mod": { cache: false },
          "//#test:scripts": { cache: false },
        },
      }),
    );
    write(
      dir,
      "hold.mjs",
      `import { appendFileSync } from "node:fs";
const [log, name] = process.argv.slice(2);
appendFileSync(log, \`start \${name}\\n\`);
setTimeout(() => appendFileSync(log, \`end \${name}\\n\`), 800);
`,
    );
    for (const name of ["a", "b", "c"]) {
      write(
        dir,
        `packages/${name}/package.json`,
        JSON.stringify({ name, scripts: { test: `node ../../hold.mjs ${log} ${name}` } }),
      );
    }
    appendFileSync(log, "");
    return { dir, log };
  }

  for (const [jobs, expected] of [
    [undefined, 1],
    [2, 2],
  ]) {
    test(`should run ${expected} package task(s) at a time when BEADS_UI_TEST_JOBS is ${jobs ?? "unset"}`, () => {
      const { dir, log } = workspace();
      const result = run(process.execPath, turboCommand(), { cwd: dir, jobs });
      assert.equal(result.status, 0, result.stdout + result.stderr);
      const lines = readFileSync(log, "utf8").split("\n");
      assert.equal(lines.filter((l) => l.startsWith("end ")).length, 3);
      assert.equal(
        peak(
          lines,
          (l) => l.startsWith("start "),
          (l) => l.startsWith("end "),
        ),
        expected,
      );
    });
  }

  test("should refuse an unknown test scope before starting turbo", () => {
    const { dir, log } = workspace();
    const result = run(process.execPath, turboCommand(), { cwd: dir, scope: "push" });
    assert.equal(result.status, 2);
    assert.match(result.stderr, /BEADS_UI_TEST_SCOPE=push: expected commit, pr, or nothing/);
    assert.equal(readFileSync(log, "utf8"), "");
  });

  test("should refuse a bound above 2 before starting turbo", () => {
    const { dir, log } = workspace();
    const result = run(process.execPath, turboCommand(), { cwd: dir, jobs: 3 });
    assert.equal(result.status, 2);
    assert.match(result.stderr, /BEADS_UI_TEST_JOBS=3: expected a whole number from 1 to 2/);
    assert.equal(readFileSync(log, "utf8"), "");
  });

  test("should hand BEADS_UI_TEST_JOBS and BEADS_UI_TEST_SCOPE to each package task under the repository's turbo.json", () => {
    const dir = fresh("turbo-env");
    const log = join(dir, "env.log");
    write(
      dir,
      "package.json",
      JSON.stringify({
        name: "fixture",
        private: true,
        packageManager: "npm@11.19.0",
        workspaces: ["packages/*"],
      }),
    );
    write(dir, "turbo.json", readFileSync(join(ROOT, "turbo.json"), "utf8"));
    write(
      dir,
      "env.mjs",
      `import { appendFileSync } from "node:fs";
appendFileSync(process.argv[2], \`JOBS=\${process.env.BEADS_UI_TEST_JOBS} SCOPE=\${process.env.BEADS_UI_TEST_SCOPE}\\n\`);
`,
    );
    write(
      dir,
      "packages/a/package.json",
      JSON.stringify({ name: "a", scripts: { test: `node ../../env.mjs ${log}` } }),
    );
    const result = run(process.execPath, turboCommand(), { cwd: dir, jobs: 2, scope: "commit" });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(readFileSync(log, "utf8"), "JOBS=2 SCOPE=commit\n");
  });
});

describe("which tasks npm test and the commit's test hook run", () => {
  const MOD = "@sergeiwallace/beads-ui-plugin";
  const rootScripts = () => JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).scripts;

  const planned = (name) => {
    const result = run(process.execPath, [...turboCommand(name), "--dry=json"], { jobs: 2 });
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout)
      .tasks.filter((task) => task.command !== "<NONEXISTENT>")
      .map((task) => [task.taskId, task.command]);
  };

  test("should run every package's suite, the mod's loop once and the script tests when npm test runs", () => {
    const tasks = planned("test");
    const ids = tasks.map(([id]) => id);
    assert.ok(ids.filter((id) => id.endsWith("#test")).length >= 6, ids.join(", "));
    assert.deepEqual(
      tasks.filter(([, command]) => command.includes("plugin-test.mjs")),
      [[`${MOD}#test:mod`, "node ../../scripts/plugin-test.mjs ."]],
    );
    assert.ok(ids.includes("//#test:scripts"));
    assert.match(
      rootScripts()["test:scripts"],
      /node --test --test-concurrency=\{jobs\} scripts\/\*\.test\.mjs$/,
    );
  });

  test("should run what npm test runs but the mod's loop when the commit's test hook runs", () => {
    const full = planned("test").map(([id]) => id);
    const commit = planned("test:commit").map(([id]) => id);
    assert.deepEqual(commit.sort(), full.filter((id) => id !== `${MOD}#test:mod`).sort());
  });

  function entryOf(id) {
    const config = readFileSync(join(ROOT, ".pre-commit-config.yaml"), "utf8");
    const block = config
      .split(/^ {6}- id: /m)
      .slice(1)
      .find((b) => b.startsWith(`${id}\n`));
    assert.ok(block, `no ${id} hook in .pre-commit-config.yaml`);
    return block.match(/^ {8}entry: (.*)$/m)?.[1];
  }

  function workspace(log, total) {
    const dir = fresh("turbo-gates");
    const hold = (name) => `node ../../hold.mjs ${log} ${name} ${total}`;
    write(
      dir,
      "package.json",
      JSON.stringify({
        name: "fixture",
        private: true,
        packageManager: "npm@11.19.0",
        workspaces: ["packages/*", "plugins/*"],
        scripts: {
          "test:commit": rootScripts()["test:commit"],
          "test:push": rootScripts()["test:push"],
          "test:scripts": `node hold.mjs ${log} scripts ${total}`,
        },
      }),
    );
    write(dir, "turbo.json", readFileSync(join(ROOT, "turbo.json"), "utf8"));
    for (const script of ["test-hook.mjs", "test-jobs.mjs"]) {
      write(dir, `scripts/${script}`, readFileSync(join(ROOT, "scripts", script), "utf8"));
    }
    write(
      dir,
      "hold.mjs",
      `import { appendFileSync, readFileSync } from "node:fs";
const [log, name, total] = process.argv.slice(2);
const jobs = Number(process.env.BEADS_UI_TEST_JOBS ?? 1);
appendFileSync(log, \`start \${name} \${process.env.BEADS_UI_TEST_JOBS}\\n\`);
const count = (word) => readFileSync(log, "utf8").split("\\n").filter((l) => l.startsWith(word)).length;
const deadline = Date.now() + 60000;
const end = () => appendFileSync(log, \`end \${name}\\n\`);
const poll = () =>
  count("start ") - count("end ") >= jobs || count("start ") >= Number(total) || Date.now() > deadline
    ? end()
    : setTimeout(poll, 20);
if (jobs > 1) poll();
else setTimeout(end, 500);
`,
    );
    for (const name of ["a", "b", "c"]) {
      write(
        dir,
        `packages/${name}/package.json`,
        JSON.stringify({ name, scripts: { test: hold(name) } }),
      );
    }
    write(
      dir,
      "plugins/mod/package.json",
      JSON.stringify({
        name: MOD,
        scripts: { test: hold("mod-vitest"), "test:mod": hold("mod-loop") },
      }),
    );
    write(dir, "src/a.ts", "export const a = 1;\n");
    execFileSync("git", ["init", "-q", "-b", "main"], { cwd: dir, env: ENV });
    execFileSync("git", ["add", "src/a.ts"], { cwd: dir, env: ENV });
    appendFileSync(log, "");
    return dir;
  }

  const gates = [
    [
      "the commit's test hook",
      ["a", "b", "c", "mod-vitest", "scripts"],
      (jobs) => [
        "sh",
        ["-c", entryOf("npm-test")],
        { ...envWith(jobs), PATH: `${BIN}:${ENV.PATH}` },
      ],
    ],
    [
      "npm run test:push",
      ["mod-loop", "scripts"],
      (jobs) => [process.execPath, turboCommand("test:push"), envWith(jobs)],
    ],
  ];
  for (const [gate, ran, command] of gates) {
    for (const [jobs, expected] of [
      [undefined, 1],
      [2, 2],
    ]) {
      test(`should run ${ran.join(", ")}, ${expected} at a time, when ${gate} runs with BEADS_UI_TEST_JOBS ${jobs ?? "unset"}`, () => {
        const log = join(fresh("turbo-gates-log"), "events.log");
        const dir = workspace(log, ran.length);
        const [file, args, env] = command(jobs);
        const result = spawnSync(file, args, { cwd: dir, env, encoding: "utf8" });
        assert.equal(result.status, 0, result.stdout + result.stderr);
        const lines = readFileSync(log, "utf8").split("\n").filter(Boolean);
        const starts = lines.filter((l) => l.startsWith("start ")).map((l) => l.split(" "));
        assert.deepEqual(starts.map(([, task]) => task).sort(), ran);
        assert.deepEqual(
          starts.map(([, , seen]) => seen),
          starts.map(() => String(jobs ?? "undefined")),
        );
        assert.equal(
          peak(
            lines,
            (l) => l.startsWith("start "),
            (l) => l.startsWith("end "),
          ),
          expected,
        );
      });
    }
  }
});

describe("the pre-push hook for the mod's loop and the script tests", () => {
  const MOD = "@sergeiwallace/beads-ui-plugin";
  const rootScripts = () => JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).scripts;

  function hookEntry() {
    const config = readFileSync(join(ROOT, ".pre-commit-config.yaml"), "utf8");
    const block = config
      .split(/^ {6}- id: /m)
      .slice(1)
      .find((b) => b.startsWith("mod-and-script-tests\n"));
    assert.ok(block, "no mod-and-script-tests hook in .pre-commit-config.yaml");
    assert.match(block, /^ {8}stages: \[pre-push\]$/m);
    return block.match(/^ {8}entry: (.*)$/m)?.[1];
  }

  test("should run the mod's loop and the script tests, and nothing else, at pre-push", () => {
    assert.equal(hookEntry(), "env -u BEADS_UI_TEST_SCOPE npm run test:push");
    const [node, script, turbo, ...rest] = rootScripts()["test:push"].split(" ");
    assert.deepEqual([node, script, turbo], ["node", "scripts/test-jobs.mjs", "turbo"]);
    const result = run(
      process.execPath,
      [join(ROOT, script), join(BIN, "turbo"), ...rest, "--dry=json"],
      { jobs: 2 },
    );
    assert.equal(result.status, 0, result.stderr);
    const tasks = JSON.parse(result.stdout)
      .tasks.filter((task) => task.command !== "<NONEXISTENT>")
      .map((task) => [task.taskId, task.command])
      .sort();
    assert.deepEqual(tasks, [
      ["//#test:scripts", rootScripts()["test:scripts"]],
      [`${MOD}#test:mod`, "node ../../scripts/plugin-test.mjs ."],
    ]);
  });

  function pushWorkspace({ loop, scripts }) {
    const dir = fresh("push");
    const log = join(dir, "ran.log");
    const step = (name, status) =>
      `node -e "require('fs').appendFileSync('${log}', '${name} ' + process.env.BEADS_UI_TEST_SCOPE + ' ' + process.env.BEADS_UI_TEST_JOBS + '\\n'); process.exit(${status})"`;
    write(
      dir,
      "package.json",
      JSON.stringify({
        name: "fixture",
        private: true,
        packageManager: "npm@11.19.0",
        workspaces: ["plugins/*"],
        scripts: {
          "test:push": rootScripts()["test:push"],
          "test:scripts": step("scripts", scripts),
        },
      }),
    );
    write(dir, "turbo.json", readFileSync(join(ROOT, "turbo.json"), "utf8"));
    write(
      dir,
      "scripts/test-jobs.mjs",
      readFileSync(join(ROOT, "scripts", "test-jobs.mjs"), "utf8"),
    );
    write(
      dir,
      "plugins/mod/package.json",
      JSON.stringify({ name: MOD, scripts: { "test:mod": step("loop", loop) } }),
    );
    appendFileSync(log, "");
    return { dir, log };
  }

  const push = (dir) =>
    spawnSync("sh", ["-c", hookEntry()], {
      cwd: dir,
      env: {
        ...ENV,
        PATH: `${BIN}:${ENV.PATH}`,
        BEADS_UI_TEST_SCOPE: "commit",
        BEADS_UI_TEST_JOBS: "2",
      },
      encoding: "utf8",
    });

  test("should pass the push when the loop and the script tests pass, with the scope cleared", () => {
    const { dir, log } = pushWorkspace({ loop: 0, scripts: 0 });
    const result = push(dir);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.deepEqual(readFileSync(log, "utf8").split("\n").filter(Boolean).sort(), [
      "loop undefined 2",
      "scripts undefined 2",
    ]);
  });

  for (const [failing, outcome] of [
    ["a mod test", { loop: 1, scripts: 0 }],
    ["a script test", { loop: 0, scripts: 1 }],
  ]) {
    test(`should fail the push when ${failing} fails`, () => {
      const { dir } = pushWorkspace(outcome);
      const result = push(dir);
      assert.notEqual(result.status, 0, result.stdout + result.stderr);
    });
  }
});

describe("Vitest's worker cap", () => {
  const PROBE = `import { createVitest } from "vitest/node";
const vitest = await createVitest("test", { root: process.argv[1], watch: false }, {}, {});
console.log(JSON.stringify(vitest.config.maxWorkers));
await vitest.close();`;
  const CONFIGS = [
    "",
    "plugins/beads-ui",
    "packages/bd-node",
    "packages/mcp-server",
    "packages/web-ui",
    "apps/web",
  ];

  const maxWorkers = (dir, jobs) =>
    run(process.execPath, ["--input-type=module", "-e", PROBE, join(ROOT, dir)], { jobs });

  for (const dir of CONFIGS) {
    const name = dir || "the root config";
    for (const [jobs, expected] of [
      [undefined, 1],
      [2, 2],
    ]) {
      test(`should give ${name} ${expected} worker(s) when BEADS_UI_TEST_JOBS is ${jobs ?? "unset"}`, () => {
        const result = maxWorkers(dir, jobs);
        assert.equal(result.status, 0, result.stderr);
        assert.equal(JSON.parse(result.stdout.trim().split("\n").at(-1)), expected);
      });
    }
  }

  test("should fail to load a config when BEADS_UI_TEST_JOBS is not a whole number", () => {
    const result = maxWorkers("packages/bd-node", "two");
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /BEADS_UI_TEST_JOBS=two: expected a whole number from 1 to 2/);
  });
});

describe("apps/web's suites under the commit scope", () => {
  const WEB = join(ROOT, "apps", "web");
  const PROBE = `import { relative } from "node:path";
import { createVitest } from "vitest/node";
const root = process.argv[1];
const vitest = await createVitest("test", { root, watch: false }, {}, {});
const found = await vitest.globTestSpecifications();
console.log(JSON.stringify(found.map((spec) => relative(root, spec.moduleId)).sort()));
await vitest.close();`;
  const SERVER_IMPORT = /from "(\.\.\/server\/server|\.\/store|\.\/host-stores)\.ts"/;
  const every = readdirSync(join(WEB, "test"))
    .filter((name) => name.endsWith(".test.ts"))
    .map((name) => `test/${name}`)
    .sort();
  const serving = every.filter((path) => SERVER_IMPORT.test(readFileSync(join(WEB, path), "utf8")));

  const suites = (scope, root = WEB) => {
    const result = run(process.execPath, ["--input-type=module", "-e", PROBE, root], { scope });
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout.trim().split("\n").at(-1));
  };

  test("should run every apps/web suite when no scope is set", () => {
    assert.ok(serving.length >= 20, `only ${serving.length} suites import the server or a store`);
    assert.deepEqual(suites(undefined), every);
  });

  test("should run no suite that imports the server or a store factory, and every other suite, under the commit scope", () => {
    const kept = suites("commit");
    assert.deepEqual(
      kept,
      every.filter((path) => !serving.includes(path)),
    );
    for (const path of ["test/envelope.test.ts", "test/favicon.test.ts", "test/service.test.ts"]) {
      assert.ok(kept.includes(path), `${path} left the commit gate`);
    }
    for (const path of [
      "test/server.test.ts",
      "test/registry.test.ts",
      "test/store-image.test.ts",
    ]) {
      assert.ok(!kept.includes(path), `${path} stayed in the commit gate`);
    }
  });

  test("should select the same web unit suites for pull requests as for commits", () => {
    assert.deepEqual(suites("pr"), suites("commit"));
  });

  test("should run terminal unit suites and omit tmux suites for pull requests", () => {
    const terminal = join(ROOT, "apps", "terminal");
    const pr = suites("pr", terminal);
    assert.ok(pr.includes("test/cli.test.ts"));
    assert.ok(pr.includes("test/session-board.test.ts"));
    assert.ok(!pr.some((path) => path.startsWith("test/launch")));
    assert.ok(!pr.includes("test/companion-self-cleanup.test.ts"));
    assert.ok(suites("commit", terminal).includes("test/launch.test.ts"));
  });

  test("should run the pre-push test gate with no scope, even when the push inherits one", () => {
    const config = readFileSync(join(ROOT, ".pre-commit-config.yaml"), "utf8");
    const entry = config.match(/- id: test-gate\n(?: {8}.*\n)*? {8}entry: (.*)/)?.[1];
    assert.ok(entry, "no test-gate hook in .pre-commit-config.yaml");
    const bin = fresh("test-gate-bin");
    write(
      bin,
      "test-gate",
      '#!/bin/sh\necho "SCOPE=$(printenv BEADS_UI_TEST_SCOPE || echo unset)"\n',
    );
    execFileSync("chmod", ["+x", join(bin, "test-gate")]);
    const result = spawnSync("sh", ["-c", entry], {
      env: { ...ENV, PATH: `${bin}:${ENV.PATH}`, BEADS_UI_TEST_SCOPE: "commit" },
      encoding: "utf8",
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), "SCOPE=unset");
  });

  test("should fail to load apps/web's config when BEADS_UI_TEST_SCOPE holds another value", () => {
    const result = run(process.execPath, ["--input-type=module", "-e", PROBE, WEB], {
      scope: "push",
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /BEADS_UI_TEST_SCOPE=push: expected commit, pr, or nothing/);
  });
});

describe("Playwright's workers", () => {
  const E2E = join(ROOT, "apps", "web", "e2e");
  const listed = (jobs) =>
    run(
      join(E2E, "node_modules", ".bin", "playwright"),
      ["test", "-c", "frontend-harness.config.ts", "--list", "--reporter=json"],
      { cwd: E2E, jobs },
    );

  for (const [jobs, expected] of [
    [undefined, 1],
    [2, 2],
  ]) {
    test(`should run ${expected} worker(s) when BEADS_UI_TEST_JOBS is ${jobs ?? "unset"}`, () => {
      const install = spawnSync(process.execPath, [join(E2E, "check-install.mjs")], {
        encoding: "utf8",
      });
      assert.equal(install.status, 0, install.stderr);
      const result = listed(jobs);
      assert.equal(result.status, 0, result.stderr);
      assert.equal(JSON.parse(result.stdout).config.workers, expected);
    });
  }
});

describe("the plugin-test loop", () => {
  const HOLD = (ms) => `import { describe, expect, test } from "claude-code/testing";
describe("hold", () => {
  test("should pass after ${ms} ms", async () => {
    await new Promise((resolve) => setTimeout(resolve, ${ms}));
    expect(1).toBe(1);
  });
});
`;
  const FAIL = `import { describe, expect, test } from "claude-code/testing";
describe("broken", () => {
  test("should fail", () => {
    expect(1).toBe(2);
  });
});
`;

  function mod(files) {
    const dir = fresh("mod");
    write(dir, ".claude-plugin/plugin.json", JSON.stringify({ name: "fixture", version: "0.0.1" }));
    write(dir, "hooks/hooks.json", JSON.stringify({ modules: ["./register.ts"] }));
    write(dir, "hooks/register.ts", "export default function register() {}\n");
    for (const [path, text] of Object.entries(files)) write(dir, path, text);
    return dir;
  }

  const loop = (dir, jobs) =>
    run(process.execPath, [join(ROOT, "scripts", "plugin-test.mjs"), dir], { jobs });

  const inFlight = (stdout) =>
    peak(
      stdout.split("\n"),
      (l) => l.startsWith("run "),
      (l) => /^\S+\.test\.tsx?:$/.test(l),
    );

  const held = () =>
    mod({
      "hooks/a.test.ts": HOLD(1500),
      "hooks/b.test.ts": HOLD(1500),
      "core/c.test.ts": HOLD(1500),
    });

  for (const [jobs, expected] of [
    [undefined, 1],
    [2, 2],
  ]) {
    test(`should run ${expected} file(s) at a time when BEADS_UI_TEST_JOBS is ${jobs ?? "unset"}`, () => {
      const result = loop(held(), jobs);
      assert.equal(result.status, 0, result.stdout + result.stderr);
      assert.match(result.stdout, /^ 3 pass$/m);
      assert.match(result.stdout, /^Ran 3 tests across 3 files/m);
      assert.equal(inFlight(result.stdout), expected);
    });
  }

  test("should fail the run and name the failing file when one file fails", () => {
    const dir = mod({ "hooks/a.test.ts": HOLD(0), "hooks/broken.test.ts": FAIL });
    const result = loop(dir);
    assert.equal(result.status, 1);
    assert.match(result.stdout, /^ 1 pass$/m);
    assert.match(result.stdout, /^ 1 fail$/m);
    assert.match(result.stdout, /^\(fail\) broken > should fail/m);
    assert.match(result.stdout, /Failed files:\n {2}hooks\/broken\.test\.ts$/m);
    assert.doesNotMatch(result.stdout, /Failed files:[\s\S]*hooks\/a\.test\.ts/);
  });

  test("should fail when the folder holds no test file", () => {
    const result = loop(mod({}));
    assert.equal(result.status, 1);
    assert.match(result.stderr, /no \*\.test\.ts or \*\.test\.tsx under/);
  });

  describe("under the shared time scale", () => {
    const KIT = readFileSync(join(ROOT, "plugins", "beads-ui", "hooks", "tests", "kit.ts"), "utf8");
    const OVER_ITS_TIMEOUT = `import { describe, expect } from "claude-code/testing";
import { test } from "./tests/kit.js";
describe("slow", () => {
  test("should pass after 1500 ms", { timeoutMs: 1000 }, async () => {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(1).toBe(1);
  });
});
`;
    const scaledLoop = (dir, scale) =>
      spawnSync(process.execPath, [join(ROOT, "scripts", "plugin-test.mjs"), dir], {
        cwd: ROOT,
        env: { ...ENV, BEADS_UI_TIME_SCALE: scale },
        encoding: "utf8",
      });
    const slow = () => mod({ "hooks/tests/kit.ts": KIT, "hooks/slow.test.ts": OVER_ITS_TIMEOUT });

    test("should fail a kit test that outlasts its own timeout when the scale is 1", () => {
      const result = scaledLoop(slow(), "1");
      assert.equal(result.status, 1, result.stdout + result.stderr);
      assert.match(result.stdout, /^\(fail\) slow > should pass after 1500 ms/m);
    });

    test("should give the same kit test its timeout times the scale, and pass it, when the scale is 2", () => {
      const result = scaledLoop(slow(), "2");
      assert.equal(result.status, 0, result.stdout + result.stderr);
      assert.match(result.stdout, /^\(pass\) slow > should pass after 1500 ms/m);
    });

    test("should refuse a scale that is not a positive number before any test runs", () => {
      const result = scaledLoop(slow(), "soon");
      assert.equal(result.status, 2);
      assert.match(result.stderr, /BEADS_UI_TIME_SCALE=soon: expected a positive number/);
      assert.doesNotMatch(result.stdout, /^run /m);
    });
  });
});

describe("Vitest's module cache", () => {
  const PROBE = `import { createVitest } from "vitest/node";
const vitest = await createVitest("test", { root: process.argv[1], watch: false }, {}, {});
console.log(JSON.stringify(vitest.config.fsModuleCachePath ?? null));
await vitest.close();`;

  for (const dir of [
    "apps/terminal",
    "apps/web",
    "packages/bd-node",
    "packages/mcp-server",
    "packages/web-ui",
    "plugins/beads-ui",
  ]) {
    test(`should keep ${dir}'s module cache inside ${dir}`, () => {
      const result = run(process.execPath, ["--input-type=module", "-e", PROBE, join(ROOT, dir)], {
        jobs: 2,
      });
      assert.equal(result.status, 0, result.stderr);
      const path = JSON.parse(result.stdout.trim().split("\n").at(-1));
      assert.equal(path, join(ROOT, dir, "node_modules", ".vitest-cache"));
    });
  }
});
