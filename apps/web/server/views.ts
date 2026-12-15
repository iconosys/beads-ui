import { readFile } from "node:fs/promises";
import { dirname, isAbsolute, resolve } from "node:path";
import {
  ANALYTICS_DEFAULT_WEEKS,
  ANALYTICS_MAX_WEEKS,
  analyticsReadArgvs,
  analyticsView,
  beadsSessionsView,
  CLOSED_STATUS,
  closedBeforeCountArgv,
  costPerIssue,
  currentSprint,
  DAY_MS,
  type HistoryEvent,
  type Issue,
  type IssueCost,
  type IssueFlow,
  LEASED_QUEUE_STATES,
  labelledArgv,
  parseCostExport,
  queueSessionsView,
  roadmapView,
  SPRINT_LABEL_PREFIX,
  type SprintInfo,
  type Status,
  sprintsOf,
  statusChanges,
} from "@beads-ui/core";
import type { BdClient, BdResult } from "@sergeiwallace/beads-ui-bd-node";
import { filterAllowed } from "./allowlist.ts";
import type { WebConfig } from "./config.ts";
import { claimTimes, leasedTasks, QueueClient, type QueueFailure } from "./queue.ts";
import {
  type ApiContext,
  type ApiReply,
  type ApiRequest,
  bdFailure,
  failure,
  isStore,
  storeOf,
} from "./routes.ts";

/** How many `bd history` reads Analytics runs at once. */
export const HISTORY_CONCURRENCY = 4;
/**
 * How long one `bd history` read may take. An embedded store runs one bd at a time, so a read
 * waits behind the others in flight; bd-node's 10-second default counts that wait and timed
 * out under load (measured 2026-11-09, four reads at once on a loaded host).
 */
export const HISTORY_TIMEOUT_MS = 30_000;

type Unwrapped<T> = { value: T } | { reply: ApiReply };

function unwrap<T>(source: string, result: BdResult<T>): Unwrapped<T> {
  return result.kind === "ok" ? { value: result.value } : { reply: bdFailure(source, result) };
}

const nowOf = (context: ApiContext): number => Date.parse(context.now());

async function readStatuses(bd: BdClient): Promise<Unwrapped<Status[]>> {
  return unwrap("bd statuses", await bd.statuses());
}

export async function roadmapRoute(request: ApiRequest, context: ApiContext): Promise<ApiReply> {
  const store = await storeOf(request, context);
  if (!isStore(store)) return store;
  const statuses = await readStatuses(store.bd);
  if ("reply" in statuses) return statuses.reply;
  const issues = unwrap("bd list", await store.bd.list());
  if ("reply" in issues) return issues.reply;
  const asOf = context.now();
  return {
    status: 200,
    body: {
      store: store.repository,
      asOf,
      view: roadmapView(issues.value, { statuses: statuses.value, today: asOf }),
    },
  };
}

interface CachedHistory {
  updatedAt: string;
  events: HistoryEvent[];
}

const historyCaches = new WeakMap<BdClient, Map<string, CachedHistory>>();

interface HistoryRead {
  flows: IssueFlow[];
  failed: { id: string; message: string }[];
  /** Issues untouched since before the window, whose own dates stood in for their events. */
  skipped: number;
}

/**
 * Each issue with its status changes. An issue whose `updated_at` is before `since` has had no
 * event since, so its status through the window is its current one: its own dates carry it and
 * no `bd history` is read, which keeps a large store's first read to the issues that moved.
 */
async function flowsOf(
  bd: BdClient,
  issues: readonly Issue[],
  since: number,
): Promise<HistoryRead> {
  let cache = historyCaches.get(bd);
  if (cache === undefined) {
    cache = new Map();
    historyCaches.set(bd, cache);
  }
  const store = cache;
  const flows = new Map<string, IssueFlow>();
  const failed: HistoryRead["failed"] = [];
  let skipped = 0;
  const queued: Issue[] = [];
  for (const issue of issues) {
    if (Date.parse(issue.updatedAt) < since) {
      flows.set(issue.id, { issue, changes: statusChanges(issue, []) });
      skipped++;
    } else {
      queued.push(issue);
    }
  }
  const worker = async () => {
    for (let issue = queued.shift(); issue !== undefined; issue = queued.shift()) {
      const cached = store.get(issue.id);
      let events = cached?.updatedAt === issue.updatedAt ? cached.events : undefined;
      if (events === undefined) {
        const read = await bd.history(issue.id, { timeoutMs: HISTORY_TIMEOUT_MS });
        if (read.kind === "ok") {
          events = read.value;
          store.set(issue.id, { updatedAt: issue.updatedAt, events });
        } else {
          failed.push({
            id: issue.id,
            message: read.kind === "failed" ? read.message : `bd history: ${read.kind}`,
          });
        }
      }
      flows.set(issue.id, { issue, changes: statusChanges(issue, events ?? []) });
    }
  };
  await Promise.all(Array.from({ length: HISTORY_CONCURRENCY }, worker));
  return { flows: issues.flatMap((issue) => flows.get(issue.id) ?? []), failed, skipped };
}

const dedupe = (issues: readonly Issue[]): Issue[] => [
  ...new Map(issues.map((issue) => [issue.id, issue])).values(),
];

const utcStamp = (ms: number): string => `${new Date(ms).toISOString().slice(0, 19)}Z`;

function parseWeeks(text: string | undefined): number | ApiReply {
  if (text === undefined || text === "") return ANALYTICS_DEFAULT_WEEKS;
  const weeks = Number(text);
  if (!/^\d+$/.test(text) || weeks < 1 || weeks > ANALYTICS_MAX_WEEKS) {
    return failure({
      kind: "invalid",
      source: "weeks",
      message: `weeks takes a whole number from 1 to ${ANALYTICS_MAX_WEEKS}, not ${text}`,
    });
  }
  return weeks;
}

type CostSection =
  | { configured: false }
  | { configured: true; source: string; rows: IssueCost[] }
  | { configured: true; source: string; error: { message: string; line?: number } };

/** The configured export's path: absolute, or relative to the beads-ui.toml that names it. */
function exportPath(config: WebConfig, path: string): string {
  if (isAbsolute(path)) return path;
  return resolve(config.source === undefined ? "." : dirname(config.source), path);
}

async function costSection(config: WebConfig, closed: readonly Issue[]): Promise<CostSection> {
  if (config.costExport === undefined) return { configured: false };
  const source = exportPath(config, config.costExport);
  let text: string;
  try {
    text = await readFile(source, "utf8");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return {
      configured: true,
      source,
      error: { message: `cannot read the cost export${code === undefined ? "" : ` (${code})`}` },
    };
  }
  const usage = parseCostExport(text);
  if (!usage.ok) {
    return {
      configured: true,
      source,
      error: {
        message: `the cost export is not OTLP JSON Lines: ${usage.error.message}`,
        line: usage.error.line,
      },
    };
  }
  return { configured: true, source, rows: costPerIssue(closed, usage.value) };
}

const sprintOrder = (a: SprintInfo, b: SprintInfo) =>
  Number(b.open) - Number(a.open) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

export async function analyticsRoute(request: ApiRequest, context: ApiContext): Promise<ApiReply> {
  const weeks = parseWeeks(request.query.get("weeks") ?? undefined);
  if (typeof weeks !== "number") return weeks;
  const store = await storeOf(request, context);
  if (!isStore(store)) return store;
  const config = await context.config();
  const now = nowOf(context);
  const windowStart = Math.floor(now / DAY_MS) * DAY_MS - (weeks * 7 - 1) * DAY_MS;

  const statuses = await readStatuses(store.bd);
  if ("reply" in statuses) return statuses.reply;
  const [openArgv, closedArgv] = analyticsReadArgvs(utcStamp(windowStart - 1000));
  const open = unwrap("bd list", await store.bd.listBy(openArgv));
  if ("reply" in open) return open.reply;
  const closedRead = unwrap("bd list", await store.bd.listBy(closedArgv));
  if ("reply" in closedRead) return closedRead.reply;
  const closed = closedRead.value.filter(
    (issue) => issue.closedAt !== undefined && Date.parse(issue.closedAt) >= windowStart,
  );
  const counted = unwrap(
    "bd count",
    await store.bd.count(closedBeforeCountArgv(utcStamp(windowStart))),
  );
  if ("reply" in counted) return counted.reply;
  const issues = dedupe([...open.value, ...closed]);

  const sprints = sprintsOf(issues, statuses.value).sort(sprintOrder);
  const asked = request.query.get("sprint") ?? undefined;
  const sprint =
    asked === undefined || asked === ""
      ? currentSprint(sprints, now)
      : sprints.find((s) => s.name === asked);
  if (asked !== undefined && asked !== "" && sprint === undefined) {
    return failure({
      kind: "not-found",
      source: "sprint",
      message: `no sprint named ${asked} in this store`,
    });
  }
  let members: Issue[] = [];
  if (sprint !== undefined) {
    const read = unwrap(
      "bd list",
      await store.bd.listBy(labelledArgv(`${SPRINT_LABEL_PREFIX}${sprint.name}`)),
    );
    if ("reply" in read) return read.reply;
    members = read.value;
  }

  const read = await flowsOf(store.bd, dedupe([...issues, ...members]), windowStart);
  const byId = new Map(read.flows.map((flow) => [flow.issue.id, flow]));
  const pick = (list: readonly Issue[]) => list.flatMap((issue) => byId.get(issue.id) ?? []);
  const options = {
    statuses: statuses.value,
    now,
    weeks,
    doneBefore: counted.value.closed ?? 0,
    members: pick(members),
    ...(sprint === undefined ? {} : { sprint }),
  };
  return {
    status: 200,
    body: {
      store: store.repository,
      asOf: context.now(),
      view: analyticsView(pick(issues), options),
      sprints: sprints.map((s) => s.name),
      ...(sprint === undefined ? {} : { sprint: sprint.name }),
      histories: {
        read: read.flows.length - read.failed.length - read.skipped,
        skipped: read.skipped,
        failed: read.failed,
      },
      cost: await costSection(config, closed),
    },
  };
}

/**
 * This store's name in the work queue, which keys a repository by its bare name: `[queue] repo`,
 * else the last segment of the `allow_repos` entry that opened the store (`name`, `owner/name` or
 * a path all give `name`).
 */
export const queueRepo = (config: WebConfig, repository: string): string =>
  config.queueRepo ?? repository.replace(/\/+$/, "").split("/").pop() ?? repository;

/** The allowlist's health line counts each kind of queue row it hides under this name. */
const QUEUE_SOURCE = "the work queue";

export async function sessionsRoute(request: ApiRequest, context: ApiContext): Promise<ApiReply> {
  const config = await context.config();
  const store = await storeOf(request, context);
  if (!isStore(store)) return store;
  const statuses = await readStatuses(store.bd);
  if ("reply" in statuses) return statuses.reply;
  const issues = unwrap("bd list", await store.bd.board());
  if ("reply" in issues) return issues.reply;
  const now = nowOf(context);
  const base = { store: store.repository, asOf: context.now() };
  const fromBeads = () => beadsSessionsView(issues.value, { statuses: statuses.value, now });
  if (config.queueUrl === undefined) {
    return { status: 200, body: { ...base, view: fromBeads() } };
  }
  const queue = new QueueClient(config.queueUrl);
  const sessions = await queue.sessions();
  const tasks = sessions.ok ? await leasedTasks(queue) : sessions;
  if (!sessions.ok || !tasks.ok) {
    const queueError = (
      !sessions.ok ? sessions.failure : tasks.ok ? undefined : tasks.failure
    ) as QueueFailure;
    return { status: 200, body: { ...base, view: fromBeads(), queueError } };
  }
  const allowlist = await context.allowlist();
  const shownSessions = filterAllowed(
    sessions.value,
    (session) => session.repo,
    allowlist,
    context.health,
    `${QUEUE_SOURCE} sessions`,
  );
  const shownTasks = filterAllowed(
    tasks.value,
    (task) => task.repo,
    allowlist,
    context.health,
    `${QUEUE_SOURCE} tasks`,
  );
  const live = new Set(shownSessions.filter((s) => s.state !== "gone").map((s) => s.id));
  const claims = await claimTimes(
    queue,
    shownTasks.filter((task) => task.ownerSession !== undefined && live.has(task.ownerSession)),
  );
  const view = queueSessionsView({
    sessions: shownSessions,
    tasks: shownTasks,
    claims,
    issues: issues.value,
    store: queueRepo(config, store.repository),
    statuses: statuses.value,
    now,
  });
  return { status: 200, body: { ...base, view } };
}

const QUEUE_REPLY_KIND: Readonly<
  Record<QueueFailure["kind"], "stale" | "invalid" | "timeout" | "failed" | "not-found">
> = {
  conflict: "stale",
  invalid: "invalid",
  timeout: "timeout",
  failed: "failed",
  "not-found": "not-found",
};

/** What a status move does where the queue is configured: its reply, or bd's write with a notice. */
export type QueueWrite = { reply: ApiReply } | { notice?: string };

/**
 * A status move on a task the queue holds a lease on goes through the queue, never straight to
 * bd: `POST /api/queue/tasks/{repo}/{task_id}/status` with the drawn status as `expected_status`,
 * so a stale one is the queue's 409. Any other task, or no `[queue] url`, writes through bd; so
 * does a queue that cannot be read, with a notice saying the lease could not be checked.
 */
export async function queueStatusWrite(
  context: ApiContext,
  repository: string,
  id: string,
  to: string,
  shown: string,
): Promise<QueueWrite> {
  const config = await context.config();
  if (config.queueUrl === undefined) return {};
  const queue = new QueueClient(config.queueUrl);
  const repo = queueRepo(config, repository);
  const task = await queue.task(repo, id);
  if (!task.ok) {
    if (task.failure.kind === "not-found") return {};
    return {
      notice: `the work queue could not be read, so ${id} was written through bd: ${task.failure.message}`,
    };
  }
  if (
    task.value.ownerSession === undefined ||
    !LEASED_QUEUE_STATES.includes(task.value.queueState)
  ) {
    return {};
  }
  if (to === CLOSED_STATUS) {
    return {
      reply: failure({
        kind: "handoff-required",
        message: `${task.value.ownerSession} holds ${id} in the work queue and must close it with a reason`,
      }),
    };
  }
  const requested = await queue.requestStatus(repo, id, to, shown);
  if (!requested.ok) {
    const { kind, source, message } = requested.failure;
    return { reply: failure({ kind: QUEUE_REPLY_KIND[kind], source, message }) };
  }
  return {
    reply: {
      status: 202,
      body: { id, status: to, via: "queue", holder: task.value.ownerSession },
    },
  };
}
