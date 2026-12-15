import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type RunningServer, startServer } from "../server/server.ts";
import { type HostEnv, hostConfig, hostEnv, repoName, send } from "./auth-env.ts";
import { createStore, type TestStore } from "./store.ts";

const FAKE_TOOL = fileURLToPath(new URL("./fixtures/fake-fleet-tool.mjs", import.meta.url));

let store: TestStore;
let env: HostEnv;
let server: RunningServer;
let tools: string;

const tool = (name: string) => JSON.stringify([process.execPath, FAKE_TOOL, tools, name]);

const config = (command: string | undefined) =>
  hostConfig({
    allowRepos: [repoName(store.dir)],
    extra: command === undefined ? "" : `[hosted_status]\ncommand = ${command}`,
  });

const row = (session: string, fields: Record<string, unknown>) => ({
  session,
  label: session.split("@")[0],
  surface: "web-chat",
  availability: "available",
  observation_provenance: "verified-local",
  possibly_stalled: false,
  awaiting: { slot: null, phase: null, hold: false, rollover: null, recovery: null },
  next_check_at: null,
  task_join: { state: "unjoined" },
  ...fields,
});

const report = (fields: Record<string, unknown>) => ({
  provenance: "self-reported",
  activity: "working",
  work: [],
  blockers: [],
  ...fields,
});

const snapshot = (sessions: unknown[]) =>
  writeFile(
    join(tools, "hosted-status.stdout"),
    JSON.stringify({
      schema: "hosted-status-snapshot/1",
      generated_at: "2026-12-06T12:00:00Z",
      available: true,
      sessions,
    }),
  );

interface View {
  state: string;
  reason?: string;
  generatedAt?: string;
  rows?: Record<string, unknown>[];
}

const hosted = async () =>
  ((await send(server, "/api/hosted-status")).json() as { view: View }).view;

beforeAll(async () => {
  store = await createStore("hosted-status");
  env = await hostEnv();
  tools = join(env.configHome, "tools");
  await mkdir(tools, { recursive: true });
  await env.write(config(tool("hosted-status")));
  const clientDir = join(env.configHome, "client");
  await mkdir(clientDir);
  await writeFile(join(clientDir, "index.html"), "<!doctype html><title>client</title>");
  server = await startServer({ repoRoot: store.dir, port: 0, clientDir, configEnv: env.configEnv });
});

beforeEach(async () => {
  await rm(tools, { recursive: true });
  await mkdir(tools);
  await env.write(config(tool("hosted-status")));
});

afterAll(async () => {
  await server?.close();
  await env?.remove();
  await store?.remove();
});

describe("hosted status through the configured snapshot command", () => {
  it("should show fresh, stale and missing sessions with their reported work when the snapshot lists them", async () => {
    await snapshot([
      row("research-1@web-chat", {
        health: "fresh",
        age_s: 600,
        next_check_at: "2026-12-06T12:50:00Z",
        report: report({ work: [{ task: "task-a", state: "partial", evidence: "reported" }] }),
        task_join: { state: "verified", task: "task-a", authoritative_state: "in_progress" },
      }),
      row("research-2@web-chat", {
        health: "stale",
        age_s: 9000,
        report: report({ activity: "blocked", blockers: ["approval", "tool"] }),
      }),
      row("research-3@web-chat", { health: "missing", age_s: null, report: null }),
    ]);

    const view = await hosted();

    expect(view.state).toBe("available");
    expect(view.rows?.map((shown) => [shown.session, shown.health, shown.ageSeconds])).toEqual([
      ["research-1@web-chat", "fresh", 600],
      ["research-2@web-chat", "stale", 9000],
      ["research-3@web-chat", "missing", null],
    ]);
    expect(view.rows?.[0]).toMatchObject({
      lastWork: "task-a partial",
      activity: "working",
      nextCheckAt: "2026-12-06T12:50:00Z",
      task: "task-a",
      taskState: "in_progress",
    });
    expect(view.rows?.[1]).toMatchObject({ activity: "blocked", blocker: "approval, tool" });
    expect(view.rows?.[2]).toMatchObject({ activity: null, lastWork: null, blocker: null });
    const calls = await readFile(join(tools, "hosted-status.jsonl"), "utf8");
    expect(JSON.parse(calls.trim()).args).toEqual(["snapshot", "--json"]);
  });

  it("should leave a task unjoined when the controller did not verify the assignment", async () => {
    await snapshot([
      row("research-1@web-chat", {
        health: "fresh",
        age_s: 60,
        report: report({}),
        task_join: { state: "unjoined", task: "task-claimed-by-report" },
      }),
    ]);

    const view = await hosted();

    expect(view.rows?.[0]).toMatchObject({ task: null, taskState: null });
  });

  it("should say why and stay available to the rest of the page when the command fails", async () => {
    await writeFile(join(tools, "hosted-status.exit"), "3");

    const reply = await send(server, "/api/hosted-status");

    expect(reply.status).toBe(200);
    expect((reply.json() as { view: View }).view).toEqual({
      state: "unavailable",
      reason: "exit 3",
    });
  });

  it("should report unavailable when the configured command does not exist", async () => {
    await env.write(config(JSON.stringify([join(tools, "no-such-tool")])));

    expect(await hosted()).toEqual({
      state: "unavailable",
      reason: "the snapshot command cannot run",
    });
  });

  it("should report unavailable with the snapshot's reason when hosted status is off on this host", async () => {
    await writeFile(
      join(tools, "hosted-status.stdout"),
      JSON.stringify({
        schema: "hosted-status-snapshot/1",
        available: false,
        reason: "not-personal-host",
        sessions: [],
      }),
    );

    expect(await hosted()).toEqual({ state: "unavailable", reason: "not-personal-host" });
  });

  it("should report unavailable when the command prints something other than a snapshot", async () => {
    await writeFile(join(tools, "hosted-status.stdout"), JSON.stringify({ schema: "other/1" }));

    expect(await hosted()).toEqual({
      state: "unavailable",
      reason: "the snapshot command printed no snapshot",
    });
  });

  it("should pass hostile report text through as data and drop rows without a session or health", async () => {
    const hostile = "<img src=x onerror=alert(1)>";
    await snapshot([
      row("research-1@web-chat", {
        health: "fresh",
        age_s: 60,
        report: report({ activity: hostile, work: [{ task: hostile, state: "completed" }] }),
      }),
      { label: "no session", health: "fresh" },
      "not a row",
    ]);

    const view = await hosted();

    expect(view.rows).toHaveLength(1);
    expect(view.rows?.[0]).toMatchObject({ activity: hostile, lastWork: `${hostile} completed` });
  });
});
