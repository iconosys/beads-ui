import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import register, { type BdRun, runBd, type TaskViewDeps } from "../beads-ui/index.ts";

type Issue =
  Awaited<ReturnType<TaskViewDeps["snapshot"]>> extends infer S
    ? S extends { issues: (infer I)[] }
      ? I
      : never
    : never;

const issue = (id: string, title: string, status = "open", priority = 2): Issue => ({
  id,
  title,
  status,
  priority: priority as Issue["priority"],
  type: "task",
  labels: [],
  dependencies: [],
  createdAt: "2026-12-01T00:00:00Z",
  updatedAt: "2026-12-01T00:00:00Z",
  metadata: {},
});

const STATUSES = [
  { name: "open", category: "active" as const, builtin: true },
  { name: "in_progress", category: "wip" as const, builtin: true },
  { name: "blocked", category: "wip" as const, builtin: true },
  { name: "closed", category: "done" as const, builtin: true },
];

const snapshotOf = (head: string, issues: Issue[]) => ({
  name: "demo",
  head,
  issues,
  statuses: STATUSES,
});

interface Harness {
  commands: Map<string, (args: string, ctx: unknown) => Promise<void>>;
  ran: string[][];
  woke: number;
  loads: number;
  onLoad?: (n: number) => void;
  frames: string[][];
  notices: { text: string; type: string | undefined }[];
  editorPrefills: string[];
  state: { snapshot: ReturnType<typeof snapshotOf> | undefined; storeHead: string };
  run: (argv: readonly string[]) => BdRun;
  keys: string[][];
  selects: (string | undefined)[];
  editors: (string | undefined)[];
  confirms: boolean[];
  ctx: unknown;
  open: () => Promise<void>;
}

function harness(initial: ReturnType<typeof snapshotOf>): Harness {
  const h = {
    commands: new Map(),
    ran: [] as string[][],
    woke: 0,
    loads: 0,
    frames: [] as string[][],
    notices: [] as { text: string; type: string | undefined }[],
    editorPrefills: [] as string[],
    state: {
      snapshot: initial as ReturnType<typeof snapshotOf> | undefined,
      storeHead: initial.head,
    },
    run: (argv: readonly string[]): BdRun =>
      argv[1] === "vc"
        ? { kind: "ok", stdout: JSON.stringify({ commit: h.state.storeHead }) }
        : { kind: "ok", stdout: "{}" },
    keys: [] as string[][],
    selects: [] as (string | undefined)[],
    editors: [] as (string | undefined)[],
    confirms: [] as boolean[],
  } as Harness;
  const deps: TaskViewDeps = {
    snapshot: async () => {
      h.loads++;
      h.onLoad?.(h.loads);
      return h.state.snapshot;
    },
    run: async (argv) => {
      h.ran.push([...argv]);
      return h.run(argv);
    },
    wake: async () => {
      h.woke++;
    },
    closeClasses: async () => ["done", "superseded", "duplicate", "stale", "rejected"],
  };
  const theme = { fg: (_color: string, text: string) => text, bold: (text: string) => text };
  const keybindings = { matches: (data: string, id: string) => data === id };
  h.ctx = {
    hasUI: true,
    mode: "tui",
    cwd: "/store",
    ui: {
      notify: (text: string, type?: string) => h.notices.push({ text, type }),
      select: async () => h.selects.shift(),
      confirm: async () => h.confirms.shift() ?? false,
      editor: async (_title: string, prefill?: string) => {
        h.editorPrefills.push(prefill ?? "");
        return h.editors.shift();
      },
      custom: (factory: (...args: unknown[]) => unknown) =>
        new Promise((resolve) => {
          const component = factory({}, theme, keybindings, resolve) as {
            render: (width: number) => string[];
            handleInput: (data: string) => void;
          };
          h.frames.push(component.render(80));
          for (const key of h.keys.shift() ?? ["tui.select.cancel"]) {
            component.handleInput(key);
            h.frames.push(component.render(80));
          }
        }),
    },
  };
  register(
    {
      registerCommand: (
        name: string,
        options: { handler: Harness["commands"] extends Map<string, infer F> ? F : never },
      ) => h.commands.set(name, options.handler),
    } as never,
    deps,
  );
  h.open = () => h.commands.get("bu")?.("", h.ctx) as Promise<void>;
  return h;
}

const ROWS = [issue("a-1", "First task"), issue("a-2", "Second task"), issue("a-3", "Third task")];
const DOWN = "tui.select.down";
const ENTER = "tui.select.confirm";
const selectedLine = (frame: string[]) => frame.find((line) => line.startsWith("> "));

describe("pi task view", () => {
  it("test_given_a_snapshot_when_the_view_opens_then_it_shows_the_store_revision_and_every_task", async () => {
    const h = harness(snapshotOf("abcdef0123456789", ROWS));
    await h.open();
    const frame = h.frames[0] ?? [];
    expect(frame[0]).toBe("demo  revision abcdef01  3 tasks");
    expect(frame.join("\n")).toContain("First task");
    expect(frame.join("\n")).toContain("Third task");
    expect(selectedLine(frame)).toContain("First task");
  });

  it("test_given_no_snapshot_when_the_view_opens_then_it_says_so_and_runs_nothing", async () => {
    const h = harness(snapshotOf("h1", ROWS));
    h.state.snapshot = undefined;
    await h.open();
    expect(h.notices).toEqual([{ text: "Beads task snapshot unavailable", type: "warning" }]);
    expect(h.ran).toEqual([]);
  });

  it("test_given_a_selected_row_when_the_snapshot_refreshes_then_the_same_task_stays_selected", async () => {
    const h = harness(snapshotOf("h1", ROWS));
    h.keys = [[DOWN, ENTER], ["tui.select.cancel"]];
    h.selects = ["Back"];
    h.onLoad = (n) => {
      if (n === 2)
        h.state.snapshot = snapshotOf("h2", [issue("a-0", "Newcomer", "open", 1), ...ROWS]);
    };
    await h.open();
    const reopened = h.frames.find((frame) => frame[0]?.includes("revision h2")) ?? [];
    expect(selectedLine(reopened)).toContain("Second task");
  });

  it("test_given_a_status_change_when_confirmed_then_a_guarded_update_runs_after_the_head_check", async () => {
    const h = harness(snapshotOf("h1", ROWS));
    h.keys = [[ENTER], ["tui.select.cancel"]];
    h.selects = ["Change status", "in_progress"];
    h.confirms = [true];
    await h.open();
    expect(h.ran).toEqual([
      ["bd", "vc", "status", "--json"],
      ["bd", "update", "a-1", "--status", "in_progress", "--if-status", "open", "--json"],
    ]);
    expect(h.woke).toBe(1);
    expect(h.notices.at(-1)).toEqual({ text: "a-1 moved to in_progress", type: "info" });
    expect(h.loads).toBe(2);
  });

  it("test_given_a_declined_confirmation_when_changing_status_then_nothing_runs", async () => {
    const h = harness(snapshotOf("h1", ROWS));
    h.keys = [[ENTER], ["tui.select.cancel"]];
    h.selects = ["Change status", "in_progress"];
    h.confirms = [false];
    await h.open();
    expect(h.ran).toEqual([]);
  });

  it("test_given_a_valid_close_reason_when_confirmed_then_bd_close_runs_and_the_draft_is_dropped", async () => {
    const h = harness(snapshotOf("h1", ROWS));
    h.keys = [[ENTER], [ENTER], ["tui.select.cancel"]];
    h.selects = ["Close", "Close"];
    h.editors = ["done: shipped", undefined];
    h.confirms = [true];
    await h.open();
    expect(h.ran.at(-1)).toEqual(["bd", "close", "a-1", "--reason", "done: shipped", "--json"]);
    expect(h.editorPrefills).toEqual(["done: ", "done: "]);
  });

  it("test_given_a_close_reason_without_a_class_when_submitted_then_it_is_refused_before_any_write_and_kept", async () => {
    const h = harness(snapshotOf("h1", ROWS));
    h.keys = [[ENTER], [ENTER], ["tui.select.cancel"]];
    h.selects = ["Close", "Close"];
    h.editors = ["just because", undefined];
    await h.open();
    expect(h.ran).toEqual([]);
    expect(h.notices[0]?.text).toContain('A close needs a reason in the form "<class>: <text>"');
    expect(h.editorPrefills[1]).toBe("just because");
  });

  it("test_given_an_untouched_reason_prefill_when_it_is_submitted_then_no_draft_is_kept", async () => {
    const h = harness(snapshotOf("h1", ROWS));
    h.keys = [[ENTER], [ENTER], ["tui.select.cancel"]];
    h.selects = ["Close", "Close"];
    h.editors = ["done:", undefined];
    await h.open();
    expect(h.ran).toEqual([]);
    expect(h.editorPrefills).toEqual(["done: ", "done: "]);
  });

  it("test_given_the_store_moved_when_a_close_is_confirmed_then_it_is_rejected_unrun_the_draft_kept_and_the_snapshot_reloaded", async () => {
    const h = harness(snapshotOf("h1", ROWS));
    h.state.storeHead = "h2";
    h.keys = [[ENTER], [ENTER], ["tui.select.cancel"]];
    h.selects = ["Close", "Close"];
    h.editors = ["done: shipped", undefined];
    h.confirms = [true];
    await h.open();
    expect(h.ran).toEqual([["bd", "vc", "status", "--json"]]);
    expect(h.notices[0]?.type).toBe("error");
    expect(h.notices[0]?.text).toContain("The store moved from revision h1 to h2");
    expect(h.woke).toBe(1);
    expect(h.loads).toBe(3);
    expect(h.frames.some((frame) => frame.join("\n").includes("The store moved"))).toBe(true);
    expect(h.editorPrefills[1]).toBe("done: shipped");
  });

  it("test_given_an_unreachable_store_when_a_status_change_is_confirmed_then_the_failure_shows_and_nothing_is_written", async () => {
    const h = harness(snapshotOf("h1", ROWS));
    h.run = () => ({ kind: "unreachable", message: "dolt server is down" });
    h.keys = [[ENTER], ["tui.select.cancel"]];
    h.selects = ["Change status", "blocked"];
    h.confirms = [true];
    await h.open();
    expect(h.ran).toEqual([["bd", "vc", "status", "--json"]]);
    expect(h.notices[0]).toEqual({
      text: "Store unreachable: dolt server is down. Nothing was written.",
      type: "error",
    });
    expect(h.frames.at(-1)?.join("\n")).toContain("Store unreachable");
    expect(h.loads).toBe(2);
    expect(h.woke).toBe(0);
  });

  it("test_given_a_store_that_dies_during_the_write_when_closing_then_the_reason_draft_survives_the_refresh", async () => {
    const h = harness(snapshotOf("h1", ROWS));
    h.run = (argv) =>
      argv[1] === "vc"
        ? { kind: "ok", stdout: JSON.stringify({ commit: "h1" }) }
        : { kind: "unreachable", message: "connection refused" };
    h.keys = [[ENTER], [ENTER], ["tui.select.cancel"]];
    h.selects = ["Close", "Close (draft: done: shipped)"];
    h.editors = ["done: shipped", undefined];
    h.confirms = [true];
    await h.open();
    expect(h.notices[0]?.text).toBe("Store unreachable: connection refused");
    expect(h.editorPrefills[1]).toBe("done: shipped");
  });

  it("test_given_another_actor_changed_the_task_when_bd_refuses_the_guard_then_the_view_reports_it_and_reloads", async () => {
    const h = harness(snapshotOf("h1", ROWS));
    h.run = (argv) =>
      argv[1] === "vc"
        ? { kind: "ok", stdout: JSON.stringify({ commit: "h1" }) }
        : { kind: "exit", exitCode: 13, message: "stale" };
    h.keys = [[ENTER], ["tui.select.cancel"]];
    h.selects = ["Change status", "in_progress"];
    h.confirms = [true];
    await h.open();
    expect(h.notices[0]?.text).toBe(
      "The task changed elsewhere since it was shown. Nothing was written.",
    );
    expect(h.woke).toBe(1);
    expect(h.loads).toBe(2);
  });

  it("test_given_a_rpc_mode_session_when_the_view_opens_then_tasks_are_picked_from_a_select", async () => {
    const h = harness(snapshotOf("h1", ROWS));
    (h.ctx as { mode: string }).mode = "rpc";
    const labels: string[][] = [];
    (h.ctx as { ui: { select: unknown } }).ui.select = async (
      _title: string,
      options: string[],
    ) => {
      labels.push(options);
      return undefined;
    };
    await h.open();
    expect(labels[0]).toHaveLength(3);
    expect(labels[0]?.[1]).toContain("Second task");
  });
});

describe("pi task view bd boundary", () => {
  const scratch: string[] = [];
  afterEach(() => {
    for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true });
  });

  it("test_given_a_bd_that_exits_nonzero_when_run_then_the_exit_code_and_message_come_back", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pi-taskview-"));
    scratch.push(dir);
    const bd = join(dir, "bd");
    writeFileSync(bd, "#!/bin/sh\necho stale >&2\nexit 13\n");
    chmodSync(bd, 0o755);
    expect(await runBd([bd, "update"], dir)).toEqual({
      kind: "exit",
      exitCode: 13,
      message: "stale",
    });
  });

  it("test_given_no_bd_binary_when_run_then_the_store_counts_as_unreachable", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pi-taskview-"));
    scratch.push(dir);
    const ran = await runBd([join(dir, "missing-bd"), "vc"], dir);
    expect(ran.kind).toBe("unreachable");
  });
});
