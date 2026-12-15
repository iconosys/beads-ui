import { execFile, spawn } from "node:child_process";
import {
  closeSync,
  existsSync,
  linkSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmdirSync,
  statSync,
  unlinkSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { register } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

register("./resolve-core.mjs", import.meta.url);
const { boardReadArgvs, headArgv, statusesArgv } = await import("../core/src/argv.ts");
const { resolveReview } = await import("../core/src/config.ts");
const {
  issuesByTask,
  joinArgvs,
  joinItems,
  joinPlan,
  parseReviewOutput,
  parseReviewSnapshot,
  REVIEW_SNAPSHOT_SCHEMA,
  REVIEW_TIMEOUT_MS,
  REVIEW_WAKE_FILE,
  reviewArgv,
  reviewFileName,
} = await import("../core/src/review.ts");
const {
  BEAT_MS,
  BOARD_MAX_BYTES,
  BOARD_SCHEMA,
  BOARDS_DIR,
  boardFileName,
  boardRow,
  buildOf,
  IDLE_EXIT_MS,
  isRefresherToken,
  LEASE_DEAD_MS,
  LEASE_FILE,
  laterBuild,
  MANIFEST_PATH,
  parseHead,
  parseSessionEntry,
  parseSnapshot,
  parseWake,
  RENEW_MS,
  SESSION_LIVE_MS,
  SESSIONS_DIR,
  SNAPSHOT_FILE,
  SNAPSHOT_SCHEMA,
  snapshotFileName,
  snapshotLive,
  storeReads,
  storeSnapshotOf,
  WAKE_DIR,
  WAKE_POLL_MS,
} = await import("../core/src/snapshot.ts");
const { parseStoreInventory, STORE_INVENTORY_FILE } = await import("../core/src/views/band.ts");

const COUNT_TIMEOUT_MS = 8_000;
/**
 * The head read gets longer than a count. While the head has not moved it is the only read a store
 * needs, so on a slow server its answer keeps the counts and the board current; one cut short
 * instead fails the board, makes every pane over the store read bd itself, and has every count
 * read again.
 */
const HEAD_TIMEOUT_MS = 20_000;
/** A board read lists every open issue: more time and room than a count. */
const BOARD_TIMEOUT_MS = 30_000;
const DONE_REFRESH_MS = 600_000;
/**
 * Every read of a beat, and of a wake, ends within this of its start, and the snapshot is written
 * then with what answered. Beats start BEAT_MS apart, so two snapshots are at most 88 s apart:
 * within T-1B.4's 90, however many stores there are and however slowly they answer.
 */
const CYCLE_MS = 28_000;
/** How many stores a beat reads at once. */
const CONCURRENT_STORES = 4;
/** The error of a read the cycle's deadline cut short, or never started. */
const UNREAD = "not read before the beat's deadline";
const BOARD_BUFFER = 256 * 1024 * 1024;
/** A registry file this old names a session long gone; the holder removes it. */
const REGISTRY_KEEP_MS = 86_400_000;
/**
 * Every store's head and working root, shared with the ai-harness notifier under the home
 * directory (ADR 0016); `fresh_ms` in the file bounds how old an entry may be and still be used.
 */
const CHANGE_KEYS_FILE = ".beads/shared-server/change-keys.json";
const CHANGE_KEYS_SCHEMA = 1;
/** A Dolt database name a change-key read may name, as `headsArgv` in core allows. */
const DATABASE_NAME = /^[A-Za-z0-9_][A-Za-z0-9_-]*$/;

const NUMBER_FLAGS = [
  "beat-ms",
  "renew-ms",
  "stale-ms",
  "idle-ms",
  "wake-ms",
  "pause-ms",
  "cycle-ms",
  "done-ms",
];

/** The command and its `--name value` options; the timings exist so tests can run in seconds. */
function parseArgs(argv) {
  const [command, ...rest] = argv;
  const options = {};
  for (let i = 0; i < rest.length; i += 2) {
    const flag = rest[i];
    const value = rest[i + 1];
    if (flag === undefined || !flag.startsWith("--") || value === undefined) {
      throw new Error(`expected --name value pairs, got ${JSON.stringify(rest.slice(i))}`);
    }
    options[flag.slice(2)] = value;
  }
  for (const name of ["state-dir", "home", "token"]) {
    if (typeof options[name] !== "string" || options[name] === "") {
      throw new Error(`--${name} is required`);
    }
  }
  if (!options["state-dir"].startsWith("/")) throw new Error("--state-dir must be absolute");
  if (options.config !== undefined && !options.config.startsWith("/")) {
    throw new Error("--config must be absolute");
  }
  if (!isRefresherToken(options.token)) {
    throw new Error("--token must be 8 to 64 letters, digits, _ or -");
  }
  for (const name of NUMBER_FLAGS) {
    if (options[name] !== undefined) {
      const ms = Number(options[name]);
      if (!Number.isInteger(ms) || ms < 10) throw new Error(`--${name} must be a whole number`);
      options[name] = ms;
    }
  }
  return { command, options };
}

const readText = (path) => {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
};

/** Writes `text` to `path` whole: a reader sees the old file or the new one, never a part. */
function writeWhole(path, text, token) {
  const temp = `${path}.${token}.${process.pid}.tmp`;
  writeFileSync(temp, text);
  renameSync(temp, path);
}

/** A lease record's length: every renewal overwrites the same bytes in place, never truncating. */
const LEASE_RECORD_BYTES = 192;

const inodeOf = (path) => {
  try {
    const { dev, ino } = statSync(path);
    return `${dev}:${ino}`;
  } catch {
    return undefined;
  }
};

/**
 * The lease a refresher holds in the state directory. Each refresher keeps its own file,
 * `lease-<token>.json` (`{ token, pid, beatAt, version }`), and renews only that file, in place. The shared
 * `lease.json` is a hard link to the holder's file, so it reads the holder's heartbeat, and a
 * refresher holds the lease while `lease.json` is its own file's inode. No refresher ever writes
 * through `lease.json`, so one that stalls after a check and then renews writes only to its own
 * file, which an ousted refresher no longer has linked.
 *
 * The shared name only changes by a rename that moves it aside, which one refresher at a time
 * can do: a taker moves aside a holder it found stale (and puts back, by a link that fails when
 * the name is taken, any newer one it moved instead), then links its own file in, which fails
 * when another linked first. A refresher that stops moves the name aside the same way and drops
 * it only when it is its own file.
 */
class FileLease {
  constructor(dir, token, staleMs, build) {
    this.dir = dir;
    this.path = join(dir, LEASE_FILE);
    this.own = join(dir, `lease-${token}.json`);
    this.token = token;
    this.staleMs = staleMs;
    this.build = build;
  }

  /** The holder `lease.json` names: its record and inode, `garbled` when unreadable. */
  read() {
    const inode = inodeOf(this.path);
    if (inode === undefined) return undefined;
    const text = readText(this.path);
    try {
      const value = JSON.parse(text ?? "");
      return typeof value?.token === "string" && Number.isFinite(value?.beatAt)
        ? { ...value, inode }
        : { garbled: true, inode };
    } catch {
      return { garbled: true, inode };
    }
  }

  holds() {
    const own = inodeOf(this.own);
    return own !== undefined && inodeOf(this.path) === own;
  }

  record(now) {
    const version = this.build === undefined ? {} : { version: this.build };
    const text = JSON.stringify({ token: this.token, pid: process.pid, beatAt: now, ...version });
    return `${text.padEnd(LEASE_RECORD_BYTES - 1, " ")}\n`;
  }

  /** Overwrites the own file's record in place: the inode `lease.json` links to stays the same. */
  writeOwn(now, flags) {
    const fd = openSync(this.own, flags);
    try {
      writeSync(fd, this.record(now), 0);
    } finally {
      closeSync(fd);
    }
  }

  /**
   * Moves `lease.json` aside and returns the moved file's inode, or undefined when there was
   * none to move. The rename is atomic, so two refreshers never move the same file.
   */
  moveAside(kind) {
    const aside = `${this.path}.${kind}.${this.token}`;
    try {
      renameSync(this.path, aside);
    } catch (error) {
      if (error?.code === "ENOENT") return undefined;
      throw error;
    }
    return { aside, inode: inodeOf(aside) };
  }

  /** Puts a moved-aside lease back unless the name is taken again, then drops the aside name. */
  putBack(aside) {
    try {
      linkSync(aside, this.path);
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
    }
    unlinkSync(aside);
  }

  acquire(now) {
    this.writeOwn(now, "w");
    for (let attempt = 0; attempt < 3; attempt++) {
      const held = this.read();
      if (held !== undefined && held.inode === inodeOf(this.own)) return true;
      if (
        held !== undefined &&
        held.garbled !== true &&
        now - held.beatAt <= this.staleMs &&
        !laterBuild(this.build, typeof held.version === "string" ? held.version : undefined)
      ) {
        break;
      }
      if (held !== undefined) {
        const moved = this.moveAside("stale");
        if (moved === undefined) continue;
        if (moved.inode !== held.inode) {
          this.putBack(moved.aside);
          continue;
        }
        unlinkSync(moved.aside);
      }
      try {
        linkSync(this.own, this.path);
      } catch (error) {
        if (error?.code !== "EEXIST") throw error;
        continue;
      }
      if (this.holds()) {
        this.dropStale(now);
        return true;
      }
    }
    unlinkSync(this.own);
    return false;
  }

  /** Removes other refreshers' own files that no lease names and no renewal keeps fresh. */
  dropStale(now) {
    for (const name of readdirSync(this.dir)) {
      if (!/^lease-.+\.json$/.test(name) || join(this.dir, name) === this.own) continue;
      const path = join(this.dir, name);
      try {
        const { nlink } = statSync(path);
        const beatAt = JSON.parse(readText(path) ?? "").beatAt;
        if (nlink === 1 && !(now - beatAt <= this.staleMs)) unlinkSync(path);
      } catch {
        // gone already, or being written: left for the next holder
      }
    }
  }

  /**
   * Renews the heartbeat in the own file; false, writing nothing, when the lease is not held. A
   * refresher ousted after the check writes only its own file, which no lease names any more.
   */
  renew(now) {
    if (!this.holds()) return false;
    try {
      this.writeOwn(now, "r+");
    } catch {
      return false;
    }
    return true;
  }

  /** Gives the lease up: removes `lease.json` only when it is this refresher's own file. */
  release() {
    const moved = this.moveAside("release");
    if (moved !== undefined) {
      if (moved.inode === inodeOf(this.own)) unlinkSync(moved.aside);
      else this.putBack(moved.aside);
    }
    try {
      unlinkSync(this.own);
    } catch {
      // already removed by a newer holder
    }
  }
}

/**
 * One bd call in the store's directory, given at most `timeout` and never past `deadline`. A call
 * the deadline cuts short, or leaves no time to start, answers `unread`.
 */
function count(store, argv, deadline, timeout = COUNT_TIMEOUT_MS, maxBuffer = 4 * 1024 * 1024) {
  const left = deadline - Date.now();
  if (left <= 0) return Promise.resolve({ ok: false, error: UNREAD, unread: true });
  const cut = left < timeout;
  return new Promise((resolve) => {
    execFile(
      argv[0],
      argv.slice(1),
      {
        cwd: store.path,
        timeout: Math.min(timeout, left),
        maxBuffer,
        env: { ...process.env, NO_COLOR: "1" },
      },
      (error, stdout, stderr) => {
        if (error === null) {
          resolve({ ok: true, stdout });
          return;
        }
        if (cut && error.killed === true) {
          resolve({ ok: false, error: UNREAD, unread: true });
          return;
        }
        const why = `${stderr}`.trim().split("\n")[0] || `${stdout}`.trim().split("\n")[0] || "";
        const exit =
          typeof error.code === "number" ? `exit ${error.code}` : "timed out or could not start";
        resolve({ ok: false, error: why === "" ? exit : `${exit}, ${why}` });
      },
    );
  });
}

const isRecord = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
const hash = (value) => typeof value === "string" && value !== "";

/** The shared file's bound and well-formed entries; none when it is missing or unreadable. */
function readChangeKeys(home) {
  let json;
  try {
    json = JSON.parse(readText(join(home, CHANGE_KEYS_FILE)) ?? "");
  } catch {
    return { stores: {} };
  }
  if (!isRecord(json) || json.schema !== CHANGE_KEYS_SCHEMA || !isRecord(json.stores)) {
    return { stores: {} };
  }
  const stores = {};
  for (const [name, entry] of Object.entries(json.stores)) {
    if (isRecord(entry) && hash(entry.head) && hash(entry.working) && Number.isInteger(entry.at)) {
      stores[name] = { head: entry.head, working: entry.working, at: entry.at };
    }
  }
  const freshMs = Number.isFinite(json.fresh_ms) && json.fresh_ms > 0 ? json.fresh_ms : undefined;
  return { freshMs, stores };
}

/**
 * Merges `entries` into the shared file, keeping the newer read of each store and its bound; false
 * when it cannot be written, which only costs the next reader its own key read.
 */
function writeChangeKeys(home, entries, token) {
  const path = join(home, CHANGE_KEYS_FILE);
  const known = readChangeKeys(home);
  const stores = { ...known.stores };
  for (const [name, entry] of Object.entries(entries)) {
    if (stores[name] === undefined || stores[name].at <= entry.at) stores[name] = entry;
  }
  const bound = known.freshMs === undefined ? {} : { fresh_ms: known.freshMs };
  try {
    mkdirSync(dirname(path), { recursive: true });
    writeWhole(
      path,
      `${JSON.stringify({ schema: CHANGE_KEYS_SCHEMA, ...bound, stores })}\n`,
      token,
    );
    return true;
  } catch {
    return false;
  }
}

/** Every named database's head and working root in one read-only statement. */
const changeKeysArgv = (databases) => [
  "bd",
  "--readonly",
  "sql",
  `SELECT ${databases.map((name, i) => `@@\`${name}_head\` AS h${i}, @@\`${name}_working\` AS w${i}`).join(", ")}`,
  "--json",
];

/** The keys a change-key read printed, one per database in its order, or undefined. */
function parseChangeKeys(text, count) {
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    return undefined;
  }
  const row = Array.isArray(json) && json.length === 1 ? json[0] : undefined;
  if (!isRecord(row)) return undefined;
  const keys = [];
  for (let i = 0; i < count; i++) {
    if (!hash(row[`h${i}`]) || !hash(row[`w${i}`])) return undefined;
    keys.push({ head: row[`h${i}`], working: row[`w${i}`] });
  }
  return keys;
}

/**
 * The head of every store with a prefix, by prefix, as `readHead` gives it (ADR 0016): from the
 * shared file while its entry is fresh, else from one key read for all the rest, which is then
 * written to the file. A store missing from the result reads its own head.
 */
async function sharedHeads(home, stores, deadline, token) {
  const heads = new Map();
  const known = readChangeKeys(home);
  const now = Date.now();
  const missing = [];
  for (const store of stores) {
    const name = store.prefix;
    if (name === undefined || !DATABASE_NAME.test(name) || heads.has(name)) continue;
    if (missing.some((one) => one.prefix === name)) continue;
    const entry = known.stores[name];
    const age = entry === undefined ? undefined : now - entry.at;
    if (known.freshMs !== undefined && age !== undefined && age >= 0 && age <= known.freshMs) {
      heads.set(name, { at: entry.at, ran: { ok: true, stdout: "" }, commit: entry.head });
    } else {
      missing.push(store);
    }
  }
  if (missing.length === 0) return heads;
  const at = Date.now();
  const names = missing.map((store) => store.prefix);
  const ran = await count(missing[0], changeKeysArgv(names), deadline, HEAD_TIMEOUT_MS);
  const keys = ran.ok ? parseChangeKeys(ran.stdout, names.length) : undefined;
  if (keys === undefined) return heads;
  const entries = {};
  names.forEach((name, i) => {
    entries[name] = { ...keys[i], at };
    heads.set(name, { at, ran: { ok: true, stdout: "" }, commit: keys[i].head });
  });
  writeChangeKeys(home, entries, token);
  return heads;
}

async function readHead(store, deadline) {
  const at = Date.now();
  const ran = await count(store, headArgv(), deadline, HEAD_TIMEOUT_MS);
  return { at, ran, commit: ran.ok ? parseHead(ran.stdout) : undefined };
}

/**
 * One store's counts by owner for every done window asked for, by `deadline`: a store with a read
 * left unanswered then is marked unread. While `head` is the commit `known` was counted at, the
 * status counts are kept and only `readAt` moves; the done windows are counted again once
 * `doneMs` has passed since they were or the windows asked for changed. Without a head, every
 * count is read. Undefined once `holds` fails.
 */
async function countStore(store, windows, holds, deadline, head, known, doneMs) {
  const doneAt = Date.now();
  const reads = storeReads(windows, doneAt);
  const doneReads = reads.filter((read) => read.key.startsWith("done:"));
  const spans = doneReads.map((read) => read.key.slice("done:".length));
  const named = { name: store.name, path: store.path };
  const run = async (list) => {
    const answers = [];
    for (const read of list) {
      if (!holds()) return undefined;
      answers.push({ key: read.key, ...(await count(store, read.argv, deadline)) });
    }
    return answers;
  };
  const kept =
    head.commit !== undefined && known?.value.ok === true && known.head === head.commit
      ? known
      : undefined;
  if (kept === undefined) {
    const answers = await run(reads);
    if (answers === undefined) return undefined;
    return { value: storeSnapshotOf(named, answers, Date.now()), head: head.commit, doneAt };
  }
  const due =
    head.at - kept.doneAt >= doneMs || spans.some((span) => kept.value.done[span] === undefined);
  if (!due) {
    const done = Object.fromEntries(spans.map((span) => [span, kept.value.done[span]]));
    return { ...kept, value: { ...kept.value, done, readAt: head.at } };
  }
  const answers = await run(doneReads);
  if (answers === undefined) return undefined;
  const recounted = storeSnapshotOf(named, answers, head.at);
  if (!recounted.ok) return { value: recounted, head: undefined, doneAt };
  return {
    value: { ...recounted, statuses: kept.value.statuses },
    head: head.commit,
    doneAt,
  };
}

/** Runs `tasks` at most `limit` at a time; false, starting no more, once one answers false. */
async function inTurn(tasks, limit) {
  let next = 0;
  let ok = true;
  const worker = async () => {
    while (ok && next < tasks.length) {
      const task = tasks[next++];
      if (!(await task())) ok = false;
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker));
  return ok;
}

const parseJson = (text) => {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false };
  }
};

/**
 * The rows a board draws, read from `store` by `deadline`: `bd statuses`, the open issues and the
 * newest closed page, cut to the drawn fields. Every path to one database draws the same rows, so
 * a beat reads them once per database and head (AIH-164ica). `unread` when the deadline cut a read
 * short, `error` naming the read that failed.
 */
async function readBoardRows(store, deadline) {
  const [openArgv, closedArgv] = boardReadArgvs();
  const parts = [];
  for (const argv of [statusesArgv(), openArgv, closedArgv]) {
    const ran = await count(store, argv, deadline, BOARD_TIMEOUT_MS, BOARD_BUFFER);
    if (ran.unread === true) return { unread: true };
    if (!ran.ok) return { error: `${argv.slice(0, 2).join(" ")} failed (${ran.error})` };
    const json = parseJson(ran.stdout);
    if (!json.ok) return { error: `${argv.slice(0, 2).join(" ")} did not answer JSON` };
    parts.push(json.value);
  }
  const [statuses, open, closed] = parts;
  if (!Array.isArray(open) || !Array.isArray(closed)) return { error: "bd list answered no list" };
  const issues = [...open, ...closed].map(boardRow).filter((row) => row !== undefined);
  return { statuses, issues, readAt: Date.now() };
}

/**
 * One store's board snapshot (T-1B.4, D-29), in this refresher's own `boards/<token>/`. The
 * store's Dolt head is read first: when it is the head `known` was read at and the file is there,
 * nothing else is read and only `checkedAt` moves; `inherited` is the file the last refresher
 * wrote at that head, linked in rather than read again. Otherwise `bd statuses`, the open issues
 * and the most recent closed page are read, cut to the fields the board draws and written whole,
 * unless the file would pass BOARD_MAX_BYTES, which the entry names instead. `writable` is the
 * lease check, made just before the write; undefined means it failed and nothing was written. A
 * read the cycle's `deadline` cuts short keeps `known` as it was, its `checkedAt` unmoved.
 */
async function readBoard(
  store,
  known,
  dir,
  token,
  writable,
  inherited,
  deadline,
  shared,
  readRows = () => readBoardRows(store, deadline),
) {
  const { at: checkedAt, ran: head, commit } = shared ?? (await readHead(store, deadline));
  const failed = (error, handed = {}) => ({
    path: store.path,
    ok: false,
    checkedAt,
    error,
    ...handed,
  });
  if (head.unread === true) return known ?? failed(UNREAD);
  if (!head.ok) return failed(`bd vc status failed (${head.error})`);
  if (commit === undefined) return failed("bd vc status named no commit");
  const file = boardFileName(store.path);
  const path = join(dir, BOARDS_DIR, token, file);
  if (known?.ok === true && known.head === commit) {
    if (existsSync(path)) return { ...known, checkedAt };
    if (inherited !== undefined && existsSync(inherited)) {
      if (!writable()) return undefined;
      try {
        linkSync(inherited, path);
        return { ...known, checkedAt };
      } catch {
        // gone meanwhile: read the store as for a moved head
      }
    }
  }
  const rows = await readRows(commit);
  if (rows.unread === true) return known ?? failed(UNREAD);
  if (rows.error !== undefined) return failed(rows.error);
  const { statuses, issues, readAt } = rows;
  const text = `${JSON.stringify({ schema: BOARD_SCHEMA, path: store.path, name: store.name, head: commit, readAt, statuses, issues })}\n`;
  const bytes = Buffer.byteLength(text);
  if (bytes > BOARD_MAX_BYTES) {
    const mib = (bytes / 1_048_576).toFixed(1);
    return failed(
      `its board snapshot would be ${mib} MiB, past the 4 MiB a session can read; the pane reads this store itself`,
      { paneReads: true },
    );
  }
  if (!writable()) return undefined;
  writeWhole(path, text, token);
  return { path: store.path, ok: true, file, head: commit, readAt, checkedAt: readAt, bytes };
}

/**
 * One run of the held store's command in `cwd`, by `deadline`: its stdout whatever its exit, since
 * the review verb prints its payload and exits 1 when one routed store could not be read, and its
 * exit and the first line of its stderr. `error` is set when it did not run to an exit.
 */
function runHeld(argv, cwd, deadline) {
  const left = deadline - Date.now();
  if (left <= 0) return Promise.resolve({ error: UNREAD });
  return new Promise((resolve) => {
    execFile(
      argv[0],
      argv.slice(1),
      {
        cwd,
        timeout: Math.min(REVIEW_TIMEOUT_MS, left),
        maxBuffer: BOARD_BUFFER,
        env: { ...process.env, NO_COLOR: "1" },
      },
      (error, stdout, stderr) => {
        const why = `${stderr}`.trim().split("\n")[0] ?? "";
        if (error !== null && typeof error.code !== "number") {
          resolve({ error: `timed out or could not start${why === "" ? "" : `, ${why}`}` });
          return;
        }
        resolve({ code: error === null ? 0 : error.code, stdout: `${stdout}`, why });
      },
    );
  });
}

const sameTasks = (a, b) => a.length === b.length && a.every((task, i) => task === b[i]);

/**
 * Each store's join for `items` (T-2C.5): the issues their tasks name, read with joinArgvs when
 * the store's Dolt head moved or the tasks asked of it changed since `joins` was read, else kept.
 * A store whose head or rows cannot be read keeps its last join. Undefined once `holds` fails.
 */
async function joinReview(items, joins, stores, holds, deadline) {
  const known = new Map(joins.map((join) => [join.path, join]));
  const plan = [...joinPlan(items, stores).values()];
  const out = [];
  const reads = plan.map(({ store, tasks }) => async () => {
    const held = known.get(store.path);
    const keep = () => {
      if (held !== undefined) out.push(held);
      return holds();
    };
    if (!holds()) return false;
    const head = await count(store, headArgv(), deadline);
    const commit = head.ok ? parseHead(head.stdout) : undefined;
    if (commit === undefined) return keep();
    if (held !== undefined && held.head === commit && sameTasks(held.tasks, tasks)) return keep();
    const rows = [];
    for (const argv of joinArgvs(tasks)) {
      const ran = await count(store, argv, deadline, BOARD_TIMEOUT_MS, BOARD_BUFFER);
      const json = ran.ok ? parseJson(ran.stdout) : { ok: false };
      if (!json.ok || !Array.isArray(json.value)) return keep();
      rows.push(...json.value);
    }
    const issues = [...new Set(issuesByTask(rows, store.path).values())];
    out.push({ path: store.path, head: commit, tasks, issues });
    return holds();
  });
  if (!(await inTurn(reads, CONCURRENT_STORES))) return undefined;
  return out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/** A synchronous stall of `ms`: the event loop, and so every timer, waits with it. */
const stall = (ms) => {
  if (ms > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
};

/**
 * Removes the snapshots of other refreshers' tokens once they are older than `staleMs`: a
 * `counts-<token>.json` whose heartbeat is that old, and a `boards/<token>/` directory with no
 * fresh counts of its token and no file added within `staleMs`. `isHolder` is checked before
 * each removal; a session never reads them, since no lease names their tokens.
 */
function dropOtherTokens(dir, token, now, staleMs, isHolder) {
  const old = (path) => {
    try {
      return now - statSync(path).mtimeMs > staleMs;
    } catch {
      return false;
    }
  };
  const fresh = new Set([token]);
  for (const name of readdirSync(dir)) {
    const match = /^counts-(.+)\.json$/.exec(name);
    if (match === null || match[1] === token) continue;
    const parsed = parseSnapshot(readText(join(dir, name)) ?? "");
    const beatAt = parsed.ok ? parsed.value.beatAt : undefined;
    const stale = beatAt === undefined ? old(join(dir, name)) : now - beatAt > staleMs;
    if (!stale) {
      fresh.add(match[1]);
      continue;
    }
    if (!isHolder()) return;
    try {
      unlinkSync(join(dir, name));
    } catch {
      // another holder removed it first
    }
  }
  for (const name of readdirSync(dir)) {
    const match = /^review-(.+)\.json$/.exec(name);
    if (match === null || fresh.has(match[1]) || !old(join(dir, name))) continue;
    if (!isHolder()) return;
    try {
      unlinkSync(join(dir, name));
    } catch {
      // another holder removed it first
    }
  }
  const boardsDir = join(dir, BOARDS_DIR);
  for (const name of readdirSync(boardsDir)) {
    const path = join(boardsDir, name);
    if (fresh.has(name) || !old(path)) continue;
    if (!isHolder()) return;
    try {
      if (statSync(path).isDirectory()) {
        for (const file of readdirSync(path)) unlinkSync(join(path, file));
        rmdirSync(path);
      } else {
        unlinkSync(path);
      }
    } catch {
      // being written, or removed by another holder: left for the next pass
    }
  }
}

/**
 * Writes the last published snapshot's counts as this refresher's own, when that snapshot is live:
 * its stores and heartbeat as they were, with no boards (their files are the last refresher's).
 * True when it wrote.
 */
function seed(snapshotPath, ownPath, token, now) {
  const previous = parseSnapshot(readText(snapshotPath) ?? "");
  if (!previous.ok || !snapshotLive(previous.value, now)) return false;
  const { beatAt, stores } = previous.value;
  const text = `${JSON.stringify({ schema: SNAPSHOT_SCHEMA, token, pid: process.pid, beatAt, stores })}\n`;
  writeWhole(ownPath, text, token);
  return true;
}

/** Keeps `value` for `path` unless the map holds one whose reads began later. */
function keepNewer(map, path, value, startedAt, extra = {}) {
  const held = map.get(path);
  if (held === undefined || held.startedAt <= startedAt) {
    map.set(path, { ...extra, value, startedAt });
  }
}

/** The sessions registered in the last SESSION_LIVE_MS; older files past a day are removed. */
function liveSessions(dir, now, isHolder) {
  const sessionsDir = join(dir, SESSIONS_DIR);
  let names = [];
  try {
    names = readdirSync(sessionsDir).filter((name) => name.endsWith(".json"));
  } catch {
    return [];
  }
  const live = [];
  for (const name of names) {
    const path = join(sessionsDir, name);
    const entry = parseSessionEntry(readText(path) ?? "");
    if (entry === undefined) continue;
    if (now - entry.seenAt <= SESSION_LIVE_MS) live.push(entry);
    else if (now - entry.seenAt > REGISTRY_KEEP_MS && isHolder()) {
      try {
        unlinkSync(path);
      } catch {
        // another holder removed it first
      }
    }
  }
  return live;
}

/** A directory with its symlinks resolved; the path as given when it cannot be resolved. */
const realOf = (path) => {
  try {
    return realpathSync(path);
  } catch {
    return path.replace(/\/+$/, "");
  }
};

/**
 * Whether two stores are one database: the same prefix, the database's name on the shared
 * server, or, where either names none, the same directory once symlinks are resolved. A linked
 * worktree has its own `.beads` directory and its main tree's prefix.
 */
const sameDatabase = (a, b) =>
  a.prefix !== undefined && b.prefix !== undefined
    ? a.prefix === b.prefix
    : realOf(a.path) === realOf(b.path);

/**
 * Every inventory store, then each store a live session reads whose database neither the
 * inventory nor an earlier session store holds: each database is counted once, by whichever
 * path a session reaches it.
 */
function storesToRead(home, sessions) {
  const inventory = parseStoreInventory(readText(join(home, STORE_INVENTORY_FILE)) ?? "");
  const stores = inventory.ok
    ? inventory.value.map(({ name, path, prefix }) => withPrefix({ name, path }, prefix))
    : [];
  for (const session of sessions) {
    for (const store of session.stores) {
      if (!stores.some((known) => sameDatabase(known, store))) stores.push(store);
    }
  }
  return stores;
}

const withPrefix = (store, prefix) => (prefix === undefined ? store : { ...store, prefix });

/**
 * One beat's reads shared by every path to one database (AIH-164ica): the first path to ask for
 * a read starts it, and each later path to that database, as `sameDatabase` tells them apart,
 * waits on the same answer instead of running bd again.
 */
function sharedReads() {
  const started = new Map();
  return (kind, store, read) => {
    const key = `${kind} ${store.prefix === undefined ? `path ${realOf(store.path)}` : `prefix ${store.prefix}`}`;
    if (!started.has(key)) started.set(key, read());
    return started.get(key);
  };
}

async function run(options) {
  const dir = options["state-dir"];
  const token = options.token;
  const beatMs = options["beat-ms"] ?? BEAT_MS;
  const renewMs = options["renew-ms"] ?? RENEW_MS;
  const idleMs = options["idle-ms"] ?? IDLE_EXIT_MS;
  mkdirSync(dir, { recursive: true });
  const build = buildOf(
    readText(join(dirname(fileURLToPath(import.meta.url)), "..", MANIFEST_PATH)),
  );
  const lease = new FileLease(dir, token, options["stale-ms"] ?? LEASE_DEAD_MS, build);
  const snapshotPath = join(dir, SNAPSHOT_FILE);
  const ownPath = join(dir, snapshotFileName(token));
  const seeded = seed(snapshotPath, ownPath, token, Date.now());
  if (!lease.acquire(Date.now())) {
    if (seeded) unlinkSync(ownPath);
    return;
  }
  if (seeded && !existsSync(ownPath)) seed(snapshotPath, ownPath, token, Date.now());

  const pauseMs = options["pause-ms"] ?? 0;
  const cycleMs = options["cycle-ms"] ?? CYCLE_MS;
  const doneMs = options["done-ms"] ?? DONE_REFRESH_MS;
  const staleMs = options["stale-ms"] ?? LEASE_DEAD_MS;
  const wakeDir = join(dir, WAKE_DIR);
  mkdirSync(join(dir, BOARDS_DIR, token), { recursive: true });
  mkdirSync(wakeDir, { recursive: true });
  let lastSeen = Date.now();
  let last = { schema: SNAPSHOT_SCHEMA, token, pid: process.pid, beatAt: lastSeen, stores: [] };
  let beatTimer;
  let renewTimer;
  let wakeTimer;
  let stopped = false;
  const counts = new Map();
  const boards = new Map();
  const previous = parseSnapshot(readText(snapshotPath) ?? "");
  const inherited = new Map();
  for (const entry of previous.ok ? (previous.value.boards ?? []) : []) {
    boards.set(entry.path, { value: entry, startedAt: 0 });
    if (entry.ok && isRefresherToken(previous.value.token) && previous.value.token !== token) {
      inherited.set(entry.path, join(dir, BOARDS_DIR, previous.value.token, entry.file));
    }
  }
  const reviewPath = join(dir, reviewFileName(token));
  let review;
  if (previous.ok && isRefresherToken(previous.value.token) && previous.value.token !== token) {
    const old = parseReviewSnapshot(
      readText(join(dir, reviewFileName(previous.value.token))) ?? "",
    );
    if (old.ok && old.value.error === undefined) review = old.value;
  }
  const boardOf = (store, deadline, head, once = sharedReads()) =>
    readBoard(
      store,
      boards.get(store.path)?.value,
      dir,
      token,
      writable,
      inherited.get(store.path),
      deadline,
      head,
      (commit) => once(`rows ${commit}`, store, () => readBoardRows(store, deadline)),
    );
  let storeList = [];
  let boardList = [];
  let windows = [];
  let liveIds = [];

  const quit = () => {
    stopped = true;
    clearTimeout(beatTimer);
    clearInterval(renewTimer);
    clearInterval(wakeTimer);
  };
  const holds = () => !stopped && lease.holds();
  /** The lease check before a write; `pause-ms` stalls between it and the write. */
  const writable = () => {
    if (!holds()) return false;
    stall(pauseMs);
    return true;
  };
  /**
   * Writes the snapshot from the newest reads into this refresher's own file, then, checking the
   * lease again, replaces `counts.json`; false once the lease is not held.
   */
  const publish = () => {
    if (!writable()) return false;
    const values = (map, list) =>
      list.flatMap((store) => {
        const held = map.get(store.path);
        return held === undefined ? [] : [held.value];
      });
    last = {
      schema: SNAPSHOT_SCHEMA,
      token,
      pid: process.pid,
      beatAt: Date.now(),
      stores: values(counts, storeList),
      boards: values(boards, boardList),
      sessions: liveIds,
    };
    const text = `${JSON.stringify(last)}\n`;
    writeWhole(ownPath, text, token);
    if (!holds()) return false;
    writeWhole(snapshotPath, text, token);
    dropOtherTokens(dir, token, Date.now(), staleMs, holds);
    return true;
  };
  /**
   * Reads one store's counts, and its board when a pane reads it, from `shared` (the beat's head
   * for it from the change-key file) when given, else from the beat's one head read of its
   * database; false once the lease is lost.
   */
  const readStore = async (store, withBoard, deadline, shared, once = sharedReads()) => {
    const startedAt = Date.now();
    if (!holds()) return false;
    const head = shared ?? (await once("head", store, () => readHead(store, deadline)));
    const known = counts.get(store.path);
    const counted = await countStore(store, windows, holds, deadline, head, known, doneMs);
    if (counted === undefined) return false;
    const { value, ...gate } = counted;
    keepNewer(counts, store.path, value, startedAt, gate);
    if (!withBoard) return holds();
    if (!holds()) return false;
    const entry = await boardOf(store, deadline, head, once);
    if (entry === undefined) return false;
    keepNewer(boards, store.path, entry, startedAt);
    return holds();
  };
  /**
   * The review beat (D-37, T-2C.5): `[review] command` read from the user's file at each beat;
   * unset, the review snapshot is removed and nothing runs. Set, the verb runs with the last
   * fingerprint, and its items, or the last ones with `unchanged`, are joined to their issues and
   * written whole to `review-<token>.json`. A run that fails keeps the last items and names why.
   * False once the lease is lost.
   */
  const readReview = async (deadline) => {
    const command =
      options.config === undefined ? undefined : resolveReview(readText(options.config)).command;
    if (command === undefined) {
      review = undefined;
      if (existsSync(reviewPath) && writable()) unlinkSync(reviewPath);
      return holds();
    }
    const checkedAt = Date.now();
    const known = review?.fingerprint === "" ? undefined : review?.fingerprint;
    const ran = await runHeld(reviewArgv(command, known), options.home, deadline);
    if (!holds()) return false;
    const parsed = ran.stdout === undefined ? undefined : parseReviewOutput(ran.stdout);
    const exited = ran.code === 0 || ran.code === undefined ? "" : `exited ${ran.code}`;
    let next;
    if (parsed?.ok === true && parsed.value.unchanged && review !== undefined) {
      const { error: _cleared, ...kept } = review;
      next = { ...kept, checkedAt };
    } else if (parsed?.ok === true && !parsed.value.unchanged) {
      const { fingerprint, host, pair, scope, pairNote, items } = parsed.value;
      next = { fingerprint, host, pair, scope, items, readAt: checkedAt, checkedAt };
      next.joins = review?.joins ?? [];
      if (pairNote !== undefined) next.pairNote = pairNote;
      if (exited !== "") {
        next.error = `the review command ${exited}${ran.why === "" ? "" : `: ${ran.why}`}`;
      }
    } else {
      const why =
        ran.error ??
        [exited, parsed?.ok === false ? parsed.error : "", ran.why].filter((one) => one).join(", ");
      next = {
        ...(review ?? { fingerprint: "", host: "", pair: [], scope: "pair", items: [], readAt: 0 }),
        checkedAt,
        error: `the review command did not answer: ${why || "it printed nothing"}`,
      };
    }
    const joins = await joinReview(next.items, next.joins ?? [], storeList, holds, deadline);
    if (joins === undefined) return false;
    next.joins = joins;
    next.items = joinItems(next.items, joins);
    if (!writable()) return false;
    const text = `${JSON.stringify({ ...next, schema: REVIEW_SNAPSHOT_SCHEMA, token })}\n`;
    writeWhole(reviewPath, text, token);
    review = next;
    return holds();
  };
  let reviewQueue = Promise.resolve(true);
  const queueReview = (deadline) => {
    reviewQueue = reviewQueue.then((held) => held && readReview(deadline));
    return reviewQueue;
  };
  const stop = () => {
    if (stopped) return;
    quit();
    if (lease.holds()) {
      const text = `${JSON.stringify({ ...last, stoppedAt: Date.now() })}\n`;
      writeWhole(ownPath, text, token);
      if (lease.holds()) writeWhole(snapshotPath, text, token);
      lease.release();
    }
  };
  for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) {
    process.on(signal, () => {
      stop();
      process.exit(0);
    });
  }

  renewTimer = setInterval(() => {
    if (!lease.renew(Date.now())) quit();
  }, renewMs);

  const beat = async () => {
    const began = Date.now();
    if (!holds()) return quit();
    const sessions = liveSessions(dir, began, () => lease.holds());
    lastSeen = Math.max(lastSeen, ...sessions.map((session) => session.seenAt));
    if (began - lastSeen > idleMs) return stop();
    windows = [...new Set(sessions.flatMap((session) => session.windows))];
    storeList = storesToRead(options.home, sessions);
    boardList = unique(sessions.flatMap((session) => session.boards));
    liveIds = [...new Set(sessions.map((session) => session.id))].sort();
    const deadline = began + cycleMs;
    const heads = await sharedHeads(options.home, storeList, deadline, token);
    if (!holds()) return quit();
    const once = sharedReads();
    const reads = storeList.map((store) => () => {
      const withBoard = boardList.some((board) => samePath(board.path, store.path));
      return readStore(store, withBoard, deadline, heads.get(store.prefix), once);
    });
    for (const store of boardList) {
      if (storeList.some((known) => samePath(known.path, store.path))) continue;
      reads.push(async () => {
        if (!holds()) return false;
        const head = await once("head", store, () => readHead(store, deadline));
        const entry = await boardOf(store, deadline, head, once);
        if (entry === undefined) return false;
        keepNewer(boards, store.path, entry, began);
        return true;
      });
    }
    const reviewing = queueReview(deadline);
    if (!(await inTurn(reads, CONCURRENT_STORES))) return quit();
    if (!(await reviewing)) return quit();
    for (const map of [counts, boards]) {
      for (const path of map.keys()) {
        if (![...storeList, ...boardList].some((store) => store.path === path)) map.delete(path);
      }
    }
    if (!publish()) return quit();
    beatTimer = setTimeout(beat, Math.max(0, beatMs - (Date.now() - began)));
  };

  let waking = false;
  const wake = async () => {
    if (waking || stopped) return;
    let names = [];
    try {
      names = readdirSync(wakeDir).filter((name) => name.endsWith(".json"));
    } catch {
      return;
    }
    if (names.length === 0) return;
    if (!holds()) return quit();
    waking = true;
    try {
      const paths = new Set();
      let reviewWoken = false;
      for (const name of names) {
        const path = join(wakeDir, name);
        if (name === REVIEW_WAKE_FILE) {
          reviewWoken = true;
          try {
            unlinkSync(path);
          } catch {
            // replaced meanwhile: read at the next poll
          }
          continue;
        }
        const marker = parseWake(readText(path) ?? "");
        if (!holds()) return quit();
        try {
          unlinkSync(path);
        } catch {
          // a marker another write replaced meanwhile is read at the next poll
        }
        if (marker !== undefined) paths.add(marker.path.replace(/\/+$/, ""));
      }
      const deadline = Date.now() + cycleMs;
      for (const path of paths) {
        const board = boardList.find((known) => samePath(known.path, path));
        const store =
          storeList.find((known) => samePath(known.path, path)) ??
          (board === undefined ? undefined : storeList.find((known) => sameDatabase(known, board)));
        if (store !== undefined) {
          const withBoard = boardList.some((known) => samePath(known.path, store.path));
          if (!(await readStore(store, withBoard, deadline))) return quit();
        }
        if (board !== undefined && (store === undefined || !samePath(store.path, board.path))) {
          const startedAt = Date.now();
          if (!holds()) return quit();
          const entry = await boardOf(board, deadline);
          if (entry === undefined) return quit();
          keepNewer(boards, board.path, entry, startedAt);
        }
      }
      if (reviewWoken && !(await queueReview(deadline))) return quit();
      if (paths.size === 0) return;
      if (!publish()) return quit();
    } finally {
      waking = false;
    }
  };

  await beat();
  if (!stopped) wakeTimer = setInterval(() => void wake(), options["wake-ms"] ?? WAKE_POLL_MS);
}

const samePath = (a, b) => a.replace(/\/+$/, "") === b.replace(/\/+$/, "");
const unique = (stores) => [
  ...new Map(stores.map((store) => [store.path.replace(/\/+$/, ""), store])).values(),
];

function start(options) {
  mkdirSync(options["state-dir"], { recursive: true });
  const self = fileURLToPath(import.meta.url);
  const args = process.argv.slice(3);
  const child = spawn(process.execPath, [self, "run", ...args], {
    cwd: options["state-dir"],
    detached: true,
    stdio: "ignore",
  });
  child.unref();
  process.stdout.write(`${JSON.stringify({ pid: child.pid })}\n`);
}

try {
  const { command, options } = parseArgs(process.argv.slice(2));
  if (command === "start") start(options);
  else if (command === "run") await run(options);
  else throw new Error(`unknown command ${JSON.stringify(command)}; expected start or run`);
} catch (error) {
  process.stderr.write(`beads-ui refresher: ${error instanceof Error ? error.message : error}\n`);
  process.exit(2);
}
