import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { type RunningServer, startServer } from "../server/server.ts";
import { type HostEnv, hostConfig, hostEnv, send } from "./auth-env.ts";
import {
  type RepoStore,
  repoStore,
  type StoreHost,
  scriptedBd,
  shQuote,
  storeHost,
} from "./host-stores.ts";
import { type FakeQueue, startFakeQueue } from "./queue-fake.ts";

const FAKE_HELD = fileURLToPath(new URL("./fixtures/fake-held.mjs", import.meta.url));

type Status = "ready" | "empty" | "partial" | "unavailable" | "stale";

interface Target {
  view: string;
  store?: string;
  query?: string;
  path?: string;
}

interface Payload {
  asOf: string;
  scope: { label: string };
  aggregate: { name: string; views: { view: string; target: Target }[] };
  stores: {
    selector: string;
    name: string;
    status: Status;
    views: { view: string; target: Target }[];
  }[];
  sources: {
    id: string;
    status: Status;
    configured: boolean;
    lastSuccess?: string;
    message?: string;
  }[];
  resources: {
    id: string;
    type: string;
    title: string;
    repository?: string;
    host?: string;
    session?: string;
    liveness?: string;
    source: string;
    target: Target;
  }[];
}

let host: StoreHost;
let env: HostEnv;
let alpha: RepoStore;
let beta: RepoStore;
let gamma: RepoStore;
let heldDir: string;
let clientDir: string;
const running: { server?: RunningServer; queue?: FakeQueue } = {};

beforeAll(async () => {
  host = await storeHost();
  [alpha, beta, gamma] = await Promise.all([
    repoStore(join(host.root, "alpha"), { prefix: "dup" }),
    repoStore(join(host.root, "beta"), { prefix: "dup" }),
    repoStore(join(host.root, "gamma"), { prefix: "gam" }),
  ]);
  const [, , hidden] = await Promise.all([
    alpha.create("Alpha's copy", { id: "dup-1", status: "in_progress" }),
    beta.create("Beta's copy", { id: "dup-1", status: "in_progress" }),
    gamma.create("Gamma task", { status: "in_progress" }),
  ]);
  await Promise.all([
    alpha.bd("update", "dup-1", "--assignee", "worker"),
    beta.bd("update", "dup-1", "--assignee", "worker"),
    gamma.bd("update", hidden, "--assignee", "hidden-worker"),
  ]);
  await host.inventory([
    { prefix: "dup", dir: beta.dir },
    { prefix: "gam", dir: gamma.dir },
  ]);
  env = await hostEnv();
  heldDir = join(env.configHome, "held");
  clientDir = join(env.configHome, "client");
  await mkdir(clientDir, { recursive: true });
  await writeFile(join(clientDir, "index.html"), "<!doctype html><title>client</title>");
}, 240_000);

afterEach(async () => {
  await running.server?.close();
  await running.queue?.close();
  delete running.server;
  delete running.queue;
});

afterAll(async () => {
  await env?.remove();
  await host?.remove();
});

function heldItem(name: string, store: string, overrides: Record<string, unknown> = {}) {
  return {
    path: `/held/docs/held/${name}.md`,
    relpath: `docs/held/${name}.md`,
    store,
    kind: "decision",
    status: "open",
    selection: "current",
    session: `holder-${name}`,
    machine: `host-${name}`,
    task: "none",
    title: `Decide ${name}`,
    ask: `Pick for ${name}`,
    created_at: "2026-11-09T10:00:00Z",
    ...overrides,
  };
}

async function writeHeld(items: unknown[], extra: Record<string, string> = {}) {
  await rm(heldDir, { recursive: true, force: true });
  await mkdir(heldDir, { recursive: true });
  await writeFile(
    join(heldDir, "review.json"),
    JSON.stringify({
      schema: 1,
      fingerprint: "f1",
      host: "host-a",
      pair: ["host-a", "host-b"],
      scope: "pair",
      read_at: "2026-11-09T12:00:00Z",
      stores: { [alpha.dir]: { path: `${alpha.dir}/docs/held`, status: "ok", error: null } },
      items,
    }),
  );
  await writeFile(join(heldDir, "options.json"), JSON.stringify({ version: 1, items: [] }));
  for (const [name, text] of Object.entries(extra)) await writeFile(join(heldDir, name), text);
}

async function configure(allow: string[], extra: string[] = []) {
  await env.write(
    hostConfig({
      allowRepos: allow,
      extra: [
        `[review]\ncommand = ${JSON.stringify([process.execPath, FAKE_HELD, heldDir])}`,
        ...extra,
      ].join("\n\n"),
    }),
  );
}

async function start(bdEnv?: NodeJS.ProcessEnv): Promise<RunningServer> {
  running.server = await startServer({
    repoRoot: alpha.dir,
    port: 0,
    clientDir,
    configEnv: { ...env.configEnv, home: host.home },
    ...(bdEnv === undefined ? {} : { bdEnv }),
  });
  return running.server;
}

async function projects(server: RunningServer, path = "/api/projects"): Promise<Payload> {
  const reply = await send(server, path);
  expect(reply.status, reply.text).toBe(200);
  return reply.json() as Payload;
}

const source = (payload: Payload, id: string) => {
  const found = payload.sources.find((entry) => entry.id === id);
  if (found === undefined) throw new Error(`no source ${id}`);
  return found;
};

const targetOf = (payload: Payload, selector: string, view: string) =>
  payload.stores.find((store) => store.selector === selector)?.views.find((v) => v.view === view)
    ?.target;

describe("GET /api/projects", () => {
  it("lists only current authorized stores and their correct destinations", async () => {
    await configure(["alpha", "beta"]);
    await writeHeld([]);
    const server = await start();

    const payload = await projects(server);

    expect(payload.stores.map((store) => store.selector)).toEqual(["alpha", "beta"]);
    expect(payload.aggregate.name).toBe("All stores");
    expect(payload.aggregate.views.map((entry) => entry.view)).toEqual([
      "board",
      "backlog",
      "sprints",
      "queue",
    ]);
    expect(payload.aggregate.views.every((entry) => entry.target.store === undefined)).toBe(true);
    for (const selector of ["alpha", "beta"]) {
      const store = payload.stores.find((entry) => entry.selector === selector);
      expect(store?.status).toBe("ready");
      expect(store?.views.map((entry) => entry.view)).toEqual([
        "board",
        "backlog",
        "sprints",
        "queue",
        "roadmap",
        "analytics",
        "sessions",
      ]);
      expect(store?.views.every((entry) => entry.target.store === selector)).toBe(true);
    }
    expect(targetOf(payload, "beta", "board")).toEqual({ view: "board", store: "beta" });
    expect(targetOf(payload, "beta", "queue")).toEqual({
      view: "queue",
      store: "beta",
      query: "repo=beta",
    });
    const assignees = payload.resources.filter((entry) => entry.type === "assignee");
    expect(assignees.map((entry) => [entry.id, entry.repository])).toEqual([
      ["assignee:alpha:worker", "alpha"],
      ["assignee:beta:worker", "beta"],
    ]);
    expect(JSON.stringify(payload)).not.toMatch(/gamma|hidden-worker/);
    expect(JSON.stringify(payload)).not.toContain(host.root);
    expect(JSON.stringify(payload)).not.toContain("Alpha's copy");

    await configure(["alpha"]);
    const revoked = await projects(server);

    expect(revoked.stores.map((store) => store.selector)).toEqual(["alpha"]);
    expect(JSON.stringify(revoked)).not.toMatch(/"beta"|:beta:/);
    expect((await send(server, "/api/board?store=beta")).status).toBe(404);
  });

  it("separates empty, failed and stale sources", async () => {
    const failing = await scriptedBd(
      `[ "$DIR" = ${shQuote(beta.dir)} ] && { echo "Error: database is locked" >&2; exit 1; }`,
    );
    try {
      running.queue = await startFakeQueue();
      running.queue.sessions = [
        { id: "host-q/worker", machine: "host-q", state: "active", repo: "alpha" },
      ];
      await configure(["alpha", "beta"], [`[queue]\nurl = "${running.queue.url}"`]);
      await writeHeld([]);
      const server = await start(failing.env);

      const first = await projects(server);

      expect(source(first, "review")).toMatchObject({ status: "empty", configured: true });
      expect(source(first, "queue")).toMatchObject({ status: "ready", configured: true });
      expect(source(first, "stores").status).toBe("partial");
      expect(first.stores.map((store) => [store.selector, store.status])).toEqual([
        ["alpha", "ready"],
        ["beta", "unavailable"],
      ]);
      expect(source(first, "stores").message).toMatch(/beta: bd statuses/);

      await running.queue.close();
      delete running.queue;
      const second = await projects(server);

      const queue = source(second, "queue");
      expect(queue.status).toBe("stale");
      expect(queue.lastSuccess).toBe(first.asOf);
      expect(queue.message).toMatch(/could not reach the work queue/);
      expect(second.resources.find((entry) => entry.type === "session")).toMatchObject({
        title: "worker",
        host: "host-q",
        liveness: "queue",
      });

      await configure(["alpha", "beta"], [`[queue]\nurl = "http://127.0.0.1:9/"`]);
      const third = await projects(server);

      expect(source(third, "queue").status).toBe("unavailable");
      expect(source(third, "queue").lastSuccess).toBeUndefined();
      expect(source(third, "review").status).toBe("empty");
      expect(targetOf(third, "alpha", "board")).toEqual({ view: "board", store: "alpha" });
    } finally {
      await failing.remove();
    }
  });

  it("offers pair review and distinguishes session fallback", async () => {
    await configure(["alpha", "beta"]);
    await writeHeld([
      heldItem("here", alpha.dir),
      heldItem("paired", "beta"),
      heldItem("denied", "gamma"),
      heldItem("answered", "beta", { status: "answered" }),
    ]);
    const server = await start();

    const payload = await projects(server);

    expect(source(payload, "review")).toMatchObject({ status: "ready", configured: true });
    expect(source(payload, "queue")).toMatchObject({ status: "unavailable", configured: false });
    const held = payload.resources.filter((entry) => entry.type === "held");
    expect(held.map((entry) => [entry.title, entry.repository, entry.host, entry.session])).toEqual(
      [
        ["Decide here", "alpha", "host-here", "holder-here"],
        ["Decide paired", "beta", "host-paired", "holder-paired"],
      ],
    );
    expect(held[0]?.target).toEqual({ view: "held", path: "/held/docs/held/here.md" });
    expect(held[1]?.target).toEqual({ view: "review" });
    expect(new Set(held.map((entry) => entry.id)).size).toBe(2);
    const detail = await send(
      server,
      `/api/held/item?path=${encodeURIComponent("/held/docs/held/paired.md")}`,
    );
    expect(detail.status, "the Review-only item is one the detail route refuses").toBe(403);
    expect(payload.resources.find((entry) => entry.id === "review")).toMatchObject({
      type: "view",
      target: { view: "review" },
    });
    const assignee = payload.resources.find((entry) => entry.id === "assignee:alpha:worker");
    expect(assignee).toMatchObject({
      type: "assignee",
      liveness: "unavailable",
      target: { view: "sessions", store: "alpha" },
    });
    expect(payload.resources.some((entry) => entry.type === "session")).toBe(false);

    const queue = await startFakeQueue();
    running.queue = queue;
    queue.sessions = [
      { id: "host-q/worker", machine: "host-q", state: "active", repo: "alpha" },
      { id: "host-q/other", machine: "host-q", state: "active", repo: "gamma" },
    ];
    await configure(["alpha", "beta"], [`[queue]\nurl = "${queue.url}"`]);
    await writeHeld([heldItem("here", alpha.dir)], {
      "review.exit": "2",
      "review.stderr": "down\n",
    });
    await writeFile(join(heldDir, "review.json"), "");
    const live = await projects(server);

    expect(source(live, "queue").status).toBe("ready");
    expect(live.resources.filter((entry) => entry.type === "session")).toEqual([
      expect.objectContaining({
        title: "worker",
        host: "host-q",
        liveness: "queue",
        repository: "alpha",
        target: { view: "sessions", store: "alpha" },
      }),
    ]);
    expect(live.resources.some((entry) => entry.type === "assignee")).toBe(false);
    expect(source(live, "review").status).toBe("stale");
    expect(source(live, "review").lastSuccess).toBe(payload.asOf);
    expect(live.stores.map((store) => [store.selector, store.status])).toEqual([
      ["alpha", "ready"],
      ["beta", "ready"],
    ]);
  });
});
