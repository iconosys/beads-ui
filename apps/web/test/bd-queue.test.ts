import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { budget } from "../../../scripts/time-scale.mjs";
import { type RunningServer, startServer } from "../server/server.ts";
import { type HostEnv, hostConfig, hostEnv, repoName } from "./auth-env.ts";
import { createStore, type LockedBd, lockedBd, type TestStore } from "./store.ts";

/** The timeout of a test whose bd list takes 3 s a call, times the time scale. */
const SLOW = { timeout: budget(120_000) };

let store: TestStore;
let host: HostEnv;
let clientDir: string;
let slow: LockedBd;
let server: RunningServer | undefined;

const hosts = (extra?: string) =>
  hostConfig({ allowRepos: [repoName(store.dir)], ...(extra === undefined ? {} : { extra }) });

async function start() {
  server = await startServer({
    repoRoot: store.dir,
    port: 0,
    clientDir,
    configEnv: host.configEnv,
    bdEnv: slow.env,
  });
  return server;
}

async function board(on: RunningServer, signal?: AbortSignal) {
  const response = await fetch(new URL("/api/board", on.url), {
    ...(signal === undefined ? {} : { signal }),
  });
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

const lines = async (file: string) =>
  (await readFile(file, "utf8").catch(() => "")).split("\n").filter(Boolean).length;
const listCalls = () => lines(slow.calls);

beforeAll(async () => {
  store = await createStore("queue");
  await store.create("Read under load");
  host = await hostEnv();
  clientDir = await mkdtemp(join(tmpdir(), "beads-ui-web-client-"));
  await writeFile(join(clientDir, "index.html"), "<!doctype html><title>client</title>");
});

afterEach(async () => {
  await server?.close();
  server = undefined;
  await slow?.remove();
});

afterAll(async () => {
  await store?.remove();
  await host?.remove();
  if (clientDir !== undefined) await rm(clientDir, { recursive: true });
});

describe("one store's bd calls", () => {
  it("should answer four Board reads made at once, none timing out, when each bd list takes 3 s and the store runs one at a time", async ({
    task,
  }) => {
    const budgetSeconds = task.timeout / 1000;
    await host.write(
      hosts(
        `[web]\nbd_call_timeout_seconds = ${budgetSeconds}\nbd_queue_wait_seconds = ${budgetSeconds}`,
      ),
    );
    slow = await lockedBd(["list"], 3);
    const on = await start();

    const replies = await Promise.all([board(on), board(on), board(on), board(on)]);

    expect(replies.map((reply) => reply.status)).toEqual([200, 200, 200, 200]);
    expect(await listCalls()).toBe(8);
    expect(await lines(slow.overlaps)).toBe(0);
  });

  it(
    "should answer a read that waited longer than [web] bd_queue_wait_seconds with a failure naming the wait, read at the call",
    SLOW,
    async () => {
      await host.write(hosts());
      slow = await lockedBd(["list"], 3);
      const on = await start();
      await host.write(hosts("[web]\nbd_queue_wait_seconds = 2"));

      const replies = await Promise.all([board(on), board(on)]);

      expect(replies.map((reply) => reply.status).sort()).toEqual([200, 502]);
      const failed = replies.find((reply) => reply.status !== 200);
      expect(JSON.stringify(failed?.body)).toContain(
        "waited 2000 ms for this store's earlier bd calls and did not run",
      );
    },
  );

  it(
    "should answer a Board read whose bd list outlasts [web] bd_call_timeout_seconds with a timeout naming that bound, read at the call",
    SLOW,
    async () => {
      await host.write(hosts());
      slow = await lockedBd(["list"], 3);
      const on = await start();
      await host.write(hosts("[web]\nbd_call_timeout_seconds = 1"));

      const reply = await board(on);

      expect(reply.status).toBe(504);
      expect(JSON.stringify(reply.body)).toContain("did not finish within 1000 ms");
    },
  );

  it(
    "should hold a bd call to a [web] bd_call_timeout_seconds with a fraction, in whole milliseconds, when the seconds do not convert exactly",
    SLOW,
    async () => {
      await host.write(hosts());
      slow = await lockedBd(["list"], 3);
      const on = await start();
      await host.write(hosts("[web]\nbd_call_timeout_seconds = 1.001"));

      const reply = await board(on);

      expect(reply.status).toBe(504);
      expect(JSON.stringify(reply.body)).toContain("did not finish within 1001 ms");
    },
  );

  it(
    "should drop a queued read whose request was abandoned before its bd call started",
    SLOW,
    async () => {
      await host.write(hosts());
      slow = await lockedBd(["list"], 3);
      const on = await start();
      const first = board(on);
      await expect.poll(listCalls, { timeout: budget(20_000) }).toBe(1);
      const abandoned = new AbortController();
      const second = board(on, abandoned.signal).catch(() => undefined);
      await new Promise((resolve) => setTimeout(resolve, 500));
      abandoned.abort();
      await second;

      expect((await first).status).toBe(200);
      await new Promise((resolve) => setTimeout(resolve, 4_000));
      expect(await listCalls()).toBe(2);
    },
  );
});
