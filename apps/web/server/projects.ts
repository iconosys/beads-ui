import { beadsSessionsView, type QueueSession, withQueueFilters } from "@beads-ui/core";
import { filterAllowed, StoreClosed } from "./allowlist.ts";
import { CONCURRENT_STORES, inTurn } from "./concurrency.ts";
import type { WebConfig } from "./config.ts";
import { type DispatchSettings, type HeldRow, readDispatchSettings, readHeld } from "./dispatch.ts";
import { heldOwner } from "./held-detail.ts";
import { QueueClient } from "./queue.ts";
import type { OpenStore } from "./registry.ts";
import {
  type ApiContext,
  type ApiError,
  type ApiReply,
  type ApiRequest,
  readStoreBoard,
  type StoreBoard,
} from "./routes.ts";
import { queueRepo } from "./views.ts";

export type SourceStatus = "ready" | "empty" | "partial" | "unavailable" | "stale";

export const STORE_VIEWS = [
  "board",
  "backlog",
  "sprints",
  "queue",
  "roadmap",
  "analytics",
  "sessions",
] as const;
export const AGGREGATE_VIEWS = ["board", "backlog", "sprints", "queue"] as const;

export type ViewKind = (typeof STORE_VIEWS)[number];

export interface RouteTarget {
  view: ViewKind | "review" | "held";
  store?: string;
  query?: string;
  path?: string;
}

export interface ProjectSource {
  id: "stores" | "review" | "queue";
  label: string;
  status: SourceStatus;
  configured: boolean;
  lastSuccess?: string;
  message?: string;
}

export interface ProjectResource {
  id: string;
  type: "view" | "held" | "session" | "assignee";
  title: string;
  source: ProjectSource["id"];
  repository?: string;
  host?: string;
  session?: string;
  liveness?: "queue" | "unavailable";
  state?: string;
  target: RouteTarget;
}

const SOURCE_LABELS: Readonly<Record<ProjectSource["id"], string>> = {
  stores: "Beads stores",
  review: "Held review",
  queue: "Work queue sessions",
};

const QUEUE_UNSET =
  "No work queue is configured ([queue] url), so sessions are Beads assignees with liveness unavailable.";

interface Kept<T> {
  key: string;
  at: string;
  value: T;
}

const lastGood = new WeakMap<
  ApiContext,
  { queue?: Kept<QueueSession[]>; held?: Kept<HeldRow[]> }
>();

const lastSegment = (entry: string): string => entry.replace(/\/+$/, "").split("/").pop() ?? entry;

function viewTarget(view: ViewKind, store?: string): RouteTarget {
  if (store === undefined) return { view };
  if (view === "queue") return { view, store, query: withQueueFilters("", { repo: [store] }) };
  return { view, store };
}

const errorOf = (reply: ApiReply): ApiError => (reply.body as { error: ApiError }).error;

async function openStores(context: ApiContext): Promise<{ open: OpenStore[]; closed?: string }> {
  try {
    return { open: await context.stores.open() };
  } catch (error) {
    if (error instanceof StoreClosed) return { open: [], closed: error.message };
    throw error;
  }
}

async function readBoard(context: ApiContext, store: OpenStore): Promise<StoreBoard> {
  try {
    return await (context.feed?.read(store, true) ?? readStoreBoard(store));
  } catch (error) {
    if (!(error instanceof StoreClosed)) throw error;
    return {
      repository: store.repository,
      ok: false,
      failedRead: "statuses",
      reply: {
        status: 503,
        body: {
          error: { kind: "store-closed", source: "[hosts] allow_repos", message: error.message },
        },
      },
    };
  }
}

function storesSource(boards: readonly StoreBoard[], closed: string | undefined): ProjectSource {
  const base = { id: "stores" as const, label: SOURCE_LABELS.stores, configured: true };
  if (closed !== undefined) return { ...base, status: "unavailable", message: closed };
  const failed = boards.flatMap((board) => {
    if (board.ok) return [];
    const error = errorOf(board.reply);
    return [`${board.repository}: ${error.source ?? "the read"} failed: ${error.message}`];
  });
  if (failed.length === 0) return { ...base, status: "ready" };
  return {
    ...base,
    status: failed.length === boards.length ? "unavailable" : "partial",
    message: failed.join("; "),
  };
}

function assignees(boards: readonly StoreBoard[], now: number): ProjectResource[] {
  return boards.flatMap((board) => {
    if (!board.ok) return [];
    const view = beadsSessionsView(board.issues, { statuses: board.statuses, now });
    return view.rows.map((row) => ({
      id: `assignee:${board.repository}:${row.id}`,
      type: "assignee" as const,
      title: row.name,
      source: "stores" as const,
      repository: board.repository,
      ...(row.machine === "" ? {} : { host: row.machine }),
      liveness: "unavailable" as const,
      target: viewTarget("sessions", board.repository),
    }));
  });
}

interface SourceRead {
  source: ProjectSource;
  resources: ProjectResource[];
  live?: boolean;
}

async function queueRead(
  context: ApiContext,
  config: WebConfig,
  open: readonly OpenStore[],
  asOf: string,
): Promise<SourceRead> {
  const base = { id: "queue" as const, label: SOURCE_LABELS.queue };
  const url = config.queueUrl;
  if (url === undefined) {
    return {
      source: { ...base, configured: false, status: "unavailable", message: QUEUE_UNSET },
      resources: [],
    };
  }
  const kept = lastGood.get(context) ?? {};
  lastGood.set(context, kept);
  const allowlist = await context.allowlist();
  const allowed = (sessions: readonly QueueSession[]) =>
    filterAllowed(
      sessions.filter((session) => session.state !== "gone"),
      (session) => session.repo,
      allowlist,
      context.health,
      "the work queue sessions",
    );
  const resources = (sessions: readonly QueueSession[]) =>
    sessions.map((session): ProjectResource => {
      const store = open.find((one) => queueRepo(config, one.repository) === session.repo);
      return {
        id: `session:${session.id}`,
        type: "session",
        title: session.name,
        source: "queue",
        host: session.machine,
        liveness: "queue",
        state: session.state,
        ...(store === undefined ? {} : { repository: store.repository }),
        target:
          store === undefined ? { view: "sessions" } : viewTarget("sessions", store.repository),
      };
    });
  const read = await new QueueClient(url).sessions();
  if (read.ok) {
    const shown = allowed(read.value);
    kept.queue = { key: url, at: asOf, value: shown };
    return {
      source: {
        ...base,
        configured: true,
        status: shown.length === 0 ? "empty" : "ready",
        lastSuccess: asOf,
      },
      resources: resources(shown),
      live: true,
    };
  }
  const message = `${read.failure.source}: ${read.failure.message}`;
  const previous = kept.queue?.key === url ? kept.queue : undefined;
  if (previous === undefined) {
    return { source: { ...base, configured: true, status: "unavailable", message }, resources: [] };
  }
  return {
    source: { ...base, configured: true, status: "stale", lastSuccess: previous.at, message },
    resources: resources(allowed(previous.value)),
    live: true,
  };
}

async function heldRead(
  context: ApiContext,
  settings: DispatchSettings,
  open: readonly OpenStore[],
  asOf: string,
): Promise<SourceRead> {
  const base = { id: "review" as const, label: SOURCE_LABELS.review };
  const held = await readHeld(context, settings, open);
  if (held.state === "unset") {
    return {
      source: { ...base, configured: false, status: "unavailable", message: held.message },
      resources: [],
    };
  }
  const kept = lastGood.get(context) ?? {};
  lastGood.set(context, kept);
  const key = JSON.stringify(settings.held);
  const resources = async (rows: readonly HeldRow[]) => {
    const openNames = new Set(open.map((store) => store.repository));
    const shown: ProjectResource[] = [];
    for (const row of rows) {
      if (!openNames.has(row.repository)) continue;
      const detail = (await heldOwner(row.item, open)) !== undefined;
      shown.push({
        id: `held:${row.repository}:${row.item.path}`,
        type: "held",
        title: row.item.title,
        source: "review",
        repository: row.repository,
        ...(row.item.machine === "" ? {} : { host: row.item.machine }),
        ...(row.item.session === "" ? {} : { session: row.item.session }),
        target: detail ? { view: "held", path: row.item.path } : { view: "review" },
      });
    }
    return shown;
  };
  if (held.state === "ok") {
    kept.held = { key, at: asOf, value: held.rows };
    return {
      source: {
        ...base,
        configured: true,
        status: held.rows.length === 0 ? "empty" : "ready",
        lastSuccess: asOf,
      },
      resources: await resources(held.rows),
    };
  }
  const { failure } = held;
  const message = `${failure.source} exited ${failure.exitCode ?? "without a code"}${failure.detail === undefined ? "" : `: ${failure.detail}`}`;
  const previous = kept.held?.key === key ? kept.held : undefined;
  if (previous === undefined) {
    return { source: { ...base, configured: true, status: "unavailable", message }, resources: [] };
  }
  return {
    source: { ...base, configured: true, status: "stale", lastSuccess: previous.at, message },
    resources: await resources(previous.value),
  };
}

export async function projectsRoute(_request: ApiRequest, context: ApiContext): Promise<ApiReply> {
  const asOf = context.now();
  const config = await context.config();
  const [{ open, closed }, settings] = await Promise.all([
    openStores(context),
    readDispatchSettings(context),
  ]);
  const [boards, queue, held] = await Promise.all([
    inTurn(
      open.map((store) => () => readBoard(context, store)),
      CONCURRENT_STORES,
    ),
    queueRead(context, config, open, asOf),
    heldRead(context, settings, open, asOf),
  ]);
  const stores = open.map((store, index) => {
    const board = boards[index];
    const failed = board === undefined || !board.ok ? board : undefined;
    return {
      selector: store.repository,
      name: lastSegment(store.repository),
      status: board?.ok === true ? ("ready" as const) : ("unavailable" as const),
      ...(failed === undefined ? {} : { error: errorOf(failed.reply) }),
      views: STORE_VIEWS.map((view) => ({ view, target: viewTarget(view, store.repository) })),
    };
  });
  const review: ProjectResource = {
    id: "review",
    type: "view",
    title: "Review",
    source: "review",
    target: { view: "review" },
  };
  return {
    status: 200,
    body: {
      asOf,
      scope: {
        label:
          settings.host === undefined ? "This deployment" : `This deployment on ${settings.host}`,
      },
      aggregate: {
        name: "All stores",
        views: AGGREGATE_VIEWS.map((view) => ({ view, target: viewTarget(view) })),
      },
      stores,
      sources: [storesSource(boards, closed), held.source, queue.source],
      resources: [
        review,
        ...held.resources,
        ...queue.resources,
        ...(queue.live === true ? [] : assignees(boards, Date.parse(asOf))),
      ],
      health: context.health.lines(),
    },
  };
}
