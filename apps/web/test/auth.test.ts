import { randomBytes } from "node:crypto";
import { chmod, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { adminKey } from "../server/auth.ts";
import { ROUTES, type Route } from "../server/routes.ts";
import { type RunningServer, StartRefused, startServer } from "../server/server.ts";
import {
  AUTH_DEFAULTS,
  type HostEnv,
  hostConfig,
  hostEnv,
  repoName,
  runCli,
  SAME_ORIGIN_WRITE,
  send,
} from "./auth-env.ts";
import { createStore, type TestStore } from "./store.ts";

/** Routes the receiver, MCP and dispatch legs will register; here they only name their caller. */
const PROBE_ROUTES: Route[] = [
  {
    method: "GET",
    path: "/api/receiver/v1/whoami",
    handle: async ({ caller }) => ({ status: 200, body: { caller } }),
  },
  {
    method: "POST",
    path: "/api/receiver/v1/whoami",
    handle: async ({ caller }) => ({ status: 200, body: { caller } }),
  },
  {
    method: "GET",
    path: "/api/mcp/v1/whoami",
    handle: async ({ caller }) => ({ status: 200, body: { caller } }),
  },
  {
    method: "POST",
    path: "/api/probe/dispatch",
    dispatch: true,
    handle: async ({ caller }) => ({ status: 200, body: { caller } }),
  },
];

let store: TestStore;
let env: HostEnv;
let clientDir: string;
let server: RunningServer;
const cleanup: (() => Promise<void>)[] = [];

const config = (auth: Record<string, string | string[] | undefined> = {}) =>
  hostConfig({ allowRepos: [repoName(store.dir)], auth });

async function start(on: HostEnv = env, repoRoot = store.dir) {
  return startServer({
    repoRoot,
    port: 0,
    clientDir,
    configEnv: on.configEnv,
    routes: [...ROUTES, ...PROBE_ROUTES],
  });
}

/** A fresh host whose `[auth]` table is `text`; a start against it is expected to be refused. */
async function refusedWith(text: string): Promise<string> {
  const other = await hostEnv(text);
  cleanup.push(other.remove);
  try {
    const started = await start(other);
    await started.close();
  } catch (error) {
    if (error instanceof StartRefused) return error.message;
    throw error;
  }
  throw new Error("the server started");
}

let issue: string;
const priorityWrite = (headers: Record<string, string>, priority = 1) =>
  send(server, `/api/issues/${issue}/priority`, {
    method: "POST",
    headers,
    body: JSON.stringify({ priority, shown: "open" }),
  });

beforeAll(async () => {
  store = await createStore("auth");
  env = await hostEnv();
  clientDir = join(env.configHome, "client");
  await mkdir(clientDir);
  await writeFile(join(clientDir, "index.html"), "<!doctype html><title>beads-ui client</title>");
  await env.write(config());
  server = await start();
  issue = await store.create("Guarded by auth", { priority: 3 });
});

afterAll(async () => {
  await server?.close();
  for (const step of cleanup.splice(0)) await step();
  await store?.remove();
  await env?.remove();
});

describe("the Host allowlist", () => {
  it("should answer a request without a cookie when Host is on [auth] hosts", async () => {
    const page = await send(server, "/");
    expect(page.status).toBe(200);
    expect(page.text).toContain("beads-ui client");
    expect(page.headers["set-cookie"]).toBeUndefined();
    const local = await send(server, "/api/board", {
      headers: { host: `localhost:${server.port}` },
    });
    expect(local.status).toBe(200);
  });

  it("should refuse a DNS-rebinding Host on every route, including browser writes", async () => {
    const rebound = { host: `attacker.example:${server.port}` };
    expect((await send(server, "/api/board", { headers: rebound })).status).toBe(403);
    expect((await send(server, "/", { headers: rebound })).status).toBe(403);
    const write = await priorityWrite({ ...SAME_ORIGIN_WRITE, ...rebound }, 0);
    expect(write.status).toBe(403);
    expect((await store.show(issue)).priority).toBe(3);
  });
});

describe("browser writes", () => {
  it("should refuse a write without the X-Beads-UI header and write nothing", async () => {
    const { "x-beads-ui": _marker, ...noMarker } = SAME_ORIGIN_WRITE;
    const reply = await priorityWrite(noMarker, 0);
    expect(reply.status).toBe(403);
    expect(reply.json()).toMatchObject({
      error: { kind: "forbidden", message: expect.stringContaining("X-Beads-UI") },
    });
    expect((await store.show(issue)).priority).toBe(3);
  });

  it("should accept a write with Sec-Fetch-Site same-origin on that check", async () => {
    const reply = await priorityWrite(SAME_ORIGIN_WRITE, 2);
    expect(reply.status).toBe(200);
    expect((await store.show(issue)).priority).toBe(2);
    await store.bd("update", issue, "--priority", "3");
  });

  it.each(["cross-site", "same-site", "none"])(
    "should refuse a write with Sec-Fetch-Site %s, even from an allowed Origin",
    async (site) => {
      const reply = await priorityWrite(
        {
          ...SAME_ORIGIN_WRITE,
          "sec-fetch-site": site,
          origin: AUTH_DEFAULTS.origins?.[0] as string,
        },
        0,
      );
      expect(reply.status).toBe(403);
      expect((await store.show(issue)).priority).toBe(3);
    },
  );

  it("should accept a cookie-free write without Sec-Fetch-Site only from an allowed Origin", async () => {
    const { "sec-fetch-site": _site, ...noSite } = SAME_ORIGIN_WRITE;
    const from = (origin?: string) =>
      priorityWrite(origin === undefined ? noSite : { ...noSite, origin }, 0);
    expect((await from("http://127.0.0.1:4810/")).status).toBe(403);
    expect((await from("http://attacker.example")).status).toBe(403);
    expect((await from(undefined)).status).toBe(403);
    expect((await store.show(issue)).priority).toBe(3);
    expect((await from("http://127.0.0.1:4810")).status).toBe(200);
    expect((await store.show(issue)).priority).toBe(0);
    await store.bd("update", issue, "--priority", "3");
  });
});

describe("browser identity", () => {
  it("should record the Tailscale-User-Login identity of each write", async () => {
    const reply = await priorityWrite(
      { ...SAME_ORIGIN_WRITE, "tailscale-user-login": "owner@example.com" },
      3,
    );
    expect(reply.status).toBe(200);
    const lines = (await readFile(join(env.stateDir, "writes.jsonl"), "utf8")).trim().split("\n");
    expect(JSON.parse(lines.at(-1) ?? "{}")).toMatchObject({
      method: "POST",
      path: `/api/issues/${issue}/priority`,
      identity: "owner@example.com",
    });
  });

  it("should refuse a dispatch whose identity is not on [auth] dispatch_identities", async () => {
    const dispatch = (headers: Record<string, string>) =>
      send(server, "/api/probe/dispatch", { method: "POST", headers, body: "{}" });
    const intruder = await dispatch({
      ...SAME_ORIGIN_WRITE,
      "tailscale-user-login": "intruder@example.com",
    });
    expect(intruder.status).toBe(403);
    expect(intruder.json()).toMatchObject({ error: { source: "[auth] dispatch_identities" } });
    const owner = await dispatch({
      ...SAME_ORIGIN_WRITE,
      "tailscale-user-login": "owner@example.com",
    });
    expect(owner.status).toBe(200);
    expect(owner.json()).toMatchObject({
      caller: { kind: "browser", identity: "owner@example.com" },
    });
    expect((await dispatch(SAME_ORIGIN_WRITE)).status).toBe(200);
  });
});

describe("one credential per route class", () => {
  let receiverToken: string;
  let mcpToken: string;

  beforeAll(async () => {
    const issued = await runCli(env, store.dir, ["issue-receiver-token", "host-b"]);
    expect(issued.code).toBe(0);
    receiverToken = issued.stdout.trim();
    mcpToken = (await readFile(join(env.stateDir, "mcp-token"), "utf8")).trim();
  });

  const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

  it("should authorise a receiver route by the receiver token alone, naming its host, and apply no browser check", async () => {
    const reply = await send(server, "/api/receiver/v1/whoami", {
      method: "POST",
      headers: {
        ...bearer(receiverToken),
        "content-type": "application/json",
        "sec-fetch-site": "cross-site",
        origin: "http://attacker.example",
      },
      body: "{}",
    });
    expect(reply.status).toBe(200);
    expect(reply.json()).toEqual({ caller: { kind: "receiver", host: "host-b" } });
  });

  it("should answer a receiver route an empty 404 for a missing, unknown or other route's credential", async () => {
    const attempts: Record<string, string>[] = [
      {},
      bearer(randomBytes(32).toString("base64url")),
      bearer(mcpToken),
    ];
    for (const headers of attempts) {
      const reply = await send(server, "/api/receiver/v1/whoami", { headers });
      expect(reply.status).toBe(404);
      expect(reply.text).toBe("");
    }
  });

  it("should authorise an MCP route by the MCP token and refuse missing credentials or the receiver token", async () => {
    const ok = await send(server, "/api/mcp/v1/whoami", { headers: bearer(mcpToken) });
    expect(ok.status).toBe(200);
    expect(ok.json()).toEqual({ caller: { kind: "mcp" } });
    expect((await send(server, "/api/mcp/v1/whoami")).status).toBe(401);
    const asReceiver = await send(server, "/api/mcp/v1/whoami", { headers: bearer(receiverToken) });
    expect(asReceiver.status).toBe(401);
  });
});

describe("protected routes", () => {
  it("should refuse real receiver and MCP routes without their tokens", async () => {
    const receiver = await send(server, "/api/receiver/v1/dispatches");
    expect(receiver.status).toBe(404);
    expect(receiver.text).toBe("");
    expect((await send(server, "/api/mcp/v1/drafts/example")).status).toBe(401);
  });

  it("should require the host admin key and return 404 for a retired session route", async () => {
    const path = "/api/admin/v1/sessions";
    expect((await send(server, path)).status).toBe(401);
    const secret = await readFile(join(env.stateDir, ".admin-key"), "utf8");
    expect(
      (
        await send(server, path, {
          headers: { authorization: `Bearer ${adminKey(secret)}` },
        })
      ).status,
    ).toBe(404);
  });
});

const KEYS = Object.keys(AUTH_DEFAULTS);

describe("starting with the [auth] table", () => {
  it.each(KEYS)(
    "should refuse to start on loopback and name [auth] %s when it is missing",
    async (key) => {
      const message = await refusedWith(config({ [key]: undefined }));
      expect(message).toContain(`[auth] ${key} is missing`);
    },
  );

  it.each(KEYS)("should refuse to start and name [auth] %s when it is empty", async (key) => {
    const empty = Array.isArray(AUTH_DEFAULTS[key]) ? [] : "";
    const message = await refusedWith(config({ [key]: empty }));
    expect(message).toContain(`[auth] ${key} is empty`);
  });

  it.each([
    ["hosts", ["http://localhost"]],
    ["hosts", ["localhost:99999"]],
    ["hosts", ["localhost:0"]],
    ["hosts", ["[::1]:65536"]],
    ["origins", ["localhost:4810"]],
    ["origins", ["http://localhost:4810/"]],
    ["receiver_token", "state:../receiver"],
    ["mcp_token", "/tmp/mcp-token"],
    ["signing_key", "vault:dispatch-signing-key"],
    ["signing_key_id", "host-a"],
    ["trusted_keys", "secret-store:keys"],
  ] as [string, string | string[]][])(
    "should refuse to start and name [auth] %s when it is malformed (%j)",
    async (key, value) => {
      const message = await refusedWith(config({ [key]: value }));
      expect(message).toContain(`[auth] ${key}:`);
    },
  );

  it("should refuse to start when [auth] is in the repository's file but not the user's", async () => {
    const other = await hostEnv(
      hostConfig({ allowRepos: [repoName(store.dir)] }).replace(/\[auth\][\s\S]*/, ""),
    );
    cleanup.push(other.remove);
    await writeFile(join(store.dir, "beads-ui.toml"), config());
    try {
      await expect(start(other)).rejects.toThrow(/\[auth\] is missing/);
    } finally {
      await rm(join(store.dir, "beads-ui.toml"));
    }
  });

  it("should generate the credentials it reads, mode 0600, in the state directory and never in the repository", async () => {
    const fresh = await hostEnv(config());
    cleanup.push(fresh.remove);
    const before = await readdir(store.dir);
    const started = await start(fresh);
    await started.close();
    for (const file of [".admin-key", "receiver-tokens.json", "mcp-token"]) {
      expect((await stat(join(fresh.stateDir, file))).mode & 0o777).toBe(0o600);
    }
    expect(await readdir(store.dir)).toEqual(before);
  });

  it.each(["admin-key", "receiver_token", "mcp_token"])(
    "should refuse to start and name [auth] %s when its file is not mode 0600",
    async (key) => {
      const fresh = await hostEnv(config());
      cleanup.push(fresh.remove);
      await (await start(fresh)).close();
      const file = AUTH_DEFAULTS[key]?.toString().slice("state:".length) ?? ".admin-key";
      await chmod(join(fresh.stateDir, file), 0o644);
      await expect(start(fresh)).rejects.toThrow(
        new RegExp(`\\[auth\\] ${key}: .* is mode 0644, not 0600`),
      );
    },
  );

  it("should ignore retired browser settings without creating a session secret", async () => {
    const fresh = await hostEnv(
      config({
        browser_secret: "file:retired",
        session_idle: "retired",
        mcp_token: "state:admin-key",
      }),
    );
    cleanup.push(fresh.remove);
    await (await start(fresh)).close();
    const files = await readdir(fresh.stateDir);
    expect(files).toContain(".admin-key");
    expect(files).toContain("admin-key");
    expect(files).not.toContain("browser-secret");
  });

  it("should refuse to start when a credential file does not hold a generated secret", async () => {
    const fresh = await hostEnv(config());
    cleanup.push(fresh.remove);
    await mkdir(fresh.stateDir, { recursive: true });
    await writeFile(join(fresh.stateDir, "mcp-token"), "short\n", { mode: 0o600 });
    await expect(start(fresh)).rejects.toThrow(
      /\[auth\] mcp_token: .* does not hold a generated secret/,
    );
  });

  it.each(["0.0.0.0", "::"])(
    "should refuse a non-loopback bind to %s with valid auth",
    async (host) => {
      const other = await hostEnv(`${config()}host = "${host}"\n`);
      cleanup.push(other.remove);
      await expect(start(other)).rejects.toThrow(/binds beyond loopback; only loopback is allowed/);
    },
  );
});
