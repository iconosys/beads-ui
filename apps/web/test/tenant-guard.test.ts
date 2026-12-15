import { access, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  blocksGraph,
  type FeedCandidate,
  heldEntry,
  type Issue,
  parseFeedProfile,
  parseReviewOutput,
  rankFeed,
  taskEntry,
  unblocksCount,
} from "@beads-ui/core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  type FeedStoreRef,
  feedAccess,
  feedReviewItems,
  refuseFeedRef,
} from "../server/allowlist.ts";
import { ROUTES, type Route } from "../server/routes.ts";
import { type RunningServer, startServer } from "../server/server.ts";
import { type HostEnv, hostConfig, hostEnv, SAME_ORIGIN_WRITE, send } from "./auth-env.ts";
import { type RepoStore, repoStore, type StoreHost, scriptedBd, storeHost } from "./host-stores.ts";

/** A word only the other tenant's fixture store carries, in its titles, ids and remote. */
const CLIENT = "clientco";
const PERSONAL_REMOTE = "https://git.host-a.invalid/user/notes.git";
const CLIENT_REMOTE = `git@git.host-a.invalid:${CLIENT}/${CLIENT}-work.git`;
const OTHER_TENANT = `git.host-a.invalid/${CLIENT}/*`;

let host: StoreHost;
let env: HostEnv;
let clientDir: string;
let personal: RepoStore;
let client: RepoStore;
let personalTask: string;
let blockedByClient: string;
const cleanup: (() => Promise<void>)[] = [];

const tenantTable = (lines: string[]) => lines.join("\n");

/** `[hosts]` with both stores allowlisted, so only the tenant guard stands between them. */
const config = (
  tenant: string[] = ['tenant = "personal"', `other_tenant_remotes = ["${OTHER_TENANT}"]`],
) =>
  hostConfig({ allowRepos: ["notes", `${CLIENT}-work`] }).replace(
    /allow_repos = .*\n/,
    (line) => `${line}${tenantTable(tenant)}\n`,
  );

interface ReviewRow {
  name: string;
  store: string;
}

const reviewItems = (rows: readonly ReviewRow[]) => {
  const parsed = parseReviewOutput(
    JSON.stringify({
      schema: 1,
      fingerprint: "f1",
      host: "host-a",
      pair: ["host-a", "host-b"],
      scope: "pair",
      read_at: "2026-11-09T00:00:00Z",
      items: rows.map((row) => ({
        store: row.store,
        relpath: `docs/held/${row.name}.md`,
        path: `/repos/${row.store || "none"}/docs/held/${row.name}.md`,
        kind: "decision",
        status: "open",
        session: "session-1@host-a",
        machine: "host-a",
        task: "none",
        title: `held ${row.name}`,
        created_at: "2026-10-05T00:00:00Z",
      })),
    }),
  );
  if (!parsed.ok || parsed.value.unchanged) throw new Error("review fixture did not parse");
  return parsed.value.items;
};

const REVIEW_ROWS: ReviewRow[] = [
  { name: "personal-decision", store: "notes" },
  { name: `${CLIENT}-decision`, store: `${CLIENT}-work` },
  { name: "nowhere-decision", store: "" },
];

/**
 * The feed's read path as F3 will route it, over the real registry and real stores: tenant
 * guard, store reads, review items, unblocks, ranking and feedback-target checks. Its reply is
 * what a feed or feedback response could carry.
 */
const probeRoutes: Route[] = [
  {
    method: "GET",
    path: "/api/probe/feed",
    handle: async (_request, context) => {
      const guard = await feedAccess(context.stores, await context.tenant(), context.health);
      if (!guard.ok)
        return { status: 503, body: { error: { kind: "store-closed", message: guard.reason } } };
      const issues: { repository: string; issue: Issue }[] = [];
      for (const store of guard.stores) {
        const listed = await store.bd.list();
        if (listed.kind !== "ok") throw new Error(`bd list failed in ${store.repository}`);
        for (const issue of listed.value) issues.push({ repository: store.repository, issue });
      }
      const graph = blocksGraph(issues.map((row) => row.issue));
      const held = feedReviewItems(
        reviewItems(REVIEW_ROWS),
        (item) => item.store,
        guard,
        context.health,
      );
      const candidates: FeedCandidate[] = [
        ...issues
          .filter((row) => row.issue.status !== "closed")
          .map(
            (row): FeedCandidate => ({
              key: `${row.repository}/${row.issue.id}`,
              kind: "task",
              store: row.repository,
              entry: taskEntry({ issue: row.issue, repo: row.repository }),
              waitsOnOwner: false,
              unblocks: unblocksCount(row.issue.id, graph, 3),
            }),
          ),
        ...held.map(
          (item): FeedCandidate => ({
            key: `held/${item.path}`,
            kind: "decision",
            store: item.store,
            entry: heldEntry(item),
            waitsOnOwner: true,
            unblocks: 0,
          }),
        ),
      ];
      const profile = parseFeedProfile("all", { weights: { priority: 1 } });
      if (!profile.ok) throw new Error(profile.error.message);
      const feed = rankFeed(candidates, profile.value, { now: Date.parse("2026-12-01T00:00:00Z") });
      if (!feed.ok) throw new Error("feed did not rank");
      return {
        status: 200,
        body: {
          items: feed.value.items.map((item) => ({
            key: item.key,
            store: item.store,
            title: item.title,
            unblocks: item.unblocks,
          })),
          counts: { total: feed.value.items.length, buried: feed.value.buried },
        },
      };
    },
  },
  {
    method: "POST",
    path: "/api/probe/feed-ref",
    handle: async ({ body }, context) => {
      const guard = await feedAccess(context.stores, await context.tenant(), context.health);
      if (!guard.ok)
        return { status: 503, body: { error: { kind: "store-closed", message: guard.reason } } };
      const refusal = refuseFeedRef(body as FeedStoreRef, guard);
      return refusal === undefined
        ? { status: 201, body: { accepted: true } }
        : { status: 422, body: { error: { kind: "forbidden", ...refusal } } };
    },
  },
];

async function start(bdEnv?: NodeJS.ProcessEnv): Promise<RunningServer> {
  const server = await startServer({
    repoRoot: personal.dir,
    port: 0,
    clientDir,
    configEnv: { ...env.configEnv, home: host.home },
    routes: [...ROUTES, ...probeRoutes],
    ...(bdEnv === undefined ? {} : { bdEnv }),
  });
  cleanup.push(server.close);
  return server;
}

const health = async (server: RunningServer): Promise<string[]> =>
  ((await send(server, "/api/health")).json() as { lines: string[] }).lines;

const postRef = (server: RunningServer, ref: FeedStoreRef) =>
  send(server, "/api/probe/feed-ref", {
    method: "POST",
    headers: SAME_ORIGIN_WRITE,
    body: JSON.stringify(ref),
  });

beforeAll(async () => {
  host = await storeHost();
  env = await hostEnv();
  clientDir = join(env.configHome, "client");
  await mkdir(clientDir);
  await writeFile(join(clientDir, "index.html"), "<!doctype html><title>beads-ui client</title>");
  personal = await repoStore(join(host.root, "notes"), {
    prefix: "notes",
    remote: PERSONAL_REMOTE,
  });
  client = await repoStore(join(host.root, `${CLIENT}-work`), {
    prefix: CLIENT,
    remote: CLIENT_REMOTE,
  });
  personalTask = await personal.create("Personal task", { priority: 1 });
  blockedByClient = await personal.create("Waits on the other tenant", { priority: 2 });
  await personal.bd("dep", "add", blockedByClient, `external:${CLIENT}:handover`);
  await client.create(`${CLIENT} secret roadmap`, { priority: 0 });
  await client.create(`${CLIENT} contract review`, { priority: 0 });
  await host.inventory([
    { prefix: "notes", dir: personal.dir },
    { prefix: CLIENT, dir: client.dir },
  ]);
}, 300_000);

beforeEach(() => env.write(config()));

afterAll(async () => {
  for (const step of cleanup.splice(0).reverse()) await step();
  await env?.remove();
  await host?.remove();
});

describe("T-2.1 refusing another tenant's store", () => {
  it("should not read an allowlisted store whose remote matches an other-tenant pattern, and count it without naming it", async () => {
    const watched = await scriptedBd(
      `case "$DIR" in *${CLIENT}*) [ "$1" = list ] && touch "$DIR/../listed-by-feed" ;; esac`,
    );
    cleanup.push(watched.remove);
    const server = await start(watched.env);

    const feed = await send(server, "/api/probe/feed");

    expect(feed.status).toBe(200);
    const keys = (feed.json() as { items: { key: string }[] }).items.map((item) => item.key);
    expect(keys).toEqual(expect.arrayContaining([`notes/${personalTask}`]));
    expect(feed.text).not.toContain(CLIENT);
    const reached = await access(join(host.root, "listed-by-feed")).then(
      () => true,
      () => false,
    );
    expect(reached).toBe(false);
    const lines = await health(server);
    expect(lines).toContain("1 store whose remote belongs to another tenant is refused");
    expect(lines.join("\n")).not.toContain(CLIENT);
  });

  it.each([
    ["missing", ["other_tenant_remotes = []"], "[hosts] tenant is missing"],
    ["not a name", ['tenant = ""', "other_tenant_remotes = []"], "[hosts] tenant must be"],
    [
      "a malformed pattern list",
      ['tenant = "personal"', 'other_tenant_remotes = "everything"'],
      "other_tenant_remotes must be",
    ],
  ])(
    "should read no store and report why on the health line when the tenant declaration is %s",
    async (_label, tenant, reason) => {
      await env.write(config(tenant));
      const server = await start();

      const feed = await send(server, "/api/probe/feed");

      expect(feed.status).toBe(503);
      expect(feed.text).not.toContain(personalTask);
      const lines = await health(server);
      expect(lines).toEqual(
        expect.arrayContaining([
          expect.stringMatching(
            /^the tenant declaration cannot be read, so the feed reads no store: /,
          ),
        ]),
      );
      expect(lines.join("\n")).toContain(reason);
    },
  );
});

describe("T-2.2 every feed path", () => {
  it("should drop a review item with no repository and count it", async () => {
    const server = await start();

    const feed = await send(server, "/api/probe/feed");

    const keys = (feed.json() as { items: { key: string }[] }).items.map((item) => item.key);
    expect(keys).toContain("held//repos/notes/docs/held/personal-decision.md");
    expect(keys.some((key) => key.includes("nowhere-decision"))).toBe(false);
    expect(await health(server)).toContain("1 review item with no repository is dropped");
  });

  it.each<[string, FeedStoreRef]>([
    ["a feedback target", { kind: "feedback-target", target: "app", store: `${CLIENT}-work` }],
    [
      "a saved filter",
      { kind: "saved-filter", profile: "focus", filter: `kind:task store:notes,${CLIENT}-work` },
    ],
    [
      "a bury rule's item",
      {
        kind: "bury-rule",
        entry: {
          key: `${CLIENT}-work/x-1`,
          store: `${CLIENT}-work`,
          rule: { kind: "forever" },
          at: "2026-12-01T00:00:00Z",
        },
      },
    ],
    [
      "a bury rule's condition",
      {
        kind: "bury-rule",
        entry: {
          key: "notes/notes-1",
          store: "notes",
          rule: { kind: "until_closed", store: `${CLIENT}-work`, issue: "x-1" },
          at: "2026-12-01T00:00:00Z",
        },
      },
    ],
  ])(
    "should refuse %s naming another tenant's store and name the tenant guard as the rule",
    async (_label, ref) => {
      const server = await start();

      const reply = await postRef(server, ref);

      expect(reply.status).toBe(422);
      expect(reply.json()).toMatchObject({ error: { rule: "tenant guard" } });
    },
  );

  it("should refuse a feedback target naming a store off the allowlist and name the allowlist as the rule", async () => {
    const server = await start();

    const reply = await postRef(server, {
      kind: "feedback-target",
      target: "app",
      store: "unlisted-repo",
    });

    expect(reply.status).toBe(422);
    expect(reply.json()).toMatchObject({ error: { rule: "allowlist" } });
  });

  it("should accept a feedback target, filter and bury rule naming only readable stores", async () => {
    const server = await start();

    for (const ref of [
      { kind: "feedback-target", target: "app", store: "notes" },
      { kind: "saved-filter", profile: "focus", filter: "store:notes priority:<=1" },
      {
        kind: "bury-rule",
        entry: {
          key: "notes/a",
          store: "notes",
          rule: { kind: "forever" },
          at: "2026-12-01T00:00:00Z",
        },
      },
    ] as FeedStoreRef[]) {
      expect((await postRef(server, ref)).status).toBe(201);
    }
  });

  it("should mark the unblocks count as no data when an item has a blocks edge into a store it may not read", async () => {
    const server = await start();

    const feed = await send(server, "/api/probe/feed");

    const items = (feed.json() as { items: { key: string; unblocks: unknown }[] }).items;
    expect(items.find((item) => item.key === `notes/${blockedByClient}`)?.unblocks).toBe("no-data");
    expect(items.find((item) => item.key === `notes/${personalTask}`)?.unblocks).toBe(0);
  });

  it("should let no item, body or count from the other tenant's store reach a feed or feedback response", async () => {
    const server = await start();

    const feed = await send(server, "/api/probe/feed");
    const refused = await postRef(server, {
      kind: "feedback-target",
      target: "app",
      store: `${CLIENT}-work`,
    });
    const lines = await health(server);

    const body = feed.json() as { items: { store: string }[]; counts: { total: number } };
    expect(body.items.every((item) => item.store === "notes")).toBe(true);
    expect(body.counts.total).toBe(body.items.length);
    expect(body.items).toHaveLength(3);
    expect(feed.text).not.toContain(CLIENT);
    expect(refused.status).toBe(422);
    expect(refused.text).not.toContain(CLIENT);
    expect(lines.join("\n")).not.toContain(CLIENT);
  });
});
