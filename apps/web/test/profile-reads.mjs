import childProcess from "node:child_process";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { register, syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

const root = pathToFileURL(`${process.cwd()}/`);
const load = (path) => import(new URL(`apps/web/${path}`, root));
const live = "http://127.0.0.1:4810";
const execFile = childProcess.execFile;
const exec = promisify(execFile);
const browserRequested = process.argv.includes("--browser") || process.argv.includes("--live");
const chromium = browserRequested
  ? (await import("../e2e/node_modules/@playwright/test/index.mjs")).chromium
  : undefined;

async function browserRows(url) {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const firstRow = page.locator(".app-review [data-entry]").first();
    for (const label of ["cold", "warm"]) {
      if (label === "warm") {
        await page.getByRole("link", { name: "Board", exact: true }).click();
        await page.locator(".bu-card").first().waitFor({ timeout: 45_000 });
      }
      const start = performance.now();
      if (label === "cold") await page.goto(url, { waitUntil: "domcontentloaded" });
      else
        await page
          .getByRole("link", { name: "Review", exact: true })
          .evaluate((link) => link.click());
      await firstRow.waitFor({ timeout: 45_000 });
      console.log(label, "first Review row", Math.round(performance.now() - start), "ms");
    }
  } finally {
    await browser.close();
  }
}

if (process.argv.includes("--live")) {
  for (const endpoint of ["board", "review"]) {
    for (const label of ["cold", "warm"]) {
      const { stdout } = await exec("curl", [
        "-fsS",
        "--max-time",
        "40",
        "-o",
        "/dev/null",
        "-w",
        "%{http_code} %{size_download} %{time_total}",
        `${live}/api/${endpoint}`,
      ]);
      console.log(endpoint, label, stdout);
    }
  }
  await browserRows(`${live}/beads/review`);
} else {
  let phases = new Map();
  const timed = (label, run) => {
    const at = performance.now();
    return (...args) => {
      try {
        return run(...args);
      } finally {
        phases.set(label, (phases.get(label) ?? 0) + performance.now() - at);
      }
    };
  };
  childProcess.execFile = (file, args, options, callback) => {
    const verb = args.includes("review") ? "held-review" : "held-options";
    return execFile(file, args, options, timed(verb, callback));
  };
  syncBuiltinESMExports();
  register("./apps/web/bin/resolve-core.mjs", root);
  const { AllowlistHealth } = await load("server/allowlist.ts");
  const { createApp } = await load("server/app.ts");
  const { AuthLayer } = await load("server/auth.ts");
  const { readWebConfig } = await load("server/config.ts");
  const { HeadsFeed } = await load("server/heads-feed.ts");
  const { readStoreBoard } = await load("server/routes.ts");

  const sample = await fetch(`${live}/api/board`).then((res) => res.json());
  if (!sample.repositories?.length) throw new Error("No open stores in the live Board sample");
  const scratch = await mkdtemp(join(tmpdir(), "beads-ui-profile-"));
  const configEnv = { xdgConfigHome: scratch };
  const cmd = [
    process.execPath,
    new URL("./fixtures/fake-held.mjs", import.meta.url).pathname,
    scratch,
  ];
  const item = {
    path: "/held/sample.md",
    relpath: "sample.md",
    store: sample.repositories[0].split("/").at(-1),
    kind: "decision",
    status: "open",
    selection: "current",
    session: "worker@local",
    machine: "local",
    task: "none",
    title: "Fixture decision",
    ask: "Choose an option",
    created_at: "2026-11-09T10:00:00Z",
  };
  const ok = (value) => ({ kind: "ok", value });
  const stores = {
    open: async () => open,
  };
  const open = sample.repositories.map((repository, index) => {
    const issues = sample.issues
      .filter((issue) => issue.repository === repository)
      .map(({ repository: _repository, ...issue }) => issue);
    return {
      repository,
      path: join(scratch, String(index)),
      bd: {
        statuses: async () => timed("bd-statuses-fixture", ok)(sample.statuses),
        board: async () => timed("bd-board-fixture", ok)(issues),
        head: async () => ok("first"),
      },
    };
  });
  const feed = new HeadsFeed({
    stores,
    read: readStoreBoard,
    keep: (board) => board.ok,
    intervalMs: async () => 10_000,
  });
  const context = {
    repoRoot: scratch,
    stores,
    config: () => readWebConfig(scratch, configEnv),
    feed,
    dispatches: { configEnv, list: async () => [] },
    allowlist: async () => ({ ok: true, repos: new Set(sample.repositories), source: "fixture" }),
    health: new AllowlistHealth(),
    now: () => new Date().toISOString(),
  };
  const auth = new AuthLayer({ hosts: ["127.0.0.1"] }, Date.now);
  const clientDir = new URL("apps/web/dist/client", root).pathname;
  const app = createApp({ context, auth, clientDir });
  const server = createServer(app.handle);
  try {
    await mkdir(join(scratch, "beads-ui"));
    await writeFile(
      join(scratch, "beads-ui", "beads-ui.toml"),
      `[review]\ncommand = ${JSON.stringify(cmd)}\n`,
    );
    await writeFile(
      join(scratch, "review.json"),
      JSON.stringify({
        schema: 1,
        fingerprint: "fixture",
        host: "local",
        pair: ["local"],
        scope: "pair",
        read_at: item.created_at,
        stores: {},
        items: [item],
      }),
    );
    await writeFile(
      join(scratch, "options.json"),
      JSON.stringify({
        version: 1,
        items: [{ item: item.path, kind: "decision", error: null, decisions: [] }],
      }),
    );
    const stringify = JSON.stringify;
    JSON.stringify = (value, ...args) =>
      (value?.issues || value?.tasks ? timed("json", stringify) : stringify)(value, ...args);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const url = `http://127.0.0.1:${server.address().port}`;
    for (const endpoint of ["board", "review"]) {
      feed.forget();
      let etag;
      for (const label of ["cold", "warm"]) {
        phases = new Map();
        const list = endpoint === "board" && process.argv.includes("--list") ? "?view=list" : "";
        const conditional = etag ? ["-H", `If-None-Match: ${etag}`] : [];
        const { stdout } = await exec("curl", [
          "-sS",
          "-o",
          "/dev/null",
          "-D",
          "-",
          "-w",
          "%{http_code} %{size_download} %{time_total}",
          "-H",
          "Accept-Encoding: gzip",
          ...conditional,
          `${url}/api/${endpoint}${list}`,
        ]);
        etag = /^etag: ([^\r\n]+)/im.exec(stdout)?.[1];
        const metrics = [...phases].map(([name, ms]) => `${name}=${ms.toFixed(2)}ms`);
        console.log(endpoint, label, stdout.trim().split("\n").at(-1), ...metrics);
      }
    }
    if (browserRequested) {
      feed.forget();
      feed.start();
      await browserRows(`${url}/review`);
    }
  } finally {
    app.closeStreams();
    await feed.stop();
    if (server.listening) await new Promise((resolve) => server.close(resolve));
    await exec("rm", ["-r", scratch]);
  }
}
