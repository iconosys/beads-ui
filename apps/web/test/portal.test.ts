import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { securityHeaders } from "@tailnet-app-kit/core/member";
import { clauses } from "@tailnet-app-kit/core/vitest-reporter";
import { build } from "vite";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ROUTES } from "../server/routes.ts";
import { type RunningServer, startServer } from "../server/server.ts";
import { type HostEnv, hostConfig, hostEnv, repoName, send } from "./auth-env.ts";
import { createStore, type TestStore } from "./store.ts";

const SHELL =
  '<!doctype html><html lang="en"><head><meta charset="utf-8" /><title>shell</title></head><body></body></html>';

let store: TestStore;
let host: HostEnv;
let clientDir: string;
let server: RunningServer;

const config = (extra?: string) =>
  hostConfig({
    allowRepos: [repoName(store.dir)],
    extra: `[web]\nbase_path = "/beads"\n${extra ?? ""}`,
  });

beforeAll(async () => {
  vi.stubEnv("TAILNET_APP_PORT", "0");
  store = await createStore("portal");
  host = await hostEnv();
  await host.write(config());
  clientDir = await mkdtemp(join(tmpdir(), "beads-ui-web-portal-client-"));
  await writeFile(join(clientDir, "index.html"), SHELL);
  await mkdir(join(clientDir, "assets"));
  await writeFile(join(clientDir, "assets", "app-1234.js"), "console.log('app');");
  server = await startServer({
    repoRoot: store.dir,
    port: 0,
    build: "test-revision",
    clientDir,
    configEnv: host.configEnv,
    feedIntervalMs: 1_000,
    routes: [
      ...ROUTES,
      {
        method: "POST",
        path: "/api/test-dispatch",
        dispatch: true,
        async handle() {
          return { status: 204, body: null };
        },
      },
      {
        method: "GET",
        path: "/api/test-error",
        async handle() {
          throw new Error("forced test error");
        },
      },
    ],
  });
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await server?.close();
  await store?.remove();
  await host?.remove();
  if (clientDir !== undefined) await rm(clientDir, { recursive: true });
});

const get = (path: string, headers: Record<string, string> = {}) => send(server, path, { headers });

describe("the base path", () => {
  it("should serve every asset and API route under /beads, as it does with the prefix stripped", async () => {
    for (const prefix of ["/beads", ""]) {
      const asset = await get(`${prefix}/assets/app-1234.js`);
      expect(asset.status).toBe(200);
      expect(asset.text).toBe("console.log('app');");
      const board = await get(`${prefix}/api/board`);
      expect(board.status).toBe(200);
      expect(board.json()).toMatchObject({ store: repoName(store.dir) });
    }
  });

  it("should serve the app shell, its base path set, for any other path below /beads", async () => {
    for (const path of [
      "/beads",
      "/beads/",
      "/beads/backlog",
      "/beads/issues/portal-1",
      "/sessions",
    ]) {
      const reply = await get(path);
      expect(reply.status, path).toBe(200);
      expect(reply.headers["content-type"]).toMatch(/^text\/html/);
      expect(reply.text).toContain('<base href="/beads/" />');
    }
  });

  it("should answer an unknown /api path under /beads with the API's JSON 404, never the shell", async () => {
    const reply = await get("/beads/api/no-such-route");
    expect(reply.status).toBe(404);
    expect(reply.headers["content-type"]).toMatch(/^application\/json/);
    expect(reply.text).not.toContain("<base");
  });
});

describe("/healthz", () => {
  it(
    "should answer 200 without credentials while the stores and allowlist read, naming no store or count",
    clauses("WA-6"),
    async () => {
      for (const path of ["/health", "/healthz", "/beads/healthz"]) {
        const reply = await send(server, path);
        expect(reply.status, path).toBe(200);
        expect(reply.json()).toEqual({ app: "beads", revision: "test-revision", status: "ok" });
        expect(reply.text).not.toContain(repoName(store.dir));
      }
    },
  );

  it("should answer 503 while the allowlist cannot be read", clauses("WA-6"), async () => {
    await host.write(config().replace(/allow_repos = .*/, "allow_repos = 3"));
    try {
      const reply = await send(server, "/healthz");
      expect(reply.status).toBe(503);
      expect(reply.json()).toEqual({
        app: "beads",
        revision: "test-revision",
        status: "degraded",
        down: ["beads-store"],
      });
    } finally {
      await host.write(config());
    }
    expect((await send(server, "/healthz")).status).toBe(200);
  });

  it("should answer 503 while no store is open", async () => {
    await host.write(
      hostConfig({ allowRepos: ["not-this-store"], extra: '[web]\nbase_path = "/beads"\n' }),
    );
    try {
      const reply = await send(server, "/healthz");
      expect(reply.status).toBe(503);
      expect(reply.json()).toEqual({
        app: "beads",
        revision: "test-revision",
        status: "degraded",
        down: ["beads-store"],
      });
    } finally {
      await host.write(config());
    }
  });

  it("should keep the Host allowlist on /healthz", async () => {
    const reply = await send(server, "/healthz", { headers: { host: "attacker.example" } });
    expect(reply.status).toBe(403);
    expect(reply.text).not.toContain('"ok"');
  });
});

describe("the shell's headers", () => {
  it("should send app-portal's member header set on the shell, no-store and its referrer policy included", async () => {
    const reply = await get("/beads/");
    expect(reply.headers["cache-control"]).toBe("no-store");
    expect(reply.headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
    expect(reply.headers["x-content-type-options"]).toBe("nosniff");
  });
});

describe("the client build", () => {
  let outDir: string;

  beforeAll(async () => {
    outDir = await mkdtemp(join(tmpdir(), "beads-ui-web-build-"));
    await build({
      configFile: fileURLToPath(new URL("../vite.config.ts", import.meta.url)),
      logLevel: "warn",
      build: { outDir, emptyOutDir: true },
    });
  }, 300_000);

  afterAll(async () => {
    if (outDir !== undefined) await rm(outDir, { recursive: true });
  });

  it("should emit a web app manifest the shell links, scoped to wherever the app is mounted", async () => {
    const manifest = JSON.parse(await readFile(join(outDir, "manifest.webmanifest"), "utf8"));
    expect(manifest).toMatchObject({ name: "Beads UI", start_url: ".", scope: "." });
    const html = await readFile(join(outDir, "index.html"), "utf8");
    expect(html).toMatch(/<link rel="manifest" href="\/beads\/manifest\.webmanifest"/);
    expect(html).toMatch(/src="\/beads\/assets\//);
    expect(manifest.icons).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ sizes: "192x192" }),
        expect.objectContaining({ sizes: "512x512", purpose: "maskable" }),
      ]),
    );
  });

  it("should register no service worker", clauses("WA-13"), async () => {
    const files = await readdir(outDir, { recursive: true });
    expect(files.filter((file) => /(^|\/)(sw|service-?worker)[^/]*\.js$/i.test(file))).toEqual([]);
    for (const file of files.filter((name) => name.endsWith(".js") || name.endsWith(".html"))) {
      const text = await readFile(join(outDir, file), "utf8");
      expect(text, file).not.toMatch(/serviceWorker\s*\.\s*register/);
    }
  });
});

it(
  "admits tailnet reads without a sign-in and refuses an unconfigured Host",
  clauses("WA-3"),
  async () => {
    const page = await get("/beads/", { "tailscale-user-login": "reader@example.test" });
    expect(page.status).toBe(200);
    expect(page.headers["www-authenticate"]).toBeUndefined();
    expect(page.text).not.toMatch(/type=["']password["']/i);
    const refused = await get("/beads/", { host: "unconfigured.example.test" });
    expect(refused.status).toBe(403);
    expect(refused.headers["www-authenticate"]).toBeUndefined();
  },
);

it("refuses member dispatch without an allowlisted identity", clauses("WA-3"), async () => {
  async function dispatch(identity?: string) {
    return send(server, "/beads/api/test-dispatch", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "sec-fetch-site": "same-origin",
        "x-beads-ui": "1",
        ...(identity === undefined ? {} : { "tailscale-user-login": identity }),
      },
      body: "{}",
    });
  }
  const absent = await dispatch();
  expect(absent.status).toBe(403);
  expect(absent.json()).toMatchObject({
    error: { message: "a tailnet identity is required to dispatch" },
  });
  expect((await dispatch("outside@example.test")).status).toBe(403);
  expect((await dispatch("owner@example.com")).status).toBe(204);
});

it(
  "sends the kit headers on pages, assets, API results and failures",
  clauses("WA-5"),
  async () => {
    const routes = {
      "/beads/": 200,
      "/beads/assets/app-1234.js": 200,
      "/beads/api/board": 200,
      "/beads/healthz": 200,
      "/beads/api/not-found": 404,
      "/beads/api/test-error": 500,
    };
    for (const [path, status] of Object.entries(routes)) {
      const response = await get(path);
      expect(response.status, path).toBe(status);
      for (const [key, value] of Object.entries(securityHeaders("html"))) {
        expect(response.headers[key.toLowerCase()], `${path} ${key}`).toBe(value);
      }
    }
  },
);
