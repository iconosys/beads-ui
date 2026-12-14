import { copyFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type RunningServer, startServer } from "../server/server.ts";
import { type HostEnv, hostConfig, hostEnv, repoName, send } from "./auth-env.ts";
import { createStore, type TestStore } from "./store.ts";

let store: TestStore;
let host: HostEnv;
let clientDir: string;
let server: RunningServer;

beforeAll(async () => {
  store = await createStore("csp");
  host = await hostEnv();
  await host.write(hostConfig({ allowRepos: [repoName(store.dir)] }));
  clientDir = await mkdtemp(join(tmpdir(), "beads-ui-web-client-"));
  await copyFile(new URL("../client/index.html", import.meta.url), join(clientDir, "index.html"));
  server = await startServer({
    repoRoot: store.dir,
    port: 0,
    clientDir,
    configEnv: host.configEnv,
  });
});

afterAll(async () => {
  await server?.close();
  await store?.remove();
  await host?.remove();
  if (clientDir !== undefined) await rm(clientDir, { recursive: true });
});

/** The policy's directives by name. */
function directives(policy: string): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const part of policy.split(";")) {
    const [name, ...values] = part.trim().split(/\s+/);
    if (name !== undefined && name !== "") map.set(name, values);
  }
  return map;
}

describe("the Content Security Policy", () => {
  it.each(["/", "/backlog", "/api/health", "/api/nope"])(
    "should apply the kit script defaults and require Trusted Types in the app shell at %s",
    async (path) => {
      const response = await fetch(new URL(path, server.url));
      const body = await response.text();
      const policy = directives(response.headers.get("content-security-policy") ?? "");

      expect(policy.get("script-src") ?? policy.get("default-src")).toEqual(["'self'"]);
      expect(policy.get("default-src")).toEqual(["'self'"]);
      expect(policy.get("object-src")).toEqual(["'none'"]);
      expect(policy.get("frame-ancestors")).toEqual(["'self'"]);
      if (response.headers.get("content-type")?.startsWith("text/html")) {
        expect(body).toContain(
          "require-trusted-types-for 'script'; trusted-types default dompurify",
        );
      }
    },
  );

  it("should be sent on a Host refusal", async () => {
    const response = await send(server, "/", { headers: { host: "attacker.example" } });
    expect(response.status).toBe(403);
    expect(response.headers["content-security-policy"]).toContain("default-src 'self'");
  });
});
