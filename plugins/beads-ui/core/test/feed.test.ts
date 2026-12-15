import { describe, expect, test } from "claude-code/testing";
import {
  type BuryEntry,
  blocksGraph,
  DEFAULT_FEED_PROFILES,
  DEFAULT_FEED_SETTINGS,
  type Feed,
  type FeedCandidate,
  type FeedKind,
  type FeedProfile,
  heldEntry,
  type Issue,
  parseFeedProfile,
  parseReviewOutput,
  type ReviewItem,
  rankFeed,
  sortQueueEntries,
  taskEntry,
  unblocksCount,
} from "../src/index.js";
import { allIssues, unwrap } from "./helpers.js";

const NOW = Date.parse("2026-12-01T00:00:00Z");
const STORE = "myproject";

const issue = (id: string, extra: Partial<Issue> = {}): Issue => ({
  id,
  title: `issue ${id}`,
  status: "open",
  priority: 2,
  type: "task",
  labels: [],
  dependencies: [],
  createdAt: "2026-11-01T00:00:00Z",
  updatedAt: "2026-11-20T00:00:00Z",
  metadata: {},
  ...extra,
});

const candidate = (
  source: Issue,
  extra: Partial<Omit<FeedCandidate, "entry">> & { kind?: FeedKind } = {},
): FeedCandidate => ({
  key: `${STORE}/${source.id}`,
  kind: "task",
  store: STORE,
  entry: taskEntry({ issue: source, repo: STORE }),
  waitsOnOwner: false,
  unblocks: 0,
  ...extra,
});

const profile = (overrides: Record<string, unknown> = {}): FeedProfile =>
  unwrap(
    parseFeedProfile("test", {
      weights: { priority: 0, value: 0, owner: 0, unblocks: 0, age: 0, due: 0, kind: 0 },
      ...overrides,
    }),
  );

const feed = (
  candidates: FeedCandidate[],
  under: FeedProfile,
  options: Partial<Parameters<typeof rankFeed>[2]> = {},
): Feed => unwrap(rankFeed(candidates, under, { now: NOW, ...options }));

const keys = (result: Feed): string[] => result.items.map((item) => item.key);

function heldItems(rows: Record<string, unknown>[]): ReviewItem[] {
  const parsed = parseReviewOutput(
    JSON.stringify({
      schema: 1,
      fingerprint: "f1",
      host: "host-a",
      pair: ["host-a", "host-b"],
      scope: "pair",
      read_at: "2026-11-09T00:00:00Z",
      items: rows.map((row) => ({
        store: STORE,
        relpath: `docs/held/${String(row.name)}.md`,
        path: `/repos/${STORE}/docs/held/${String(row.name)}.md`,
        kind: "decision",
        status: "open",
        session: "session-1@host-a",
        machine: "host-a",
        task: "none",
        title: `held ${String(row.name)}`,
        created_at: "2026-10-05T00:00:00Z",
        ...row,
      })),
    }),
  );
  if (!parsed.ok || parsed.value.unchanged) throw new Error("fixture did not parse");
  return parsed.value.items;
}

/**
 * The fixture store's issues with curation metadata on some, so priority, impact, age and id all
 * decide a place somewhere in the order, plus held items with and without a joined issue.
 */
function fixtureCandidates(): FeedCandidate[] {
  const scale = [1, 2, 3, 5, 8, 13, 20];
  const issues = allIssues().map((source, i) =>
    i % 3 === 0
      ? source
      : { ...source, metadata: { ...source.metadata, value: scale[i % 7], effort: 2 } },
  );
  const tasks = issues.map((source) => candidate(source));
  const held = heldItems([
    { name: "a", created_at: "2026-09-01T00:00:00Z" },
    { name: "b", created_at: "2026-11-01T00:00:00Z" },
  ]).map(
    (item): FeedCandidate => ({
      key: `held/${item.path}`,
      kind: "decision",
      store: STORE,
      entry: heldEntry(item),
      waitsOnOwner: true,
      unblocks: 0,
    }),
  );
  return [...held, ...tasks];
}

describe("T-1.1 score and reason", () => {
  test("should order items exactly as the Review queue does when every weight is zero", () => {
    const candidates = fixtureCandidates();
    const review = sortQueueEntries(candidates.map((c) => c.entry)).map((entry) => entry.key);
    const byEntry = new Map(candidates.map((c) => [c.entry.key, c.key]));

    const result = feed([...candidates].reverse(), profile());

    expect(keys(result)).toEqual(review.map((key) => byEntry.get(key)));
    expect(new Set(result.items.map((item) => item.priority)).size).toBeGreaterThan(1);
  });

  test("should order by rank before the Review order when a weight is set", () => {
    const low = candidate(issue("a-1", { priority: 0 }));
    const waiting = candidate(issue("a-2", { priority: 3 }), { waitsOnOwner: true });

    const result = feed([low, waiting], profile({ weights: { owner: 1 } }));

    expect(keys(result)).toEqual([waiting.key, low.key]);
  });

  test("should mark value missing, score it 0 and say so in the reason when an item has no value or effort", () => {
    const bare = candidate(issue("a-1", { priority: 1 }));
    const halfRated = candidate(issue("a-2", { priority: 1, metadata: { value: 8 } }));

    const result = feed([bare, halfRated], profile({ weights: { value: 1, priority: 0.5 } }));

    for (const item of result.items) {
      expect(item.features.value).toBe("missing");
      expect(item.rank).toBeCloseTo(0.5 * 0.75);
      expect(item.reason).toContain("missing value");
    }
  });

  test("should compute the value input as the composite times one plus beta times alignment when goals exist", () => {
    const rated = issue("a-1", { metadata: { value: 8, effort: 2 } });
    const aligned = candidate(rated, { alignment: 0.5 });
    const unaligned = candidate({ ...rated, id: "a-2" });
    const settings = { ...DEFAULT_FEED_SETTINGS, beta: 2 };

    const result = feed([aligned, unaligned], profile({ weights: { value: 1 } }), { settings });
    const byKey = new Map(result.items.map((item) => [item.key, item]));

    expect(byKey.get(aligned.key)?.value).toBeCloseTo(4 * (1 + 2 * 0.5));
    expect(byKey.get(aligned.key)?.features.value).toBeCloseTo(Math.log(1 + 8) / Math.log(1 + 20));
    expect(byKey.get(unaligned.key)?.value).toBeCloseTo(4);
    expect(byKey.get(unaligned.key)?.features.value).toBeCloseTo(
      Math.log(1 + 4) / Math.log(1 + 20),
    );
  });

  test("should give a reason of the three largest weighted terms, largest first, when more terms count", () => {
    const busy = candidate(
      issue("a-1", {
        priority: 0,
        createdAt: "2026-11-16T00:00:00Z",
        metadata: { value: 20, effort: 1 },
      }),
      { waitsOnOwner: true, unblocks: 6, kind: "decision" },
    );
    const weights = {
      priority: 0.3,
      value: 0.1,
      owner: 0.2,
      unblocks: 0.25,
      age: 0.05,
      kind: 0.15,
    };

    const [item] = feed([busy], profile({ weights, kind_weights: { decision: 1 } })).items;

    expect(item?.reason).toEqual(["P0", "waits on you", "unblocks 6"]);
  });

  test.each([
    ["above 1", 1.5],
    ["below 0", -0.1],
    ["infinite", Number.POSITIVE_INFINITY],
    ["not a number", Number.NaN],
  ])("should reject the profile naming the key when a weight is %s", (_label, weight) => {
    const result = parseFeedProfile("focus", { weights: { unblocks: weight } });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.key).toBe("weights.unblocks");
  });

  test("should reject the profile naming the key when a kind weight is out of range", () => {
    const result = parseFeedProfile("focus", { kind_weights: { question: 2 } });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.key).toBe("kind_weights.question");
  });

  test("should accept every default profile when its weights are read back", () => {
    for (const shipped of DEFAULT_FEED_PROFILES) {
      const read = parseFeedProfile(shipped.name, {
        weights: shipped.weights,
        kind_weights: shipped.kindWeights,
        filter: shipped.filter,
        focus_limit: shipped.focusLimit,
      });
      expect(read.ok).toBe(true);
    }
  });
});

describe("the unblocks input", () => {
  test("should count the distinct open items reachable over blocks edges within the depth", () => {
    const issues = [
      issue("a-1"),
      issue("a-2", { dependencies: [{ type: "blocks", id: "a-1" }] }),
      issue("a-3", { dependencies: [{ type: "blocks", id: "a-1" }] }),
      issue("a-4", {
        dependencies: [
          { type: "blocks", id: "a-2" },
          { type: "blocks", id: "a-3" },
        ],
      }),
      issue("a-5", { dependencies: [{ type: "blocks", id: "a-4" }] }),
      issue("a-6", { status: "closed", dependencies: [{ type: "blocks", id: "a-1" }] }),
      issue("a-7", { dependencies: [{ type: "parent-child", id: "a-1" }] }),
    ];
    const graph = blocksGraph(issues);

    expect(unblocksCount("a-1", graph, 2)).toBe(3);
    expect(unblocksCount("a-1", graph, 3)).toBe(4);
    expect(unblocksCount("a-1", graph, 0)).toBe(0);
  });
});

describe("T-1.4 focus limit", () => {
  test("should return the first N items and one fold entry counting the rest when a focus limit is set", () => {
    const candidates = [0, 1, 2, 3, 4].map((p) =>
      candidate(issue(`a-${p}`, { priority: p as Issue["priority"] })),
    );

    const result = feed(candidates, profile({ focus_limit: 2 }));

    expect(keys(result)).toEqual([`${STORE}/a-0`, `${STORE}/a-1`]);
    expect(result.fold).toEqual({ count: 3 });
  });

  test("should show every item with no fold when the focus limit is off", () => {
    const candidates = [0, 1, 2].map((p) =>
      candidate(issue(`a-${p}`, { priority: p as Issue["priority"] })),
    );

    const result = feed(candidates, profile({ focus_limit: 0 }));

    expect(result.items).toHaveLength(3);
    expect(result.fold).toBeUndefined();
  });

  test("should reject the profile naming focus_limit when it is out of range", () => {
    const result = parseFeedProfile("focus", { focus_limit: 201 });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.key).toBe("focus_limit");
  });
});

describe("T-1.3 bury rules", () => {
  const buried = (target: FeedCandidate, rule: BuryEntry["rule"]): BuryEntry => ({
    key: target.key,
    store: target.store,
    rule,
    at: "2026-11-25T00:00:00Z",
  });

  const cases: [
    string,
    BuryEntry["rule"],
    Issue["priority"],
    Partial<Parameters<typeof rankFeed>[2]>,
  ][] = [
    ["a date that has passed", { kind: "until_date", date: "2026-11-30T00:00:00Z" }, 2, {}],
    ["a priority the item has risen to", { kind: "until_priority", priority: 1 }, 1, {}],
    [
      "a named issue that has closed",
      { kind: "until_closed", store: STORE, issue: "b-9" },
      2,
      { closed: (store, id) => store === STORE && id === "b-9" },
    ],
    [
      "a named decision that has been answered",
      { kind: "until_reviewed", decision: "held/d-1" },
      2,
      { reviewed: (decision) => decision === "held/d-1" },
    ],
  ];

  test.each(cases)(
    "should return the item with a resurfaced mark when its rule's condition holds: %s",
    (_label, rule, priority, options) => {
      const target = candidate(issue("a-1", { priority }));

      const result = feed([target], profile(), { buried: [buried(target, rule)], ...options });

      expect(keys(result)).toEqual([target.key]);
      expect(result.items[0]?.resurfaced).toEqual(rule);
      expect(result.buried).toBe(0);
    },
  );

  const held: [string, BuryEntry["rule"], Partial<Parameters<typeof rankFeed>[2]>][] = [
    ["a date still ahead", { kind: "until_date", date: "2026-12-05T00:00:00Z" }, {}],
    ["a priority not yet reached", { kind: "until_priority", priority: 1 }, {}],
    [
      "an issue still open",
      { kind: "until_closed", store: STORE, issue: "b-9" },
      { closed: () => false },
    ],
    ["a decision not yet answered", { kind: "until_reviewed", decision: "held/d-1" }, {}],
    ["forever", { kind: "forever" }, {}],
  ];

  test.each(held)(
    "should leave the item out and count it under buried while its rule's condition is false: %s",
    (_label, rule, options) => {
      const target = candidate(issue("a-1", { priority: 2 }));
      const other = candidate(issue("a-2"));

      const result = feed([target, other], profile(), {
        buried: [buried(target, rule)],
        ...options,
      });

      expect(keys(result)).toEqual([other.key]);
      expect(result.buried).toBe(1);
      expect(result.items[0]?.resurfaced).toBeUndefined();
    },
  );
});

describe("the sort mode", () => {
  test("should order by the listed fields, then the Review order, when the profile sorts", () => {
    const a = candidate(issue("a-1", { priority: 0, title: "zeta" }));
    const b = candidate(issue("a-2", { priority: 3, title: "alpha" }));
    const c = candidate(issue("a-3", { priority: 1, title: "alpha" }));

    const result = feed([a, b, c], profile({ mode: "sort", sort: ["title", "-priority"] }));

    expect(keys(result)).toEqual([b.key, c.key, a.key]);
  });
});
