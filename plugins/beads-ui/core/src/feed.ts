import {
  applyFeedFilter,
  type FeedFilterError,
  feedFilterSchema,
  parseFeedFilter,
} from "./feed-filter.js";
import type { Issue, Result } from "./model.js";
import { compareQueueEntries, type ReviewQueueEntry } from "./review-queue.js";

/**
 * The mobile review feed's ranking (feed design D-2): a weighted sum of bounded features over an
 * item's Beads fields, ties broken by the Review queue's own order, so a profile with every weight
 * at zero is today's Review order.
 */
export const FEED_KINDS = ["decision", "blocker", "question", "goal-check", "task"] as const;
export type FeedKind = (typeof FEED_KINDS)[number];

export const FEED_FEATURES = [
  "priority",
  "value",
  "owner",
  "unblocks",
  "age",
  "due",
  "kind",
] as const;
export type FeedFeature = (typeof FEED_FEATURES)[number];

/** An item the feed may show, as the server assembles it from a store or the review source. */
export interface FeedCandidate {
  /** Stable across reads: `<store>/<issue id>` or `held/<item>`. */
  key: string;
  kind: FeedKind;
  /** The allowlisted repository the item comes from. */
  store: string;
  /** The Review queue's entry for the item, whose order breaks every tie. */
  entry: ReviewQueueEntry;
  waitsOnOwner: boolean;
  /** When the item started waiting on the owner; its creation time when absent. */
  waitingSince?: string;
  /** The goals design's alignment A_i, 0 to 1; 0 where no goal is known. */
  alignment?: number;
  /** Open items it unblocks within `blocks_depth` (unblocksCount), or no data. */
  unblocks: number | "no-data";
}

export type FeedFeatureValue = number | "missing";

export type BuryRule =
  | { kind: "until_date"; date: string }
  | { kind: "until_priority"; priority: number }
  | { kind: "until_closed"; store: string; issue: string }
  | { kind: "until_reviewed"; decision: string }
  | { kind: "forever" };

export interface BuryEntry {
  key: string;
  /** The store of the buried item. */
  store: string;
  rule: BuryRule;
  at: string;
}

export interface FeedItem {
  key: string;
  kind: FeedKind;
  store: string;
  title: string;
  priority?: number;
  entry: ReviewQueueEntry;
  features: Record<FeedFeature, FeedFeatureValue>;
  /** The value input V_i = C_i (1 + beta A_i), when the composite is known. */
  value?: number;
  unblocks: number | "no-data";
  rank: number;
  /** Up to three largest weighted terms, largest first, then a "missing <feature>" per missing one. */
  reason: string[];
  waitsOnOwner: boolean;
  /** The bury rule that just released it. */
  resurfaced?: BuryRule;
}

export type FeedWeights = Record<FeedFeature, number>;
export type FeedKindWeights = Record<FeedKind, number>;

export interface FeedProfile {
  name: string;
  mode: "score" | "sort";
  weights: FeedWeights;
  kindWeights: FeedKindWeights;
  filter: string;
  /** Show the first N and fold the rest; 0 shows everything. */
  focusLimit: number;
  /** For `mode = "sort"`: filter keys, `-` first for descending. */
  sort: string[];
}

/** The `[feed.value]` and `[feed.features]` defaults of the feed design's configuration. */
export interface FeedSettings {
  valueSource: "composite" | "metadata";
  valueKey: string;
  valueCap: number;
  beta: number;
  unblocksCap: number;
  blocksDepth: number;
  ageCapDays: number;
  dueWindowDays: number;
}

export const DEFAULT_FEED_SETTINGS: FeedSettings = {
  valueSource: "composite",
  valueKey: "score",
  valueCap: 20,
  beta: 1.0,
  unblocksCap: 16,
  blocksDepth: 3,
  ageCapDays: 30,
  dueWindowDays: 7,
};

const DEFAULT_WEIGHTS: FeedWeights = {
  priority: 0.3,
  value: 0.25,
  owner: 0.2,
  unblocks: 0.15,
  age: 0.05,
  due: 0.05,
  kind: 0,
};

const DEFAULT_KIND_WEIGHTS: FeedKindWeights = {
  decision: 1,
  blocker: 0.9,
  question: 0.6,
  "goal-check": 0.5,
  task: 0.3,
};

/** The three profiles every deployment starts with. */
export const DEFAULT_FEED_PROFILES: readonly FeedProfile[] = [
  {
    name: "focus",
    mode: "score",
    weights: DEFAULT_WEIGHTS,
    kindWeights: DEFAULT_KIND_WEIGHTS,
    filter: "waits:owner",
    focusLimit: 12,
    sort: [],
  },
  {
    name: "all-review",
    mode: "score",
    weights: DEFAULT_WEIGHTS,
    kindWeights: DEFAULT_KIND_WEIGHTS,
    filter: "kind:decision,blocker,question,goal-check",
    focusLimit: 0,
    sort: [],
  },
  {
    name: "my-tasks",
    mode: "score",
    weights: DEFAULT_WEIGHTS,
    kindWeights: DEFAULT_KIND_WEIGHTS,
    filter: "kind:task",
    focusLimit: 0,
    sort: [],
  },
];

export interface ProfileError {
  kind: "invalid-profile";
  /** The offending key, dotted: `weights.priority`, `focus_limit`. */
  key: string;
  message: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function weightTable<K extends string>(
  value: unknown,
  table: string,
  keys: readonly K[],
): Result<Record<K, number>, ProfileError> {
  const out = Object.fromEntries(keys.map((key) => [key, 0])) as Record<K, number>;
  if (value === undefined) return { ok: true, value: out };
  if (!isRecord(value)) {
    return {
      ok: false,
      error: { kind: "invalid-profile", key: table, message: `${table} must be a table` },
    };
  }
  for (const [key, weight] of Object.entries(value)) {
    const name = `${table}.${key}`;
    if (!(keys as readonly string[]).includes(key)) {
      return {
        ok: false,
        error: {
          kind: "invalid-profile",
          key: name,
          message: `${name} is not one of ${keys.join(", ")}`,
        },
      };
    }
    if (typeof weight !== "number" || !Number.isFinite(weight) || weight < 0 || weight > 1) {
      return {
        ok: false,
        error: {
          kind: "invalid-profile",
          key: name,
          message: `${name} must be a finite number from 0 to 1, not ${String(weight)}`,
        },
      };
    }
    out[key as K] = weight;
  }
  return { ok: true, value: out };
}

const invalid = (key: string, message: string): Result<never, ProfileError> => ({
  ok: false,
  error: { kind: "invalid-profile", key, message },
});

/**
 * A profile from its TOML table or state-file copy (`weights`, `kind_weights`, `filter`, `mode`,
 * `focus_limit`, `sort`). A value out of range rejects the profile and names its key.
 */
export function parseFeedProfile(name: string, value: unknown): Result<FeedProfile, ProfileError> {
  if (!isRecord(value)) return invalid(name, `profile ${name} must be a table`);
  const weights = weightTable(value.weights, "weights", FEED_FEATURES);
  if (!weights.ok) return weights;
  const kindWeights = weightTable(value.kind_weights, "kind_weights", FEED_KINDS);
  if (!kindWeights.ok) return kindWeights;
  const mode = value.mode ?? "score";
  if (mode !== "score" && mode !== "sort") return invalid("mode", `mode must be "score" or "sort"`);
  const filter = value.filter ?? "";
  if (typeof filter !== "string") return invalid("filter", "filter must be a string");
  const focusLimit = value.focus_limit ?? 0;
  if (
    typeof focusLimit !== "number" ||
    !Number.isInteger(focusLimit) ||
    focusLimit < 0 ||
    focusLimit > 200
  ) {
    return invalid(
      "focus_limit",
      `focus_limit must be an integer from 0 to 200, not ${String(focusLimit)}`,
    );
  }
  const sort = value.sort ?? [];
  if (
    !Array.isArray(sort) ||
    sort.some((key) => typeof key !== "string" || key === "" || key === "-")
  ) {
    return invalid("sort", "sort must be a list of filter keys");
  }
  return {
    ok: true,
    value: {
      name,
      mode,
      weights: weights.value,
      kindWeights: kindWeights.value,
      filter,
      focusLimit,
      sort: sort as string[],
    },
  };
}

/** Who waits on whom over blocks edges; built by blocksGraph. */
export interface BlocksGraph {
  /** The open issues that list `id` as a blocks dependency. */
  dependents(id: string): readonly string[];
  /**
   * Whether `id` has a blocks edge to an issue the graph was not given, such as one in a store
   * this deployment may not read, or an `external:` reference.
   */
  crossesUnread(id: string): boolean;
}

/**
 * Who each issue unblocks: an issue listing `{type: "blocks", id: X}` waits on X, so it is one of
 * X's dependents. Only open dependents count. `issues` is every issue the deployment may read,
 * closed ones included, so an edge to any other id is an edge into what it cannot read.
 */
export function blocksGraph(issues: readonly Issue[]): BlocksGraph {
  const known = new Set(issues.map((issue) => issue.id));
  const dependents = new Map<string, string[]>();
  const crossing = new Set<string>();
  for (const issue of issues) {
    for (const dependency of issue.dependencies) {
      if (dependency.type !== "blocks") continue;
      if (!known.has(dependency.id)) crossing.add(issue.id);
      if (issue.status === "closed") continue;
      dependents.set(dependency.id, [...(dependents.get(dependency.id) ?? []), issue.id]);
    }
  }
  return {
    dependents: (id) => dependents.get(id) ?? [],
    crossesUnread: (id) => crossing.has(id),
  };
}

/**
 * The distinct open items reachable from `id` over blocks edges within `depth` steps, or no data
 * when `id` has a blocks edge into what the deployment cannot read, never a count of zero.
 */
export function unblocksCount(id: string, graph: BlocksGraph, depth: number): number | "no-data" {
  if (graph.crossesUnread(id)) return "no-data";
  const seen = new Set<string>([id]);
  let frontier = [id];
  for (let step = 0; step < depth && frontier.length > 0; step++) {
    const next: string[] = [];
    for (const node of frontier) {
      for (const dependent of graph.dependents(node)) {
        if (seen.has(dependent)) continue;
        seen.add(dependent);
        next.push(dependent);
      }
    }
    frontier = next;
  }
  return seen.size - 1;
}

const DAY_MS = 86_400_000;

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

const timeOf = (text: string | undefined): number | undefined => {
  if (text === undefined || text === "") return undefined;
  const ms = Date.parse(text);
  return Number.isNaN(ms) ? undefined : ms;
};

/** C_i: value over effort from the curation metadata, or the deployment's named metadata score. */
function compositeOf(entry: ReviewQueueEntry, settings: FeedSettings): number | undefined {
  if (settings.valueSource === "metadata") {
    const raw = entry.issue?.metadata?.[settings.valueKey];
    const value =
      typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw) : Number.NaN;
    return Number.isFinite(value) && value >= 0 ? value : undefined;
  }
  if (entry.impact === undefined || entry.size === undefined || entry.size <= 0) return undefined;
  return entry.impact / entry.size;
}

const round = (value: number): string => String(Math.round(value * 10) / 10);

function features(
  candidate: FeedCandidate,
  profile: FeedProfile,
  settings: FeedSettings,
  now: number,
): {
  values: Record<FeedFeature, FeedFeatureValue>;
  labels: Record<FeedFeature, string>;
  value?: number;
} {
  const { entry } = candidate;
  const composite = compositeOf(entry, settings);
  const value =
    composite === undefined
      ? undefined
      : composite * (1 + settings.beta * clamp01(candidate.alignment ?? 0));
  const since = timeOf(candidate.waitingSince ?? entry.createdAt);
  const days = since === undefined ? undefined : Math.max(0, (now - since) / DAY_MS);
  const due = timeOf(entry.issue?.dueAt);
  const dueIn = due === undefined ? undefined : (due - now) / DAY_MS;
  const values: Record<FeedFeature, FeedFeatureValue> = {
    priority: entry.priority === undefined ? "missing" : clamp01((4 - entry.priority) / 4),
    value:
      value === undefined
        ? "missing"
        : Math.min(1, Math.log(1 + value) / Math.log(1 + settings.valueCap)),
    owner: candidate.waitsOnOwner ? 1 : 0,
    unblocks:
      candidate.unblocks === "no-data"
        ? "missing"
        : Math.min(1, Math.log2(1 + candidate.unblocks) / Math.log2(1 + settings.unblocksCap)),
    age: days === undefined ? "missing" : Math.min(1, days / settings.ageCapDays),
    due: dueIn === undefined ? 0 : dueIn <= 0 ? 1 : clamp01(1 - dueIn / settings.dueWindowDays),
    kind: profile.kindWeights[candidate.kind],
  };
  const labels: Record<FeedFeature, string> = {
    priority: `P${entry.priority ?? "?"}`,
    value: `value ${value === undefined ? "?" : round(value)}`,
    owner: "waits on you",
    unblocks: `unblocks ${candidate.unblocks}`,
    age: `waiting ${days === undefined ? "?" : Math.floor(days)} d`,
    due:
      dueIn !== undefined && dueIn <= 0
        ? "overdue"
        : `due in ${dueIn === undefined ? "?" : Math.ceil(dueIn)} d`,
    kind: candidate.kind,
  };
  return { values, labels, ...(value === undefined ? {} : { value }) };
}

/** One candidate scored under `profile`: its features, rank and reason. */
export function scoreFeedItem(
  candidate: FeedCandidate,
  profile: FeedProfile,
  settings: FeedSettings,
  now: number,
): FeedItem {
  const { values, labels, value } = features(candidate, profile, settings, now);
  const terms = FEED_FEATURES.map((feature) => {
    const f = values[feature];
    return { feature, weighted: f === "missing" ? 0 : profile.weights[feature] * f };
  });
  const rank = terms.reduce((sum, term) => sum + term.weighted, 0);
  const top = terms
    .filter((term) => term.weighted > 0)
    .sort((a, b) => b.weighted - a.weighted)
    .slice(0, 3)
    .map((term) => labels[term.feature]);
  const missing = FEED_FEATURES.filter((feature) => values[feature] === "missing").map(
    (feature) => `missing ${feature}`,
  );
  const item: FeedItem = {
    key: candidate.key,
    kind: candidate.kind,
    store: candidate.store,
    title: candidate.entry.title,
    entry: candidate.entry,
    features: values,
    unblocks: candidate.unblocks,
    rank,
    reason: [...top, ...missing],
    waitsOnOwner: candidate.waitsOnOwner,
  };
  if (candidate.entry.priority !== undefined) item.priority = candidate.entry.priority;
  if (value !== undefined) item.value = value;
  return item;
}

/** Score mode: rank highest first, then the Review queue's order. */
export function compareFeedItems(a: FeedItem, b: FeedItem): number {
  return b.rank - a.rank || compareQueueEntries(a.entry, b.entry);
}

/** What a bury rule reads: the item's current priority, and which issues and decisions are done. */
export interface BuryContext {
  now: number;
  closed?: (store: string, issue: string) => boolean;
  reviewed?: (decision: string) => boolean;
}

/** Whether `rule` releases an item whose current priority is `priority`. */
export function buryReleased(
  rule: BuryRule,
  priority: number | undefined,
  context: BuryContext,
): boolean {
  switch (rule.kind) {
    case "until_date": {
      const at = timeOf(rule.date);
      return at !== undefined && context.now >= at;
    }
    case "until_priority":
      return priority !== undefined && priority <= rule.priority;
    case "until_closed":
      return context.closed?.(rule.store, rule.issue) ?? false;
    case "until_reviewed":
      return context.reviewed?.(rule.decision) ?? false;
    case "forever":
      return false;
  }
}

export interface FeedOptions {
  settings?: FeedSettings;
  /** Epoch milliseconds, for age, due and relative dates. */
  now: number;
  buried?: readonly BuryEntry[];
  closed?: BuryContext["closed"];
  reviewed?: BuryContext["reviewed"];
}

export interface FeedFold {
  /** Items below the focus limit. */
  count: number;
}

export interface Feed {
  items: FeedItem[];
  /** One entry for everything past the focus limit; absent when nothing is folded. */
  fold?: FeedFold;
  /** Items a bury rule still holds out of the feed. */
  buried: number;
}

function sortCompare(keys: readonly string[]): (a: FeedItem, b: FeedItem) => number {
  const fieldOf = (item: FeedItem, key: string): unknown => {
    if (key.startsWith("metadata.")) {
      let value: unknown = item.entry.issue?.metadata;
      for (const part of key.slice("metadata.".length).split(".")) {
        value = isRecord(value) ? value[part] : undefined;
      }
      return value;
    }
    const issue = item.entry.issue as (Issue & Record<string, unknown>) | undefined;
    if (key === "store") return item.store;
    if (key === "kind") return item.kind;
    if (key === "priority") return item.priority;
    if (key === "title") return item.title;
    if (key === "created") return item.entry.createdAt;
    if (key === "updated") return issue?.updatedAt;
    if (key === "due") return issue?.dueAt;
    return issue?.[key];
  };
  return (a, b) => {
    for (const raw of keys) {
      const descending = raw.startsWith("-");
      const key = descending ? raw.slice(1) : raw;
      const x = fieldOf(a, key);
      const y = fieldOf(b, key);
      if (x === y) continue;
      if (x === undefined) return 1;
      if (y === undefined) return -1;
      const order =
        typeof x === "number" && typeof y === "number" ? x - y : String(x) < String(y) ? -1 : 1;
      if (order !== 0) return descending ? -order : order;
    }
    return compareQueueEntries(a.entry, b.entry);
  };
}

/**
 * The feed under `profile`: filtered, bury rules applied, scored and ordered, then cut at the
 * focus limit. A filter that does not parse against the candidates' keys refuses the feed.
 */
export function rankFeed(
  candidates: readonly FeedCandidate[],
  profile: FeedProfile,
  options: FeedOptions,
): Result<Feed, FeedFilterError> {
  const settings = options.settings ?? DEFAULT_FEED_SETTINGS;
  const schema = feedFilterSchema(candidates);
  const parsed = parseFeedFilter(profile.filter, schema);
  if (!parsed.ok) return parsed;
  const kept = applyFeedFilter(candidates, parsed.value, schema, options.now);
  const rules = new Map((options.buried ?? []).map((entry) => [entry.key, entry.rule]));
  const context: BuryContext = {
    now: options.now,
    ...(options.closed === undefined ? {} : { closed: options.closed }),
    ...(options.reviewed === undefined ? {} : { reviewed: options.reviewed }),
  };
  let buried = 0;
  const items: FeedItem[] = [];
  for (const candidate of kept) {
    const rule = rules.get(candidate.key);
    if (rule !== undefined && !buryReleased(rule, candidate.entry.priority, context)) {
      buried++;
      continue;
    }
    const item = scoreFeedItem(candidate, profile, settings, options.now);
    if (rule !== undefined) item.resurfaced = rule;
    items.push(item);
  }
  items.sort(profile.mode === "sort" ? sortCompare(profile.sort) : compareFeedItems);
  if (profile.focusLimit === 0 || items.length <= profile.focusLimit) {
    return { ok: true, value: { items, buried } };
  }
  return {
    ok: true,
    value: {
      items: items.slice(0, profile.focusLimit),
      fold: { count: items.length - profile.focusLimit },
      buried,
    },
  };
}
