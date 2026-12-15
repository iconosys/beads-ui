import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { boardReadArgvs, createArgv, type Issue, moveArgv } from "@beads-ui/core";
import { afterEach, describe, expect, it } from "vitest";
import { PR_SCOPE, testScope } from "../../../scripts/test-jobs.mjs";
import { BD_INSTALL_PAGE, type BdResult, createBdClient, type StaleWrite } from "../src/index.ts";
import { type StubBd, type StubReply, stubBd } from "./stub.ts";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const REAL_BD_TIMEOUT_MS = 60_000;

const stubs: StubBd[] = [];
afterEach(async () => {
  for (const stub of stubs.splice(0)) await stub.remove();
});

async function stubbed(reply: StubReply) {
  const stub = await stubBd(reply);
  stubs.push(stub);
  return { stub, client: createBdClient({ cwd: stub.dir, env: stub.env }) };
}

function okValue<T>(result: BdResult<T>): T {
  if (result.kind !== "ok") throw new Error(`expected ok, got ${JSON.stringify(result)}`);
  return result.value;
}

const ISSUE_JSON = JSON.stringify([
  {
    id: "BU-abc",
    title: "A task",
    status: "open",
    priority: 2,
    issue_type: "task",
    labels: ["id:a-task-x1"],
    metadata: { display_id: "a-task-x1" },
    created_at: "2026-10-21T00:00:00Z",
    updated_at: "2026-10-21T00:00:00Z",
  },
]);

function rawList(): Record<string, unknown>[] {
  return JSON.parse(
    execFileSync("bd", ["list", "--json", "--all", "--brief", "--limit", "0"], {
      cwd: repoRoot,
      encoding: "utf8",
      timeout: REAL_BD_TIMEOUT_MS,
    }),
  );
}

function expectIssueModel(issue: Issue): void {
  expect(typeof issue.id).toBe("string");
  expect(issue.id).not.toBe("");
  expect(typeof issue.title).toBe("string");
  expect(typeof issue.status).toBe("string");
  expect([0, 1, 2, 3, 4]).toContain(issue.priority);
  expect(typeof issue.type).toBe("string");
  expect(Array.isArray(issue.labels)).toBe(true);
  for (const label of issue.labels) expect(typeof label).toBe("string");
  expect(Array.isArray(issue.dependencies)).toBe(true);
  for (const dep of issue.dependencies) {
    expect(typeof dep.type).toBe("string");
    expect(typeof dep.id).toBe("string");
  }
  expect(Number.isNaN(Date.parse(issue.createdAt))).toBe(false);
  expect(Number.isNaN(Date.parse(issue.updatedAt))).toBe(false);
  expect(typeof issue.metadata).toBe("object");
  expect(Array.isArray(issue.metadata)).toBe(false);
}

const OPTIONAL_TEXT: [keyof Issue, string][] = [
  ["description", "description"],
  ["design", "design"],
  ["acceptanceCriteria", "acceptance_criteria"],
  ["notes", "notes"],
  ["assignee", "assignee"],
  ["parent", "parent"],
  ["dueAt", "due_at"],
  ["deferUntil", "defer_until"],
  ["startedAt", "started_at"],
  ["closedAt", "closed_at"],
  ["leaseExpiresAt", "lease_expires_at"],
  ["heartbeatAt", "heartbeat_at"],
];

function expectedIssue(record: Record<string, unknown>): Record<string, unknown> {
  const metadata = (record.metadata ?? {}) as Record<string, unknown>;
  const dependencies = (record.dependencies ?? []) as Record<string, unknown>[];
  const expected: Record<string, unknown> = {
    id: record.id,
    title: record.title,
    status: record.status,
    priority: record.priority,
    type: record.issue_type,
    labels: record.labels ?? [],
    dependencies: dependencies.map((dep) => ({ type: dep.type, id: dep.depends_on_id })),
    createdAt: record.created_at,
    updatedAt: record.updated_at,
    metadata,
  };
  const text = (value: unknown) => (typeof value === "string" && value !== "" ? value : undefined);
  if (text(metadata.display_id)) expected.displayId = metadata.display_id;
  if (text(metadata.owner)) expected.owner = metadata.owner;
  for (const [field, key] of OPTIONAL_TEXT) if (text(record[key])) expected[field] = record[key];
  if (typeof record.estimated_minutes === "number") {
    expected.estimatedMinutes = record.estimated_minutes;
  }
  return expected;
}

const ISSUE_FIELDS = [
  "id",
  "displayId",
  "title",
  "description",
  "design",
  "acceptanceCriteria",
  "notes",
  "status",
  "priority",
  "type",
  "assignee",
  "owner",
  "labels",
  "parent",
  "dependencies",
  "estimatedMinutes",
  "dueAt",
  "deferUntil",
  "createdAt",
  "updatedAt",
  "startedAt",
  "closedAt",
  "leaseExpiresAt",
  "heartbeatAt",
  "metadata",
];

const FULL_RECORD = {
  id: "BU-full",
  title: "Every field",
  description: "the description",
  design: "the design",
  acceptance_criteria: "the criteria",
  notes: "the notes",
  status: "in_progress",
  priority: 1,
  issue_type: "feature",
  assignee: "ops-vm-3",
  owner: "repo-owner@example.com",
  labels: ["id:every-field-x1", "sprint:s1"],
  parent: "BU-epic",
  dependencies: [
    { issue_id: "BU-full", depends_on_id: "BU-epic", type: "parent-child" },
    { issue_id: "BU-full", depends_on_id: "BU-other", type: "blocks" },
  ],
  estimated_minutes: 90,
  due_at: "2026-11-02T00:00:00Z",
  defer_until: "2026-10-25T00:00:00Z",
  created_at: "2026-10-01T00:00:00Z",
  updated_at: "2026-10-21T00:00:00Z",
  started_at: "2026-10-02T00:00:00Z",
  closed_at: "2026-10-20T00:00:00Z",
  lease_expires_at: "2026-10-21T01:00:00Z",
  heartbeat_at: "2026-10-21T00:30:00Z",
  metadata: { display_id: "every-field-x1", owner: "Sergei Wallace", rank: "0.5" },
};

const prScope = testScope() === PR_SCOPE;

describe.skipIf(prScope)("list against this repository's own store", () => {
  it(
    "should return an Issue matching the core model for every record when bd list --json runs",
    async () => {
      const before = rawList();
      const client = createBdClient({ cwd: repoRoot, timeoutMs: REAL_BD_TIMEOUT_MS });
      const issues = okValue(await client.list());
      const after = new Map(rawList().map((record) => [record.id, record]));
      expect(issues.length).toBeGreaterThan(0);
      for (const issue of issues) expectIssueModel(issue);

      const byId = new Map(issues.map((issue) => [issue.id, issue]));
      const stable = before.filter(
        (record) => after.get(record.id)?.updated_at === record.updated_at,
      );
      expect(stable.length).toBeGreaterThan(0);
      for (const record of stable) {
        const issue = byId.get(String(record.id));
        expect(issue, `bd list returned ${String(record.id)}`).toBeDefined();
        if (issue === undefined) continue;
        expect(issue, `${String(record.id)} against its raw record`).toEqual(expectedIssue(record));
      }
    },
    REAL_BD_TIMEOUT_MS * 3 + 10_000,
  );
});

describe("list through a stub bd", () => {
  it("should map every Issue field when a record sets each one", async () => {
    expect(Object.keys(expectedIssue(FULL_RECORD)).sort()).toEqual([...ISSUE_FIELDS].sort());
    const { client } = await stubbed({ stdout: JSON.stringify([FULL_RECORD]) });

    const [issue] = okValue(await client.list());

    expect(issue).toEqual(expectedIssue(FULL_RECORD));
    expect(issue?.owner).toBe("Sergei Wallace");
  });

  it("should run bd list --json without a shell and parse its records when bd answers", async () => {
    const { stub, client } = await stubbed({ stdout: ISSUE_JSON });
    const [issue] = okValue(await client.list());
    expect(issue?.id).toBe("BU-abc");
    expect(issue?.displayId).toBe("a-task-x1");
    expect(await stub.calls()).toEqual(["list --json --all --brief --limit 0"]);
  });

  it("should return a failed result naming the parse error when bd prints malformed JSON", async () => {
    const { client } = await stubbed({ stdout: "{not json" });
    const result = await client.list();
    expect(result.kind).toBe("failed");
    if (result.kind !== "failed") return;
    expect(result.exitCode).toBe(0);
    expect(result.parseError?.source).toBe("bd list");
    expect(result.message).toContain("bd list");
  });

  it("should return a failed result with the exit code and stderr when bd exits non-zero", async () => {
    const { client } = await stubbed({ exitCode: 1, stderr: "database is locked\n" });
    const result = await client.list();
    expect(result).toEqual({
      kind: "failed",
      exitCode: 1,
      stderr: "database is locked\n",
      message: "bd list exited 1: database is locked",
    });
  });

  it("should return a timeout result when bd runs past the call's timeout", async () => {
    const { stub, client } = await stubbed({ hang: true });
    const started = Date.now();
    const result = await client.list({ timeoutMs: 200 });
    expect(result).toEqual({ kind: "timeout", command: "bd list", timeoutMs: 200 });
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(await stub.calls()).toHaveLength(1);
  });
});

describe("timeouts", () => {
  const invalid = [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 31];

  for (const timeoutMs of invalid) {
    it(`should return failed naming the call's timeoutMs and not run bd when it is ${timeoutMs}`, async () => {
      const { stub, client } = await stubbed({ stdout: ISSUE_JSON });

      const result = await client.list({ timeoutMs });

      expect(result).toEqual({
        kind: "failed",
        exitCode: null,
        stderr: "",
        message: `the call's timeoutMs must be a whole number of milliseconds from 1 to 2147483647, got ${timeoutMs}`,
      });
      expect(await stub.calls()).toEqual([]);
    });
  }

  it("should return failed naming the client's timeoutMs on every call when it is invalid", async () => {
    const stub = await stubBd({ stdout: ISSUE_JSON });
    stubs.push(stub);
    const client = createBdClient({ cwd: stub.dir, env: stub.env, timeoutMs: -5 });

    const results = [
      await client.list(),
      await client.close("BU-abc", "done: test", { timeoutMs: 1_000 }),
    ];

    for (const result of results) {
      expect(result).toEqual({
        kind: "failed",
        exitCode: null,
        stderr: "",
        message:
          "the client's timeoutMs must be a whole number of milliseconds from 1 to 2147483647, got -5",
      });
    }
    expect(await stub.calls()).toEqual([]);
  });

  it("should run bd when the timeout is the largest Node honours", async () => {
    const { stub, client } = await stubbed({ stdout: ISSUE_JSON });

    expect((await client.list({ timeoutMs: 2_147_483_647 })).kind).toBe("ok");
    expect(await stub.calls()).toHaveLength(1);
  });
});

describe("bd not on PATH", () => {
  it("should fail with a message naming bd and the install page, not a stack trace, when PATH holds no bd", async () => {
    const empty = await mkdtemp(join(tmpdir(), "bd-node-nopath-"));
    try {
      const client = createBdClient({ cwd: empty, env: { ...process.env, PATH: empty } });
      const result = await client.list();
      expect(result.kind).toBe("failed");
      if (result.kind !== "failed") return;
      expect(result.exitCode).toBeNull();
      expect(result.message).toMatch(/\bbd\b/);
      expect(result.message).toContain(BD_INSTALL_PAGE);
      expect(BD_INSTALL_PAGE).toBe("https://github.com/steveyegge/beads");
      expect(result.message).not.toMatch(/\n\s*at\s/);
      expect(result.message).not.toMatch(/ENOENT|Error:/);
    } finally {
      await rm(empty, { recursive: true });
    }
  });

  it("should name the missing directory rather than bd when the store directory does not exist", async () => {
    const { stub } = await stubbed({ stdout: ISSUE_JSON });
    const missing = join(stub.dir, "no-such-store");
    const result = await createBdClient({ cwd: missing, env: stub.env }).list();
    expect(result.kind).toBe("failed");
    if (result.kind !== "failed") return;
    expect(result.message).toBe(`the store directory ${missing} does not exist`);
  });
});

describe.skipIf(prScope)("show, statuses and ready against this repository's own store", () => {
  const client = createBdClient({ cwd: repoRoot, timeoutMs: REAL_BD_TIMEOUT_MS });

  it(
    "should return the one Issue bd show names when the id exists",
    async () => {
      const [first] = okValue(await client.list());
      if (first === undefined) throw new Error("this repository's store has no issues");
      const issue = okValue(await client.show(first.id));
      expect(issue.id).toBe(first.id);
      expectIssueModel(issue);
    },
    REAL_BD_TIMEOUT_MS * 2,
  );

  it(
    "should return notFound when bd show is given an id the store does not hold",
    async () => {
      const result = await client.show("BU-zzzzzz");
      expect(result.kind).toBe("notFound");
      if (result.kind !== "notFound") return;
      expect(result.id).toBe("BU-zzzzzz");
    },
    REAL_BD_TIMEOUT_MS,
  );

  it(
    "should return the built-in statuses with their categories when bd statuses --json runs",
    async () => {
      const statuses = okValue(await client.statuses());
      expect(statuses).toContainEqual({ name: "open", category: "active", builtin: true });
      expect(statuses).toContainEqual({ name: "closed", category: "done", builtin: true });
    },
    REAL_BD_TIMEOUT_MS,
  );

  it(
    "should return Issues in the list shape when bd ready --json runs",
    async () => {
      const issues = okValue(await client.ready());
      for (const issue of issues) {
        expectIssueModel(issue);
        expect(issue.status).not.toBe("closed");
      }
    },
    REAL_BD_TIMEOUT_MS,
  );
});

describe("show, statuses and ready through a stub bd", () => {
  it("should pass the id to bd show and return its one record when bd answers", async () => {
    const { stub, client } = await stubbed({ stdout: ISSUE_JSON });
    expect(okValue(await client.show("BU-abc")).id).toBe("BU-abc");
    expect(await stub.calls()).toEqual(["show BU-abc --json"]);
  });

  it("should return notFound rather than failed when bd show exits 1 naming the id", async () => {
    const { client } = await stubbed({ exitCode: 1, stderr: "Issue BU-gone not found\n" });
    expect(await client.show("BU-gone")).toEqual({
      kind: "notFound",
      id: "BU-gone",
      stderr: "Issue BU-gone not found\n",
    });
  });

  it("should return failed with the parse error when bd statuses prints an unknown category", async () => {
    const { client } = await stubbed({
      stdout: JSON.stringify({ built_in_statuses: [{ name: "open", category: "nope" }] }),
    });
    const result = await client.statuses();
    expect(result.kind).toBe("failed");
    if (result.kind !== "failed") return;
    expect(result.parseError?.source).toBe("bd statuses");
  });

  it("should run bd ready --json and parse its records when bd answers", async () => {
    const { stub, client } = await stubbed({ stdout: ISSUE_JSON });
    expect(okValue(await client.ready()).map((issue) => issue.id)).toEqual(["BU-abc"]);
    expect(await stub.calls()).toEqual(["ready --json --brief --limit 0"]);
  });
});

describe("update through a stub bd", () => {
  const STALE_STDERR = "BU-abc: status is in_progress, not open; nothing written\n";

  it.each(["open", "in_progress"])(
    "should close with a reason only when the current status %s matches the update guard",
    async (status) => {
      const revision = "-4177459428636158178";
      const { stub, client } = await stubbed({
        stdout: JSON.stringify([{ ...JSON.parse(ISSUE_JSON)[0], status, revision }]),
      });

      const result = await client.update("BU-abc", { status: "closed" }, { ifStatus: "open" });

      if (status === "open") {
        expect(result).toEqual({ kind: "ok", value: undefined });
        expect(await stub.calls()).toEqual([
          "show BU-abc --json",
          `close BU-abc --reason done: Closed by status change --if-revision=${revision} --json`,
        ]);
      } else {
        expect(result).toMatchObject({ kind: "stale", id: "BU-abc", exitCode: 13 });
        expect(await stub.calls()).toEqual(["show BU-abc --json"]);
      }
    },
  );

  it("should return a StaleWrite and call bd once when bd exits 13 on a guarded update", async () => {
    const { stub, client } = await stubbed({ exitCode: 13, stderr: STALE_STDERR });
    const result: BdResult<void> = await client.update(
      "BU-abc",
      { status: "in_progress" },
      { ifStatus: "open" },
    );
    const stale: StaleWrite | undefined = result.kind === "stale" ? result : undefined;
    expect(stale).toEqual({ kind: "stale", id: "BU-abc", exitCode: 13, stderr: STALE_STDERR });
    expect(await stub.calls()).toHaveLength(1);
  });

  it("should return a StaleWrite when bd exits 13 on an assignee guard", async () => {
    const { stub, client } = await stubbed({ exitCode: 13 });
    const result = await client.update("BU-abc", { assignee: "me" }, { ifAssignee: "" });
    expect(result.kind).toBe("stale");
    expect(await stub.calls()).toEqual(["update BU-abc --assignee=me --if-assignee= --json"]);
  });

  it("should write the same argv as the core's moveArgv when the update is a guarded move", async () => {
    const { stub, client } = await stubbed({});
    const result = await client.update("BU-abc", { status: "in_progress" }, { ifStatus: "open" });
    expect(result).toEqual({ kind: "ok", value: undefined });
    expect(await stub.calls()).toEqual([
      moveArgv("BU-abc", "in_progress", "open").slice(1).join(" "),
    ]);
  });

  it("should pass every field as its bd flag when an update sets them all", async () => {
    const { stub, client } = await stubbed({});
    await client.update("BU-abc", {
      title: "-starts with a dash",
      description: "two words",
      priority: 1,
      type: "bug",
      due: "2026-11-01",
      estimatedMinutes: 30,
      addLabels: ["sprint:s1"],
      removeLabels: ["old"],
    });
    expect(await stub.calls()).toEqual([
      "update BU-abc --title=-starts with a dash --description=two words --priority=1 --type=bug" +
        " --due=2026-11-01 --estimate=30 --add-label=sprint:s1 --remove-label=old --json",
    ]);
  });

  it("should return failed with exit code 13 when an unguarded update exits 13", async () => {
    const { client } = await stubbed({ exitCode: 13, stderr: "odd\n" });
    const result = await client.update("BU-abc", { title: "New" });
    expect(result).toMatchObject({ kind: "failed", exitCode: 13, stderr: "odd\n" });
  });

  it("should return failed with the exit code and stderr when a guarded update exits 1", async () => {
    const { stub, client } = await stubbed({ exitCode: 1, stderr: "database is locked\n" });
    const result = await client.update("BU-abc", { status: "blocked" }, { ifStatus: "open" });
    expect(result).toEqual({
      kind: "failed",
      exitCode: 1,
      stderr: "database is locked\n",
      message: "bd update exited 1: database is locked",
    });
    expect(await stub.calls()).toHaveLength(1);
  });

  it("should return notFound when bd update names the id as not found", async () => {
    const { client } = await stubbed({ exitCode: 1, stderr: "Issue BU-gone not found\n" });
    const result = await client.update("BU-gone", { title: "x" }, { ifStatus: "open" });
    expect(result.kind).toBe("notFound");
  });

  it("should refuse before running bd when an update has no field or a label holds a comma", async () => {
    const { stub, client } = await stubbed({});
    expect(() => client.update("BU-abc", {}, { ifStatus: "open" })).toThrow(RangeError);
    expect(() => client.update("BU-abc", { addLabels: ["a,b"] })).toThrow(RangeError);
    expect(() => client.update("-x", { title: "t" })).toThrow(RangeError);
    expect(await stub.calls()).toEqual([]);
  });
});

describe("create and close through a stub bd", () => {
  const quickAdd = { title: "Fix the board", priority: 1 as const, labels: ["ui"] };

  it("should run the core's createArgv and return the new hash id when bd create answers", async () => {
    const [record] = JSON.parse(ISSUE_JSON) as object[];
    const { stub, client } = await stubbed({ stdout: JSON.stringify(record) });
    const result = await client.create(quickAdd, { parent: "BU-epic" });
    expect(result).toEqual({ kind: "ok", value: "BU-abc" });
    expect(await stub.calls()).toEqual([
      createArgv(quickAdd, { parent: "BU-epic" }).slice(1).join(" "),
    ]);
  });

  it("should return failed with the parse error when bd create prints no id", async () => {
    const { client } = await stubbed({ stdout: '{"title":"x"}' });
    const result = await client.create(quickAdd);
    expect(result.kind).toBe("failed");
    if (result.kind !== "failed") return;
    expect([result.parseError?.source, result.parseError?.path]).toEqual(["bd create", "$.id"]);
  });

  it("should run bd close on the id and return ok when bd exits 0", async () => {
    const { stub, client } = await stubbed({});
    expect(await client.close("BU-abc", "done: test")).toEqual({ kind: "ok", value: undefined });
    expect(await stub.calls()).toEqual(["close BU-abc --reason done: test --json"]);
  });

  it("should return failed with bd's text when bd close refuses", async () => {
    const { client } = await stubbed({ exitCode: 1, stderr: "BU-abc has open children\n" });
    expect(await client.close("BU-abc", "done: test")).toEqual({
      kind: "failed",
      exitCode: 1,
      stderr: "BU-abc has open children\n",
      message: "bd close exited 1: BU-abc has open children",
    });
  });

  it("should return notFound when bd close names the id as not found", async () => {
    const { client } = await stubbed({ exitCode: 1, stderr: "Issue BU-gone not found\n" });
    expect((await client.close("BU-gone", "done: test")).kind).toBe("notFound");
  });
});

describe("board, comments and where through a stub bd", () => {
  it("should read the open issues and then the newest closed page, returning each issue once", async () => {
    const { stub, client } = await stubbed({ stdout: ISSUE_JSON });
    const issues = okValue(await client.board());
    expect(issues.map((issue) => issue.id)).toEqual(["BU-abc"]);
    expect(await stub.calls()).toEqual(boardReadArgvs().map((argv) => argv.slice(1).join(" ")));
  });

  it("should return the failed read with its exit code and stop when bd list fails", async () => {
    const { stub, client } = await stubbed({ exitCode: 1, stderr: "Error: database is locked\n" });
    const result = await client.board();
    expect(result.kind).toBe("failed");
    if (result.kind === "failed") {
      expect(result.exitCode).toBe(1);
      expect(result.message).toBe("bd list exited 1: Error: database is locked");
    }
    expect(await stub.calls()).toHaveLength(1);
  });

  it("should parse bd comments --json when bd answers", async () => {
    const comment = {
      id: "c-1",
      issue_id: "BU-abc",
      author: "host-a",
      text: "looks right",
      created_at: "2026-11-09T04:45:11Z",
    };
    const { stub, client } = await stubbed({ stdout: JSON.stringify([comment]) });
    expect(okValue(await client.comments("BU-abc"))).toEqual([
      {
        id: "c-1",
        issueId: "BU-abc",
        author: "host-a",
        text: "looks right",
        createdAt: comment.created_at,
      },
    ]);
    expect(await stub.calls()).toEqual(["comments BU-abc --json"]);
  });

  it("should return notFound when bd comments names the id as not found", async () => {
    const { client } = await stubbed({ exitCode: 1, stderr: "Error: issue BU-gone not found\n" });
    expect((await client.comments("BU-gone")).kind).toBe("notFound");
  });

  it("should say there is no store when bd where answers no_beads_directory", async () => {
    const { client } = await stubbed({ exitCode: 1, stdout: '{"error":"no_beads_directory"}' });
    expect(okValue(await client.where())).toEqual({ hasStore: false });
  });

  it("should return failed with bd's text when bd where answers anything else", async () => {
    const { client } = await stubbed({ exitCode: 2, stderr: "Error: permission denied\n" });
    const result = await client.where();
    expect(result.kind).toBe("failed");
    if (result.kind === "failed")
      expect(result.message).toBe("bd where exited 2: Error: permission denied");
  });
});

describe("metadata writes through a stub bd", () => {
  it("should send metadata keys as one JSON object beside the status guard", async () => {
    const { stub, client } = await stubbed({});
    const result = await client.update(
      "BU-abc",
      { metadata: { rank: "a0V" } },
      { ifStatus: "open" },
    );
    expect(result).toEqual({ kind: "ok", value: undefined });
    expect(await stub.calls()).toEqual([
      'update BU-abc --metadata={"rank":"a0V"} --if-status open --json',
    ]);
  });

  it("should return a StaleWrite when a guarded metadata write exits 13", async () => {
    const { client } = await stubbed({ exitCode: 13 });
    const result = await client.update(
      "BU-abc",
      { metadata: { rank: "a0V" } },
      { ifStatus: "open" },
    );
    expect(result.kind).toBe("stale");
  });
});
