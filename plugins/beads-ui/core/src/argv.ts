import { defaultCloseReason } from "./close-reason.js";
import type { BdArgv } from "./model.js";

function checked(kind: string, value: string): string {
  if (value === "" || value.startsWith("-") || /\s/.test(value)) {
    throw new RangeError(`invalid ${kind} for a bd argument: ${JSON.stringify(value)}`);
  }
  return value;
}

export const issueIdArg = (id: string): string => checked("issue id", id);
export const statusArg = (status: string): string => checked("status", status);

/** Every issue in the store, closed ones too: the Node adapter's list (packages/bd-node). */
export function listArgv(): BdArgv {
  return ["bd", "list", "--json", "--all", "--brief", "--limit", "0"];
}

/** How many closed issues the board reads: one page of the done column (BOARD_PAGE_LIMIT). */
export const CLOSED_PAGE_SIZE = 25;

/**
 * The board's reads (D-29, T-1B.8): every issue not closed, then the most recently closed ones,
 * newest first, up to one page of the done column; never every closed issue.
 */
export function boardReadArgvs(): [open: BdArgv, closed: BdArgv] {
  return [
    ["bd", "list", "--json", "--brief", "--limit", "0"],
    [
      "bd",
      "list",
      "--json",
      "--brief",
      "--status",
      "closed",
      "--sort",
      "closed",
      "--limit",
      String(CLOSED_PAGE_SIZE),
    ],
  ];
}

/**
 * A band count's tasks (D-36): the issues of one stored status, `assignee`'s alone when given,
 * and for the done count those closed after `closedAfter`, as the count's own `bd count` reads.
 */
export function countTasksArgv(
  status: string,
  options: { assignee?: string; closedAfter?: string } = {},
): BdArgv {
  return [
    "bd",
    "list",
    "--json",
    "--brief",
    "--limit",
    "0",
    `--status=${statusArg(status)}`,
    ...(options.assignee === undefined ? [] : [`--assignee=${options.assignee}`]),
    ...(options.closedAfter === undefined ? [] : [`--closed-after=${options.closedAfter}`]),
  ];
}

/**
 * The Timeline's own reads (T-2B.9): every closed issue of each of `types`, one read a type, as
 * bd 1.3 takes one `--type` a call. The board's reads hold the open ones and only the newest
 * closed page, so an epic or milestone closed before that page comes from these.
 */
export function timelineReadArgvs(types: readonly string[]): BdArgv[] {
  return types.map((type) => [
    "bd",
    "list",
    "--json",
    "--brief",
    "--status",
    "closed",
    "--type",
    checked("issue type", type),
    "--limit",
    "0",
  ]);
}

const STAMP = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2}Z)?$/;

function stamp(value: string): string {
  if (!STAMP.test(value)) {
    throw new RangeError(`invalid date for a bd argument: ${JSON.stringify(value)}`);
  }
  return value;
}

/**
 * Analytics' reads (T-3.3): every issue not closed, then every one closed after `closedAfter`
 * (`YYYY-MM-DD` or a UTC RFC 3339 stamp), the window's done issues; never the whole store.
 */
export function analyticsReadArgvs(closedAfter: string): [open: BdArgv, closed: BdArgv] {
  return [
    ["bd", "list", "--json", "--brief", "--limit", "0"],
    [
      "bd",
      "list",
      "--json",
      "--brief",
      "--status",
      "closed",
      `--closed-after=${stamp(closedAfter)}`,
      "--limit",
      "0",
    ],
  ];
}

/** How many closed issues were closed before `closedBefore`, by status (`bd count`). */
export function closedBeforeCountArgv(closedBefore: string): BdArgv {
  return [
    "bd",
    "count",
    "--by-status",
    "--status",
    "closed",
    `--closed-before=${stamp(closedBefore)}`,
    "--json",
  ];
}

/** Every issue carrying `label`, closed ones too: a sprint's members for its burndown (D-5). */
export function labelledArgv(label: string): BdArgv {
  return [
    "bd",
    "list",
    "--json",
    "--brief",
    "--all",
    `--label=${checked("label", label)}`,
    "--limit",
    "0",
  ];
}

/** The store's Dolt head: its commit changes with every write, so it says when to re-read. */
export function headArgv(): BdArgv {
  return ["bd", "vc", "status", "--json"];
}

/** A Dolt database name a heads query may name: letters, digits, `_` and `-`. */
const DATABASE_NAME = /^[A-Za-z0-9_][A-Za-z0-9_-]*$/;

/**
 * Every named database's Dolt head in one query on the server the store bd runs in uses
 * (`@@<db>_head`, D-13 of the web app design), column `h<i>` for `databases[i]`.
 */
export function headsArgv(databases: readonly string[]): BdArgv {
  if (databases.length === 0) throw new RangeError("a heads query names at least one database");
  const columns = databases.map((name, i) => {
    if (!DATABASE_NAME.test(name)) {
      throw new RangeError(`invalid database name for a heads query: ${JSON.stringify(name)}`);
    }
    return `@@\`${name}_head\` AS h${i}`;
  });
  return ["bd", "sql", `SELECT ${columns.join(", ")}`, "--json"];
}

/** The store bd finds from the directory it runs in, or `no_beads_directory`. */
export function whereArgv(): BdArgv {
  return ["bd", "where", "--json"];
}

export function statusesArgv(): BdArgv {
  return ["bd", "statuses", "--json"];
}

export function readyArgv(): BdArgv {
  return ["bd", "ready", "--json", "--brief", "--limit", "0"];
}

export function showArgv(id: string): BdArgv {
  return ["bd", "show", issueIdArg(id), "--json"];
}

export function historyArgv(id: string): BdArgv {
  return ["bd", "history", issueIdArg(id), "--events", "--json"];
}

/** Every comment on an issue, oldest first; `bd show --json` leaves them out. */
export function commentsArgv(id: string): BdArgv {
  return ["bd", "comments", issueIdArg(id), "--json"];
}

/**
 * Adds a comment, written by `actor` when given (bd records it as the comment's author), else
 * by bd's own default. The text is the one positional after `--`, so a text that starts with
 * "-" is never read as a flag.
 */
export function commentAddArgv(id: string, text: string, actor?: string): BdArgv {
  return [
    "bd",
    "comments",
    "add",
    issueIdArg(id),
    ...(actor === undefined ? [] : [`--actor=${actor}`]),
    "--json",
    "--",
    text,
  ];
}

/** The guarded status write: bd exits 13 and writes nothing when `shown` is stale. */
export function moveArgv(id: string, to: string, shown: string): BdArgv {
  return [
    "bd",
    "update",
    issueIdArg(id),
    "--status",
    statusArg(to),
    "--if-status",
    statusArg(shown),
    "--json",
  ];
}

export function closeArgv(id: string, reason = defaultCloseReason(), ifRevision?: string): BdArgv {
  return [
    "bd",
    "close",
    issueIdArg(id),
    "--reason",
    reason.trim() === "" ? defaultCloseReason() : reason,
    ...(ifRevision === undefined ? [] : [`--if-revision=${ifRevision}`]),
    "--json",
  ];
}

export function reopenArgv(id: string): BdArgv {
  return ["bd", "reopen", issueIdArg(id), "--json"];
}

export function deletePreviewArgv(id: string): BdArgv {
  return ["bd", "delete", issueIdArg(id), "--dry-run"];
}

export function cascadePreviewArgv(id: string): BdArgv {
  return ["bd", "delete", issueIdArg(id), "--cascade", "--dry-run", "--json"];
}

/**
 * The destructive write. Without `cascade` this is the plain delete of an issue bd previewed with
 * no dependents; core never builds the orphaning `--force` for an issue that has them.
 */
export function deleteArgv(id: string, options: { cascade: boolean }): BdArgv {
  const target = issueIdArg(id);
  return options.cascade
    ? ["bd", "delete", target, "--cascade", "--force", "--json"]
    : ["bd", "delete", target, "--force", "--json"];
}
