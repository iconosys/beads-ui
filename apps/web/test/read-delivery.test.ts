import { readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { clauses } from "@tailnet-app-kit/core/vitest-reporter";
import { afterEach, expect, it, vi } from "vitest";
import { AllowlistHealth } from "../server/allowlist.ts";
import { createApp } from "../server/app.ts";
import { AuthLayer, type AuthSettings } from "../server/auth.ts";
import { readWebConfig } from "../server/config.ts";
import { HeadsFeed } from "../server/heads-feed.ts";
import type { OpenStore, StoreRegistry } from "../server/registry.ts";
import { type ApiContext, readStoreBoard } from "../server/routes.ts";
import { hostEnv } from "./auth-env.ts";

const dispose: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of dispose.splice(0).reverse()) await close();
});

async function fixture(configEnv = {}) {
  let time = Date.now();
  let head = "first";
  let headUnavailable = false;
  const clock = () => time;
  const issue = {
    id: "work-1",
    title: "First task",
    description: "Details ".repeat(200),
    design: "Design details",
    acceptanceCriteria: "Acceptance criteria",
    notes: "Notes",
    status: "blocked",
    priority: 2,
    type: "task",
    labels: [],
    dependencies: [{ id: "work-2", type: "blocks" }],
    metadata: { rank: "a1", sprint: { starts_at: "2026-11-01" }, unrelated: "detail" },
    createdAt: "2026-11-01T00:00:00Z",
    updatedAt: "2026-11-01T00:00:00Z",
  };
  const board = vi.fn(async () => ({ kind: "ok", value: [{ ...issue }] }));
  const readHead = vi.fn(async () =>
    headUnavailable ? { kind: "failed", message: "head unavailable" } : { kind: "ok", value: head },
  );
  const store = {
    path: process.cwd(),
    repository: "work",
    bd: {
      board,
      show: async () => ({ kind: "ok", value: issue }),
      comments: async () => ({ kind: "ok", value: [] }),
      head: readHead,
      statuses: async () => ({ kind: "ok", value: [] }),
    },
  } as unknown as OpenStore;
  const stores = { open: async () => [store] } as StoreRegistry;
  const feed = new HeadsFeed({
    stores,
    read: readStoreBoard,
    keep: (board) => board.ok,
    intervalMs: async () => 10_000,
    clock,
  });
  const context = {
    repoRoot: ".",
    stores,
    config: () => readWebConfig(".", configEnv),
    allowlist: async () => ({ ok: true, repos: new Set(["work"]), source: "test" }),
    health: new AllowlistHealth(),
    dispatches: { configEnv },
    now: () => new Date(clock()).toISOString(),
  } as unknown as ApiContext;
  const auth = new AuthLayer({ hosts: ["127.0.0.1"] } as unknown as AuthSettings, clock);
  const app = createApp({ context, auth, clientDir: "." });
  const server = createServer(app.handle);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  dispose.push(() => new Promise((resolve) => server.close(() => resolve())));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    context,
    feed,
    moveHead: () => {
      head += "-moved";
    },
    failHead: () => {
      headUnavailable = true;
    },
    issue,
    board,
    readHead,
    advance: (ms: number) => {
      time += ms;
    },
    get: (path: string, headers?: Record<string, string>) =>
      fetch(`${url}/api/${path}`, headers === undefined ? undefined : { headers }),
  };
}

it.each(["board", "review"])("should validate and negotiate the %s response", async (path) => {
  const app = await fixture();
  const first = await app.get(path, { "accept-encoding": "gzip" });
  expect(first.status).toBe(200);
  expect(first.headers.get("content-encoding")).toBe("gzip");
  expect(first.headers.get("cache-control")).toBe("no-store");
  expect(first.headers.get("vary")).toBe("Accept-Encoding");
  const etag = first.headers.get("etag") ?? "";
  expect(etag).toMatch(/^W\/"[a-f0-9]+"$/);
  const body = await first.json();
  expect(body[path === "board" ? "issues" : "tasks"]).toHaveLength(1);

  app.advance(1_000);
  const same = await app.get(path, {
    "accept-encoding": "identity",
    "if-none-match": `"other", ${etag.slice(2)}`,
  });
  expect(same.status).toBe(304);
  expect(same.headers.get("etag")).toBe(etag);
  expect(await same.text()).toBe("");

  const identity = await app.get(path, { "accept-encoding": "gzip;q=0, *;q=0.5" });
  expect(identity.headers.get("content-encoding")).toBeNull();
  expect((await identity.json()).asOf).not.toBe(body.asOf);

  app.issue.title = "Changed title";
  const changed = await app.get(path, { "if-none-match": etag });
  expect(changed.status).toBe(200);
  expect(changed.headers.get("etag")).not.toBe(etag);
  expect(await changed.text()).toContain("Changed title");
});

it("should omit detail fields from the board list and return them for the selected issue", async () => {
  const app = await fixture();
  const full = await (await app.get("board?store=work")).json();
  const list = await (await app.get("board?view=list&store=work")).json();
  const { description, design, acceptanceCriteria, notes, dependencies, metadata, ...summary } =
    full.issues[0];
  expect(list.issues).toEqual([
    { ...summary, dependencies: [], metadata: { rank: "a1", "sprint.starts_at": "2026-11-01" } },
  ]);
  const detail = await (await app.get("issues/work-1?store=work")).json();
  expect(detail.issue).toMatchObject({
    description,
    design,
    acceptanceCriteria,
    notes,
    dependencies,
    metadata,
  });
});

it("should reuse board and held reads until a head moves, becomes unavailable or the read expires", async () => {
  const host = await hostEnv();
  dispose.push(host.remove);
  const fake = fileURLToPath(new URL("./fixtures/fake-held.mjs", import.meta.url));
  await host.write(
    `[review]\ncommand = ${JSON.stringify([process.execPath, fake, host.configHome])}\n`,
  );
  const item = {
    path: "/held/sample.md",
    relpath: "sample.md",
    store: "work",
    kind: "decision",
    status: "open",
    selection: "current",
    session: "worker@local",
    machine: "local",
    task: "work-1",
    title: "Held task",
    ask: "Choose an option",
    created_at: "2026-11-01T00:00:00Z",
  };
  await writeFile(
    join(host.configHome, "review.json"),
    JSON.stringify({
      schema: 1,
      fingerprint: "first",
      host: "local",
      pair: ["local"],
      scope: "pair",
      read_at: item.created_at,
      stores: {},
      items: [item],
    }),
  );
  await writeFile(
    join(host.configHome, "options.json"),
    JSON.stringify({ version: 1, items: [{ item: item.path, decisions: [] }] }),
  );
  const calls = async () =>
    (await readFile(join(host.configHome, "calls.jsonl"), "utf8")).trim().split("\n").length;
  const app = await fixture(host.configEnv);
  app.context.feed = app.feed;
  const unsubscribe = app.feed.subscribe(() => {});
  dispose.push(async () => unsubscribe());
  await app.feed.poll();

  const first = await app.get("board");
  const etag = first.headers.get("etag") ?? "";
  await first.arrayBuffer();
  const review = await (await app.get("review")).json();
  expect(review.held.rows[0]?.joined.issue.title).toBe("First task");
  expect(review.options.state).toBe("ok");
  expect(await calls()).toBe(2);
  expect(app.board).toHaveBeenCalledTimes(1);

  app.issue.title = "New issue title";
  expect((await app.get("board", { "if-none-match": etag })).status).toBe(304);
  expect((await app.get("review", { "if-none-match": '"unknown"' })).status).toBe(200);
  expect(await calls()).toBe(2);
  expect(app.board).toHaveBeenCalledTimes(1);

  app.moveHead();
  await app.feed.poll();
  const changed = await (await app.get("review")).json();
  expect(changed.held.rows[0]?.joined.issue.title).toBe("New issue title");
  expect(await calls()).toBe(4);
  expect(app.board).toHaveBeenCalledTimes(2);

  app.advance(10_000);
  await (await app.get("review")).arrayBuffer();
  expect(await calls()).toBe(4);
  expect(app.board).toHaveBeenCalledTimes(2);

  app.advance(app.feed.maxReadAgeMs);
  await (await app.get("review")).arrayBuffer();
  expect(await calls()).toBe(6);
  expect(app.board).toHaveBeenCalledTimes(3);

  app.failHead();
  await app.feed.poll();
  await (await app.get("review")).arrayBuffer();
  expect(await calls()).toBe(8);
  expect(app.board).toHaveBeenCalledTimes(4);
});

it(
  "serves ten concurrent state polls from one upstream change feed",
  clauses("WA-15"),
  async () => {
    const app = await fixture();
    app.context.feed = app.feed;
    app.feed.start();
    dispose.push(() => app.feed.stop());

    const state = async () => {
      const response = await app.get("state");
      expect(response.status).toBe(200);
      return response.json();
    };
    const snapshots = await Promise.all(Array.from({ length: 10 }, state));
    expect(snapshots.every(({ stale }) => stale === null)).toBe(true);
    await vi.waitFor(() => expect(app.readHead).toHaveBeenCalledTimes(1));
    const first = await state();
    expect(first).toMatchObject({ version: 1, asOf: expect.any(String), stale: null });

    app.moveHead();
    await app.feed.poll();
    expect((await state()).version).toBe(2);

    app.failHead();
    await app.feed.poll();
    const stale = await app.get("state");
    expect(stale.status).toBe(503);
    expect(await stale.json()).toMatchObject({
      version: 2,
      stale: { message: expect.stringContaining("head unavailable"), retryInMs: 1_000 },
    });
  },
);
