import type { On } from "claude-code";
import type { Engine } from "claude-code/testing";
import { describe, expect } from "claude-code/testing";

import { asOf, type BoardEntry, boardFileName, boardRow, clockStamp } from "../core/src/index.js";
import list from "../core/test/fixtures/bd-list-all-brief.json.js";
import statuses from "../core/test/fixtures/bd-statuses.json.js";
import { NO_NAME_TEXT, PREFS_KEY, SCOPE_KEY } from "./pane.js";
import { PANE_ID, PLUGIN_NAME } from "./register.js";
import { test } from "./tests/kit.js";
import {
  BU,
  CLOSED_PAGE,
  CWD,
  HANG,
  keyOf,
  OPEN_LIST,
  onBoard,
  PANE_PROPS,
  REFRESHER_TOKEN,
  type Script,
  SESSION,
  START_MS,
  STATE_DIR,
  STORE_LIST,
  VIEWPORT,
  type WorldOptions,
  world,
} from "./tests/world.js";

const ROWS = JSON.parse(list) as Record<string, unknown>[];
const boardFile = (token: string) => `${STATE_DIR}/boards/${token}/${boardFileName(CWD)}`;
const COUNTS = `${STATE_DIR}/counts.json`;
const countsOf = (token: string) => `${STATE_DIR}/counts-${token}.json`;
const READ_AT = START_MS - 50_000;
const CHECKED_AT = START_MS - 20_000;
const stamp = (ms: number) => asOf(clockStamp(ms, new Date(ms).getTimezoneOffset()));

/** The files the refresher writes for this store: its board snapshot and its counts' index. */
function snapshotFiles(
  options: {
    rows?: Record<string, unknown>[];
    entry?: Partial<BoardEntry> & { ok?: boolean };
    token?: string;
  } = {},
): Record<string, string> {
  const rows = options.rows ?? ROWS;
  const board = {
    schema: 1,
    path: CWD,
    name: "beads-ui",
    head: "head-1",
    readAt: READ_AT,
    statuses: JSON.parse(statuses),
    issues: rows.map(boardRow),
  };
  const entry = {
    path: CWD,
    ok: true,
    file: boardFileName(CWD),
    head: "head-1",
    readAt: READ_AT,
    checkedAt: CHECKED_AT,
    bytes: JSON.stringify(board).length,
    ...options.entry,
  };
  const token = options.token ?? REFRESHER_TOKEN;
  const counts = {
    schema: 1,
    token,
    pid: 4242,
    beatAt: CHECKED_AT,
    stores: [],
    boards: [entry],
  };
  return {
    [boardFile(token)]: JSON.stringify(board),
    [countsOf(token)]: JSON.stringify(counts),
    [COUNTS]: JSON.stringify(counts),
  };
}

const named = (session: string, options: WorldOptions = {}): WorldOptions => ({
  ...options,
  env: { HOME: "/home/me", CLAUDE_CODE_TASK_LIST_ID: session },
});

/** Every bd list read hangs: only a snapshot can put a card on the board. */
const listsHang: Script = (key) => (key.startsWith("bd list ") ? HANG : undefined);

const mount = ($: Engine) =>
  $.ui
    .mount({
      plugin: PLUGIN_NAME,
      surface: "terminal",
      component: "Pane",
      props: PANE_PROPS,
      requestId: PANE_ID,
      viewport: VIEWPORT,
    })
    .then(onBoard);

async function opened($: Engine, on: On, options: WorldOptions) {
  const w = world(on, options);
  await $.session.start(SESSION);
  await w.clock.settle();
  await $.command.run(BU);
  const ui = await mount($);
  return { w, ui };
}

const cards = async (ui: Awaited<ReturnType<typeof mount>>) =>
  (await ui.findAll({ type: "Box" }))
    .map((element) => element.key ?? "")
    .filter((key) => key.startsWith("card:"));
const lists = (w: ReturnType<typeof world>) => w.keys().filter((key) => key.startsWith("bd list "));

describe("the first paint (T-1B.8)", () => {
  test("should draw the board from the store's snapshot, with its read time, in the first render after /bu while bd has not answered", async ($, on) => {
    const opening = START_MS;
    const { w, ui } = await opened($, on, { files: snapshotFiles(), script: listsHang });

    expect(await cards(ui)).toHaveLength(30);
    expect((await ui.find({ key: "column::open" }))?.text).toBe("open 20");
    expect((await ui.find({ key: "header" }))?.text).toContain(stamp(CHECKED_AT));
    expect((await ui.find({ key: "header" }))?.text).not.toContain("loading");
    expect(await w.clock.now()).toBe(opening);
    expect(lists(w)).toContain(OPEN_LIST);
    expect(lists(w)).toContain(CLOSED_PAGE);
  });

  test("should draw no snapshot and wait for bd when the store has none", async ($, on) => {
    const { ui } = await opened($, on, { script: listsHang });

    expect(await cards(ui)).toEqual([]);
    expect((await ui.find({ key: "header" }))?.text).toContain("loading⋯");
  });

  test("should run no bd list of its own while the refresher's snapshot is current", async ($, on) => {
    const w = world(on, { refresher: true, files: snapshotFiles() });
    await $.session.start(SESSION);
    await w.clock.settle();
    for (let tick = 0; tick < 3; tick++) await w.clock.advance(10_000);

    expect(lists(w)).toEqual([]);
    await $.command.run(BU);
    const ui = await mount($);
    expect(await cards(ui)).toHaveLength(30);
  });

  test("should read bd itself when the refresher is not running, though a snapshot is there", async ($, on) => {
    const w = world(on, { files: snapshotFiles() });
    await $.session.start(SESSION);
    await w.clock.settle();

    expect(lists(w).sort()).toEqual([OPEN_LIST, CLOSED_PAGE].sort());
  });

  test("should draw the board of the token the lease names, never one an ousted refresher wrote", async ($, on) => {
    const ousted = snapshotFiles({ rows: ROWS.slice(0, 5), token: "ousted-token-1" });
    const files = {
      ...snapshotFiles(),
      [COUNTS]: ousted[COUNTS] ?? "",
      [`${STATE_DIR}/boards/${boardFileName(CWD)}`]: ousted[boardFile("ousted-token-1")] ?? "",
      [boardFile("ousted-token-1")]: ousted[boardFile("ousted-token-1")] ?? "",
    };
    const { ui } = await opened($, on, { refresher: true, files, script: listsHang });

    expect(await cards(ui)).toHaveLength(30);
  });

  test("should name a store the refresher skipped for its size and read it from bd", async ($, on) => {
    const error =
      "its board snapshot would be 5.0 MiB, past the 4 MiB a session can read; the pane reads this store itself";
    const files = snapshotFiles({ entry: { ok: false, error } });
    const { w, ui } = await opened($, on, { refresher: true, files });

    expect((await ui.find({ key: "board-skipped" }))?.text).toBe(
      `Read from bd, not the host snapshot: ${error}`,
    );
    expect(lists(w)).toContain(OPEN_LIST);
    expect(await cards(ui)).toHaveLength(30);
  });
});

const CONFIG = "/home/me/.config/beads-ui/beads-ui.toml";
/** The entry the refresher writes for a store whose head read timed out on a loaded server. */
const HEAD_TIMED_OUT = { ok: false, error: "bd vc status failed (timed out or could not start)" };
const openReads = (w: ReturnType<typeof world>) => w.keys().filter((key) => key === OPEN_LIST);

/**
 * Plays `seconds` of refreshes ten seconds apart and answers the seconds, from the first, at
 * which the pane ran its own open-issues read.
 */
async function readSeconds(w: ReturnType<typeof world>, seconds: number): Promise<number[]> {
  const at: number[] = [];
  for (let second = 10; second <= seconds; second += 10) {
    const before = openReads(w).length;
    await w.clock.advance(10_000);
    if (openReads(w).length > before) at.push(second);
  }
  return at;
}

const gaps = (at: readonly number[]) => at.slice(1).map((second, i) => second - (at[i] ?? 0));

describe("the pane's own reads while the refresher cannot serve the store", () => {
  test("should space its reads out, doubling from refresh_seconds up to backoff_max_seconds, while a live refresher reports the store unread", async ($, on) => {
    const files = {
      ...snapshotFiles({ entry: HEAD_TIMED_OUT }),
      [CONFIG]: "[stores.default]\nbackoff_max_seconds = 60\n",
    };
    const w = world(on, { refresher: true, files });
    await $.session.start(SESSION);
    await w.clock.settle();

    const at = await readSeconds(w, 400);

    expect(gaps([0, ...at])).toEqual([10, 20, 40, 60, 60, 60, 60, 60]);
  });

  test("should draw a current snapshot once it returns and read at refresh_seconds again after it", async ($, on) => {
    const files = {
      ...snapshotFiles({ entry: HEAD_TIMED_OUT }),
      [CONFIG]: "[stores.default]\nbackoff_max_seconds = 60\n",
    };
    const { w, ui } = await opened($, on, { refresher: true, files });
    expect(gaps([0, ...(await readSeconds(w, 130))])).toEqual([10, 20, 40, 60]);

    const now = await w.clock.now();
    const current = snapshotFiles({ rows: ROWS.slice(0, 5), entry: { checkedAt: now } });
    for (const [path, text] of Object.entries(current)) w.files.set(path, text);
    const served = openReads(w).length;
    await w.clock.advance(10_000);

    expect(openReads(w)).toHaveLength(served);
    expect(await cards(ui)).toHaveLength(5);

    for (const [path, text] of Object.entries(snapshotFiles({ entry: HEAD_TIMED_OUT }))) {
      w.files.set(path, text);
    }
    expect(await readSeconds(w, 80)).toEqual([10, 20, 40, 80]);
  });

  test("should read at refresh_seconds when no refresher holds a lease", async ($, on) => {
    const files = { ...snapshotFiles({ entry: HEAD_TIMED_OUT }) };
    const w = world(on, { files });
    await $.session.start(SESSION);
    await w.clock.settle();

    const at = await readSeconds(w, 120);

    expect(gaps([0, ...at])).toEqual(Array(12).fill(10));
  });

  test("should read at refresh_seconds a store the refresher hands to the pane for its size", async ($, on) => {
    const error =
      "its board snapshot would be 5.0 MiB, past the 4 MiB a session can read; the pane reads this store itself";
    const files = snapshotFiles({ entry: { ok: false, error, paneReads: true } });
    const w = world(on, { refresher: true, files });
    await $.session.start(SESSION);
    await w.clock.settle();

    const at = await readSeconds(w, 120);

    expect(gaps([0, ...at])).toEqual(Array(12).fill(10));
  });

  test("should read bd at once when the pane opens while it is spacing its reads out", async ($, on) => {
    const files = {
      ...snapshotFiles({ entry: HEAD_TIMED_OUT }),
      [CONFIG]: "[stores.default]\nbackoff_max_seconds = 60\n",
    };
    const w = world(on, { refresher: true, files });
    await $.session.start(SESSION);
    await w.clock.settle();
    expect(gaps([0, ...(await readSeconds(w, 130))])).toEqual([10, 20, 40, 60]);
    await w.clock.advance(10_000);
    const before = openReads(w).length;

    await $.command.run(BU);
    await mount($);
    await w.clock.settle();

    expect(openReads(w)).toHaveLength(before + 1);
  });
});

describe("the board's bounded read (T-1B.8)", () => {
  test("should read the open issues and the newest closed page, never every closed issue", async ($, on) => {
    const { w } = await opened($, on, {});

    const reads = w.runs.filter((argv) => argv[1] === "list");
    expect(reads.length).toBeGreaterThan(0);
    for (const argv of reads) expect(argv).not.toContain("--all");
    expect(new Set(reads.map(keyOf))).toEqual(new Set([OPEN_LIST, CLOSED_PAGE]));
    expect(reads.find((argv) => argv.includes("closed"))).toEqual([
      "bd",
      "list",
      "--json",
      "--brief",
      "--status",
      "closed",
      "--sort",
      "closed",
      "--limit",
      "25",
    ]);
    expect(w.keys()).not.toContain(STORE_LIST);
  });
});

describe("Mine and All (D-29)", () => {
  test("should open a non-firstmate session's board on its own issues, and show every issue after a", async ($, on) => {
    const { w, ui } = await opened($, on, named("ops-vm-3"));

    expect((await cards(ui)).sort()).toEqual(["card:BU-mg2", "card:BU-mg2.2"]);
    expect((await ui.find({ key: "scope" }))?.props.label).toBe("Showing: mine");

    await ui.press({ key: "scope" });

    expect(await cards(ui)).toHaveLength(30);
    expect((await ui.find({ key: "scope" }))?.props.label).toBe("Showing: all");
    expect(w.store.get(SCOPE_KEY)).toEqual({ "ops-vm-3": "all" });
  });

  test("should open on the choice $.store keeps for the session, and leave another session's alone", async ($, on) => {
    const stored = { [SCOPE_KEY]: { "ops-vm-3": "all", "qa-vm-1": "mine" } };
    const { w, ui } = await opened($, on, named("ops-vm-3", { stored }));

    expect(await cards(ui)).toHaveLength(30);
    await ui.press({ key: "scope" });
    expect(w.store.get(SCOPE_KEY)).toEqual({ "ops-vm-3": "mine", "qa-vm-1": "mine" });
    expect(Object.keys((w.store.get(PREFS_KEY) as object | undefined) ?? {})).not.toContain(
      "scope",
    );
  });

  test("should open the firstmate's board on every issue", async ($, on) => {
    const { ui } = await opened($, on, named("ops-vm-firstmate-1"));

    expect(await cards(ui)).toHaveLength(30);
    expect((await ui.find({ key: "scope" }))?.props.label).toBe("Showing: all");
  });

  test("should say how to see every issue when the session owns no open one", async ($, on) => {
    const { ui } = await opened($, on, named("ops-3"));

    expect((await ui.find({ key: "mine-empty" }))?.text).toBe(
      "No open issues are assigned to ops-3; a shows all 22 open.",
    );
  });

  test("should show every issue and say why Mine is not offered when the session has no name", async ($, on) => {
    const { ui } = await opened($, on, {});

    expect(await cards(ui)).toHaveLength(30);
    await ui.press({ key: "scope" });

    expect(await cards(ui)).toHaveLength(30);
    expect((await ui.find({ key: "notice" }))?.text).toBe(NO_NAME_TEXT);
  });
});
