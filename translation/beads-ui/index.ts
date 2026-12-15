import { execFile } from "node:child_process";
import { mkdir, open, readFile, writeFile } from "node:fs/promises";
import { stripVTControlCharacters } from "node:util";
import type {
  ExtensionAPI,
  ExtensionCommandContext,
  KeybindingsManager,
  Theme,
} from "@earendil-works/pi-coding-agent";
import { headArgv } from "./core/src/argv.ts";
import { closeReasonHelp, validCloseReason } from "./core/src/close-reason.ts";
import { resolveConfig, userConfigPath } from "./core/src/config.ts";
import type { BdArgv, Issue } from "./core/src/model.ts";
import { parseIssueRows, parseStatusesJson } from "./core/src/parsers.ts";
import {
  BOARD_MAX_BYTES,
  boardFileName,
  boardPath,
  isRefresherToken,
  LEASE_FILE,
  parseBoardSnapshot,
  parseFileLease,
  parseHead,
  parseSnapshot,
  SNAPSHOT_FILE,
  STALE_MS,
  snapshotFileName,
  stateDirOf,
  WAKE_DIR,
  wakeFileName,
  wakeText,
} from "./core/src/snapshot.ts";
import {
  INITIAL_BOARD_STATE,
  planMove,
  reduceBoard,
  STALE_WRITE_EXIT,
} from "./core/src/views/board.ts";
import { nextCommand, openDeleteConfirm, reduceConfirm } from "./core/src/views/confirm.ts";
import { DEFAULT_PANEL_SETTINGS, rowWindow, taskListView } from "./core/src/views/panel.ts";

const plain = (value: string) => stripVTControlCharacters(value).replace(/\p{Cc}/gu, " ");

async function readSnapshot(path: string): Promise<string | undefined> {
  const file = await open(path, "r").catch(() => undefined);
  if (!file) return undefined;
  try {
    const bytes = Buffer.alloc(BOARD_MAX_BYTES + 1);
    const { bytesRead } = await file.read(bytes);
    return bytesRead > BOARD_MAX_BYTES ? undefined : bytes.toString("utf8", 0, bytesRead);
  } finally {
    await file.close();
  }
}

async function taskSnapshot(cwd: string) {
  const dir = stateDirOf({ xdgStateHome: process.env.XDG_STATE_HOME, home: process.env.HOME });
  if (!dir) return;
  const lease = parseFileLease((await readSnapshot(`${dir}/${LEASE_FILE}`)) ?? "");
  if (lease && !isRefresherToken(lease.token)) return;
  const countsFile = lease ? snapshotFileName(lease.token) : SNAPSHOT_FILE;
  const counts = parseSnapshot((await readSnapshot(`${dir}/${countsFile}`)) ?? "");
  if (!counts.ok || !isRefresherToken(counts.value.token)) return;
  if (lease && counts.value.token !== lease.token) return;
  const entry = counts.value.boards?.find((one) => one.path === cwd);
  const file = boardFileName(cwd);
  if (!entry?.ok || entry.file !== file || Date.now() - entry.checkedAt > STALE_MS) return;
  const board = parseBoardSnapshot(
    (await readSnapshot(`${dir}/${boardPath(counts.value.token, file)}`)) ?? "",
  );
  if (!board.ok || board.value.path !== cwd || board.value.head !== entry.head) return;
  const issues = parseIssueRows(board.value.issues);
  const statuses = parseStatusesJson(board.value.statuses);
  if (!issues.ok || !statuses.ok || statuses.value.length === 0) return;
  return {
    name: board.value.name,
    head: board.value.head,
    issues: issues.value,
    statuses: statuses.value,
  };
}

type Snapshot = NonNullable<Awaited<ReturnType<typeof taskSnapshot>>>;

export type BdRun =
  | { kind: "ok"; stdout: string }
  | { kind: "exit"; exitCode: number; message: string }
  | { kind: "unreachable"; message: string };

export interface TaskViewDeps {
  snapshot: (cwd: string) => Promise<Snapshot | undefined>;
  run: (argv: BdArgv, cwd: string) => Promise<BdRun>;
  wake: (cwd: string, shownHead: string) => Promise<void>;
  closeClasses: (cwd: string) => Promise<readonly string[]>;
}

const RUN_TIMEOUT_MS = 15_000;
const LIST_ROWS = 12;
const WAKE_WAIT_MS = 6_000;
const WAKE_STEP_MS = 500;

export function runBd(argv: BdArgv, cwd: string): Promise<BdRun> {
  const [bin, ...args] = argv;
  if (bin === undefined) return Promise.resolve({ kind: "unreachable", message: "no command" });
  return new Promise((resolve) => {
    execFile(
      bin,
      args,
      { cwd, timeout: RUN_TIMEOUT_MS, encoding: "utf8", windowsHide: true },
      (error, stdout, stderr) => {
        if (error === null) return resolve({ kind: "ok", stdout });
        const message = stderr.trim() || stdout.trim() || error.message;
        if (typeof error.code === "number") {
          return resolve({ kind: "exit", exitCode: error.code, message });
        }
        resolve({ kind: "unreachable", message: error.killed ? `${bin} timed out` : message });
      },
    );
  });
}

async function wakeRefresher(cwd: string, shownHead: string): Promise<void> {
  const dir = stateDirOf({ xdgStateHome: process.env.XDG_STATE_HOME, home: process.env.HOME });
  if (!dir || !cwd.startsWith("/")) return;
  await mkdir(`${dir}/${WAKE_DIR}`, { recursive: true }).catch(() => undefined);
  await writeFile(`${dir}/${WAKE_DIR}/${wakeFileName(cwd)}`, wakeText(cwd, Date.now())).catch(
    () => undefined,
  );
  for (let waited = 0; waited < WAKE_WAIT_MS; waited += WAKE_STEP_MS) {
    await new Promise((resolve) => setTimeout(resolve, WAKE_STEP_MS));
    if ((await taskSnapshot(cwd).catch(() => undefined))?.head !== shownHead) return;
  }
}

async function configuredCloseClasses(cwd: string): Promise<readonly string[]> {
  const path = userConfigPath({
    xdgConfigHome: process.env.XDG_CONFIG_HOME,
    home: process.env.HOME,
  });
  const text = path === undefined ? undefined : await readFile(path, "utf8").catch(() => undefined);
  return resolveConfig(text, cwd).config.closeReasonClasses;
}

const realDeps: TaskViewDeps = {
  snapshot: taskSnapshot,
  run: runBd,
  wake: wakeRefresher,
  closeClasses: configuredCloseClasses,
};

interface ViewMemory {
  selectedId: string | undefined;
  selectedIndex: number;
  drafts: Map<string, string>;
  notice: string | undefined;
}

type Outcome = { ok: true } | { ok: false; message: string };

const shortHead = (head: string) => head.slice(0, 8);

const labelOf = (issue: Issue) => plain(issue.displayId ?? issue.id);

const cut = (text: string, width: number) => Array.from(text).slice(0, width).join("");

function safeIssue(issue: Issue): Issue {
  return {
    ...issue,
    id: plain(issue.id),
    title: plain(issue.title),
    ...(issue.displayId === undefined ? {} : { displayId: plain(issue.displayId) }),
  };
}

function rowsOf(snapshot: Snapshot, width: number) {
  return taskListView(snapshot.issues.map(safeIssue), {
    statuses: snapshot.statuses,
    settings: DEFAULT_PANEL_SETTINGS,
    expanded: true,
    width,
  }).rows;
}

function settleSelection(memory: ViewMemory, ids: readonly string[]) {
  const kept = memory.selectedId === undefined ? -1 : ids.indexOf(memory.selectedId);
  const index = kept >= 0 ? kept : Math.min(memory.selectedIndex, ids.length - 1);
  memory.selectedIndex = Math.max(0, index);
  memory.selectedId = ids[memory.selectedIndex];
}

function listComponent(
  snapshot: Snapshot,
  memory: ViewMemory,
  theme: Theme,
  keybindings: KeybindingsManager,
  done: (id: string | undefined) => void,
) {
  return {
    render(width: number): string[] {
      const rows = rowsOf(snapshot, Math.max(10, width - 2));
      const ids = rows.map((row) => row.id);
      settleSelection(memory, ids);
      const { start, end } = rowWindow(ids, memory.selectedId, LIST_ROWS);
      const header = `${plain(snapshot.name)}  revision ${shortHead(snapshot.head)}  ${rows.length} tasks`;
      return [
        theme.fg("accent", cut(header, width)),
        ...(start > 0 ? [theme.fg("dim", `  ${start} above`)] : []),
        ...rows
          .slice(start, end)
          .map((row) =>
            row.id === memory.selectedId
              ? `> ${theme.bold(cut(row.label, width - 2))}`
              : `  ${cut(row.label, width - 2)}`,
          ),
        ...(end < rows.length ? [theme.fg("dim", `  ${rows.length - end} below`)] : []),
        ...(memory.notice === undefined
          ? []
          : [theme.fg("warning", cut(plain(memory.notice), width))]),
        theme.fg("dim", cut("up/down move, enter opens actions, escape closes", width)),
      ];
    },
    invalidate() {},
    handleInput(data: string) {
      const rows = rowsOf(snapshot, 60);
      if (keybindings.matches(data, "tui.select.up")) {
        memory.selectedIndex = Math.max(0, memory.selectedIndex - 1);
      } else if (keybindings.matches(data, "tui.select.down")) {
        memory.selectedIndex = Math.min(rows.length - 1, memory.selectedIndex + 1);
      } else if (keybindings.matches(data, "tui.select.confirm")) {
        done(rows[memory.selectedIndex]?.id);
        return;
      } else if (keybindings.matches(data, "tui.select.cancel")) {
        done(undefined);
        return;
      } else {
        return;
      }
      memory.selectedId = rows[memory.selectedIndex]?.id;
    },
  };
}

async function pickIssue(
  ctx: ExtensionCommandContext,
  snapshot: Snapshot,
  memory: ViewMemory,
): Promise<string | undefined> {
  if (ctx.mode === "tui") {
    return ctx.ui.custom<string | undefined>((_tui, theme, keybindings, done) =>
      listComponent(snapshot, memory, theme, keybindings, done),
    );
  }
  const rows = rowsOf(snapshot, 72);
  const labels = rows.map((row) => row.label);
  const chosen = await ctx.ui.select(plain(snapshot.name), labels);
  return chosen === undefined ? undefined : rows[labels.indexOf(chosen)]?.id;
}

async function guardedWrite(
  deps: TaskViewDeps,
  cwd: string,
  shownHead: string,
  argv: BdArgv,
): Promise<Outcome> {
  const head = await deps.run(headArgv(), cwd);
  if (head.kind !== "ok") {
    return {
      ok: false,
      message: `Store unreachable: ${head.message}. Nothing was written.`,
    };
  }
  const current = parseHead(head.stdout);
  if (current === undefined) {
    return { ok: false, message: "The store's head is unreadable. Nothing was written." };
  }
  if (current !== shownHead) {
    await deps.wake(cwd, shownHead);
    return {
      ok: false,
      message: `The store moved from revision ${shortHead(shownHead)} to ${shortHead(current)}. Nothing was written.`,
    };
  }
  const ran = await deps.run(argv, cwd);
  if (ran.kind === "ok") {
    await deps.wake(cwd, shownHead);
    return { ok: true };
  }
  if (ran.kind === "unreachable") {
    return { ok: false, message: `Store unreachable: ${ran.message}` };
  }
  if (ran.exitCode === STALE_WRITE_EXIT) {
    await deps.wake(cwd, shownHead);
    return {
      ok: false,
      message: "The task changed elsewhere since it was shown. Nothing was written.",
    };
  }
  return { ok: false, message: `bd failed (exit ${ran.exitCode}): ${ran.message}` };
}

function report(ctx: ExtensionCommandContext, memory: ViewMemory, outcome: Outcome, done: string) {
  if (outcome.ok) {
    memory.notice = done;
    ctx.ui.notify(done, "info");
    return;
  }
  memory.notice = outcome.message;
  ctx.ui.notify(outcome.message, "error");
}

async function changeStatus(
  ctx: ExtensionCommandContext,
  deps: TaskViewDeps,
  snapshot: Snapshot,
  memory: ViewMemory,
  issue: Issue,
) {
  const options = snapshot.statuses
    .filter((status) => status.name !== issue.status && status.category !== "done")
    .map((status) => plain(status.name));
  const to = await ctx.ui.select(`Move ${labelOf(issue)} from ${plain(issue.status)} to`, options);
  if (to === undefined) return;
  const board = reduceBoard(INITIAL_BOARD_STATE, {
    type: "load-succeeded",
    issues: snapshot.issues,
    statuses: snapshot.statuses,
    at: "",
  });
  const plan = planMove(board, issue.id, to);
  if (!plan.ok) {
    memory.notice = plan.error.message;
    ctx.ui.notify(plan.error.message, "warning");
    return;
  }
  const confirmed = await ctx.ui.confirm(
    `Move ${labelOf(issue)}?`,
    `${plain(issue.status)} to ${plain(to)}, written against revision ${shortHead(snapshot.head)}.`,
  );
  if (!confirmed) return;
  const outcome = await guardedWrite(deps, ctx.cwd, snapshot.head, plan.value.argv);
  report(ctx, memory, outcome, `${labelOf(issue)} moved to ${plain(to)}`);
}

async function closeIssue(
  ctx: ExtensionCommandContext,
  deps: TaskViewDeps,
  snapshot: Snapshot,
  memory: ViewMemory,
  issue: Issue,
) {
  const classes = await deps.closeClasses(ctx.cwd);
  let state = reduceConfirm(openDeleteConfirm(issue, snapshot.issues, classes), {
    type: "close-instead",
  });
  const draft = memory.drafts.get(issue.id);
  if (draft !== undefined) state = reduceConfirm(state, { type: "typed", text: draft });
  const typed = await ctx.ui.editor(
    `Close ${labelOf(issue)}. ${closeReasonHelp(classes)}`,
    state.typed,
  );
  if (typed === undefined) return;
  const reason = typed.trim();
  if (reason !== state.typed.trim()) memory.drafts.set(issue.id, reason);
  if (!validCloseReason(reason, classes)) {
    memory.notice = closeReasonHelp(classes);
    ctx.ui.notify(memory.notice, "warning");
    return;
  }
  state = reduceConfirm(state, { type: "submit-close", reason });
  const argv = nextCommand(state);
  if (argv === undefined) return;
  const confirmed = await ctx.ui.confirm(
    `Close ${labelOf(issue)}?`,
    `${reason}\nWritten against revision ${shortHead(snapshot.head)}.`,
  );
  if (!confirmed) return;
  const outcome = await guardedWrite(deps, ctx.cwd, snapshot.head, argv);
  if (outcome.ok) memory.drafts.delete(issue.id);
  report(ctx, memory, outcome, `${labelOf(issue)} closed`);
}

const CHANGE = "Change status";
const CLOSE = "Close";
const BACK = "Back";

async function runTaskView(ctx: ExtensionCommandContext, deps: TaskViewDeps, memory: ViewMemory) {
  if (!ctx.hasUI) return;
  for (;;) {
    const snapshot = await deps.snapshot(ctx.cwd).catch(() => undefined);
    if (!snapshot) {
      ctx.ui.notify("Beads task snapshot unavailable", "warning");
      return;
    }
    if (rowsOf(snapshot, 72).length === 0) {
      ctx.ui.notify("No tasks in the Beads snapshot", "info");
      return;
    }
    const id = await pickIssue(ctx, snapshot, memory);
    memory.notice = undefined;
    if (id === undefined) return;
    memory.selectedId = id;
    const issue = snapshot.issues.find((one) => one.id === id);
    if (!issue) continue;
    const draft = memory.drafts.get(id);
    const action = await ctx.ui.select(`${labelOf(issue)} ${plain(issue.title)}`, [
      CHANGE,
      draft === undefined ? CLOSE : `${CLOSE} (draft: ${plain(draft)})`,
      BACK,
    ]);
    if (action === CHANGE) await changeStatus(ctx, deps, snapshot, memory, issue);
    else if (action?.startsWith(CLOSE)) await closeIssue(ctx, deps, snapshot, memory, issue);
  }
}

export default function register(pi: ExtensionAPI, deps: TaskViewDeps = realDeps) {
  const memory: ViewMemory = {
    selectedId: undefined,
    selectedIndex: 0,
    drafts: new Map(),
    notice: undefined,
  };
  const handler = (_args: string, ctx: ExtensionCommandContext) => runTaskView(ctx, deps, memory);
  const description = "Browse and change tasks from the current Beads store snapshot";
  pi.registerCommand("show-beads-ui", { description, handler });
  pi.registerCommand("bu", { description, handler });
}
