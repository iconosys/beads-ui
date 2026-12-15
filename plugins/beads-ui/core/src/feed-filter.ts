import type { FeedCandidate } from "./feed.js";
import type { Result } from "./model.js";

/**
 * The feed's filter grammar: whitespace-separated `key<op>value` terms, ANDed, over every Beads
 * issue field, every metadata key by dotted path, and the feed's own keys. The core filter
 * (`filter.ts`) keeps its five keys for the board; this grammar is the feed's.
 */
export const FEED_FILTER_OPS = [":<=", ":>=", ":<", ":>", ":!", ":"] as const;
export type FeedFilterOp = (typeof FEED_FILTER_OPS)[number];

export type FeedFieldType = "string" | "number" | "date" | "set" | "boolean";

type Read = (candidate: FeedCandidate) => unknown;

const issueField =
  (read: (issue: NonNullable<FeedCandidate["entry"]["issue"]>) => unknown): Read =>
  (candidate) =>
    candidate.entry.issue === undefined ? undefined : read(candidate.entry.issue);

/** The Beads issue fields and the feed's own keys, by the name a filter uses. */
const FIELDS: Record<string, { type: FeedFieldType; read: Read }> = {
  id: { type: "string", read: issueField((issue) => issue.id) },
  title: { type: "string", read: (candidate) => candidate.entry.title },
  status: { type: "string", read: issueField((issue) => issue.status) },
  priority: { type: "number", read: (candidate) => candidate.entry.priority },
  type: { type: "string", read: issueField((issue) => issue.type) },
  assignee: { type: "string", read: issueField((issue) => issue.assignee) },
  owner: { type: "string", read: issueField((issue) => issue.owner) },
  parent: { type: "string", read: issueField((issue) => issue.parent) },
  description: { type: "string", read: issueField((issue) => issue.description) },
  design: { type: "string", read: issueField((issue) => issue.design) },
  acceptance: { type: "string", read: issueField((issue) => issue.acceptanceCriteria) },
  notes: { type: "string", read: issueField((issue) => issue.notes) },
  estimate: { type: "number", read: issueField((issue) => issue.estimatedMinutes) },
  created: { type: "date", read: (candidate) => candidate.entry.createdAt },
  updated: { type: "date", read: issueField((issue) => issue.updatedAt) },
  started: { type: "date", read: issueField((issue) => issue.startedAt) },
  closed: { type: "date", read: issueField((issue) => issue.closedAt) },
  due: { type: "date", read: issueField((issue) => issue.dueAt) },
  defer: { type: "date", read: issueField((issue) => issue.deferUntil) },
  label: { type: "set", read: issueField((issue) => issue.labels) },
  store: { type: "string", read: (candidate) => candidate.store },
  kind: { type: "string", read: (candidate) => candidate.kind },
  goal: { type: "set", read: (candidate) => candidate.entry.goals },
  waits: {
    type: "string",
    read: (candidate) => (candidate.waitsOnOwner ? "owner" : undefined),
  },
};

const PRESENCE_KEYS = ["has", "no"] as const;
const METADATA = "metadata.";

/** The values a key with a closed set of values accepts. */
const ENUMS: Record<string, readonly string[]> = {
  kind: ["decision", "blocker", "question", "goal-check", "task"],
  waits: ["owner"],
};

/** The metadata keys the open stores carry, by dotted path, with the type their values share. */
export interface FeedFilterSchema {
  metadata: ReadonlyMap<string, FeedFieldType>;
}

export interface FeedFilterTerm {
  /** The term as written. */
  text: string;
  key: string;
  op: FeedFilterOp;
  values: string[];
}

export interface FeedFilter {
  terms: FeedFilterTerm[];
}

export type FeedFilterError =
  | { kind: "malformed-term"; term: string; acceptedKeys: string[] }
  | { kind: "unknown-key"; term: string; key: string; acceptedKeys: string[] }
  | { kind: "type-mismatch"; term: string; key: string; message: string };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isNumeric = (value: unknown): boolean =>
  (typeof value === "number" && Number.isFinite(value)) ||
  (typeof value === "string" && /^-?\d+(\.\d+)?$/.test(value.trim()));

function typeOf(value: unknown): FeedFieldType {
  if (isNumeric(value)) return "number";
  if (typeof value === "boolean") return "boolean";
  if (Array.isArray(value)) return "set";
  return "string";
}

function leaves(value: Record<string, unknown>, prefix: string, out: Map<string, unknown[]>) {
  for (const [key, inner] of Object.entries(value)) {
    const path = `${prefix}${key}`;
    if (isRecord(inner)) leaves(inner, `${path}.`, out);
    else if (inner !== undefined && inner !== null)
      out.set(path, [...(out.get(path) ?? []), inner]);
  }
}

/** The metadata keys `candidates` carry and each key's type: one shared type, else string. */
export function feedFilterSchema(candidates: readonly FeedCandidate[]): FeedFilterSchema {
  const seen = new Map<string, unknown[]>();
  for (const candidate of candidates) {
    const metadata = candidate.entry.issue?.metadata;
    if (metadata !== undefined) leaves(metadata, "", seen);
  }
  const metadata = new Map<string, FeedFieldType>();
  for (const [path, values] of [...seen].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    const types = new Set(values.map(typeOf));
    metadata.set(path, types.size === 1 ? (types.values().next().value ?? "string") : "string");
  }
  return { metadata };
}

/** Every key a filter may name against `schema`, in the order a refusal lists them. */
export function acceptedFeedKeys(schema: FeedFilterSchema): string[] {
  return [
    ...Object.keys(FIELDS),
    ...PRESENCE_KEYS,
    ...[...schema.metadata.keys()].map((path) => `${METADATA}${path}`),
  ];
}

/** Splits `text` into terms without checking keys or values; a term with no operator is malformed. */
export function tokenizeFeedFilter(
  text: string,
): Result<FeedFilterTerm[], { kind: "malformed-term"; term: string }> {
  const terms: FeedFilterTerm[] = [];
  for (const term of text.split(/\s+/).filter((part) => part !== "")) {
    const colon = term.indexOf(":");
    if (colon <= 0) return { ok: false, error: { kind: "malformed-term", term } };
    const rest = term.slice(colon);
    const op = FEED_FILTER_OPS.find((candidate) => rest.startsWith(candidate)) ?? ":";
    const values = rest
      .slice(op.length)
      .split(",")
      .filter((value) => value !== "");
    if (values.length === 0) return { ok: false, error: { kind: "malformed-term", term } };
    terms.push({ text: term, key: term.slice(0, colon), op, values });
  }
  return { ok: true, value: terms };
}

const RELATIVE = /^(\d+)([hdw])$/;
const SPAN_MS: Record<string, number> = { h: 3_600_000, d: 86_400_000, w: 604_800_000 };

const isDateValue = (value: string): boolean =>
  RELATIVE.test(value) || !Number.isNaN(Date.parse(value));

function typeFor(key: string, schema: FeedFilterSchema): FeedFieldType | undefined {
  if (key.startsWith(METADATA)) return schema.metadata.get(key.slice(METADATA.length));
  return FIELDS[key]?.type;
}

function checkTerm(term: FeedFilterTerm, schema: FeedFilterSchema): FeedFilterError | undefined {
  const mismatch = (message: string): FeedFilterError => ({
    kind: "type-mismatch",
    term: term.text,
    key: term.key,
    message: `${term.text}: ${message}`,
  });
  const unknown = (key: string): FeedFilterError => ({
    kind: "unknown-key",
    term: term.text,
    key,
    acceptedKeys: acceptedFeedKeys(schema),
  });
  if ((PRESENCE_KEYS as readonly string[]).includes(term.key)) {
    if (term.op !== ":") return mismatch(`${term.key} takes ${term.key}:<key>`);
    const missing = term.values.find((value) => typeFor(value, schema) === undefined);
    return missing === undefined ? undefined : unknown(missing);
  }
  const type = typeFor(term.key, schema);
  if (type === undefined) return unknown(term.key);
  const ordered = term.op !== ":" && term.op !== ":!";
  if (ordered && term.values.length > 1) return mismatch("a comparison takes one value");
  if (ordered && type !== "number" && type !== "date") {
    return mismatch(`${term.key} is a ${type} field and takes : or :! only`);
  }
  if (type === "date" && !ordered)
    return mismatch(`${term.key} is a date and takes <, <=, > or >=`);
  if (type === "number") {
    const bad = term.values.find((value) => !isNumeric(value));
    if (bad !== undefined) return mismatch(`${term.key} is a number, not ${JSON.stringify(bad)}`);
  }
  if (type === "date") {
    const bad = term.values.find((value) => !isDateValue(value));
    if (bad !== undefined) {
      return mismatch(
        `${term.key} is a date (2026-12-01, or 7d, 12h, 2w ago), not ${JSON.stringify(bad)}`,
      );
    }
  }
  if (type === "boolean") {
    const bad = term.values.find((value) => value !== "true" && value !== "false");
    if (bad !== undefined)
      return mismatch(`${term.key} takes true or false, not ${JSON.stringify(bad)}`);
  }
  const allowed = ENUMS[term.key];
  if (allowed !== undefined) {
    const bad = term.values.find((value) => !allowed.includes(value));
    if (bad !== undefined) {
      return mismatch(`${term.key} takes ${allowed.join(", ")}, not ${JSON.stringify(bad)}`);
    }
  }
  return undefined;
}

/**
 * Parses `text` against the keys the open stores carry. An unknown key, a malformed term or a
 * value of the wrong type refuses the whole filter, naming the term; nothing is ignored.
 */
export function parseFeedFilter(
  text: string,
  schema: FeedFilterSchema,
): Result<FeedFilter, FeedFilterError> {
  const tokens = tokenizeFeedFilter(text);
  if (!tokens.ok) {
    return {
      ok: false,
      error: { ...tokens.error, acceptedKeys: acceptedFeedKeys(schema) },
    };
  }
  for (const term of tokens.value) {
    const error = checkTerm(term, schema);
    if (error !== undefined) return { ok: false, error };
  }
  return { ok: true, value: { terms: tokens.value } };
}

function readKey(candidate: FeedCandidate, key: string): unknown {
  if (!key.startsWith(METADATA)) return FIELDS[key]?.read(candidate);
  let value: unknown = candidate.entry.issue?.metadata;
  for (const part of key.slice(METADATA.length).split(".")) {
    if (!isRecord(value)) return undefined;
    value = value[part];
  }
  return value;
}

const isPresent = (value: unknown): boolean =>
  value !== undefined &&
  value !== null &&
  value !== "" &&
  !(Array.isArray(value) && value.length === 0);

function compare(have: number, op: FeedFilterOp, want: number): boolean {
  switch (op) {
    case ":<":
      return have < want;
    case ":<=":
      return have <= want;
    case ":>":
      return have > want;
    case ":>=":
      return have >= want;
    default:
      return have === want;
  }
}

/** `updated:<7d` reads "updated less than 7 days ago", so a relative value compares ages. */
function compareDate(have: number, op: FeedFilterOp, value: string, now: number): boolean {
  const relative = RELATIVE.exec(value);
  if (relative === null) return compare(have, op, Date.parse(value));
  const age = now - have;
  const span = Number(relative[1]) * (SPAN_MS[relative[2] ?? "d"] ?? 0);
  return compare(age, op, span);
}

function matchesTerm(
  candidate: FeedCandidate,
  term: FeedFilterTerm,
  schema: FeedFilterSchema,
  now: number,
) {
  if (term.key === "has") return term.values.some((key) => isPresent(readKey(candidate, key)));
  if (term.key === "no") return term.values.every((key) => !isPresent(readKey(candidate, key)));
  const type = typeFor(term.key, schema) ?? "string";
  const value = readKey(candidate, term.key);
  if (type === "set") {
    const have = Array.isArray(value) ? value.map(String) : [];
    const any = term.values.some((wanted) => have.includes(wanted));
    return term.op === ":!" ? !any : any;
  }
  if (!isPresent(value)) return term.op === ":!";
  if (type === "date") {
    const have = Date.parse(String(value));
    return !Number.isNaN(have) && compareDate(have, term.op, term.values[0] ?? "", now);
  }
  if (type === "number") {
    const have = Number(value);
    if (term.op === ":!") return !term.values.some((wanted) => Number(wanted) === have);
    if (term.op === ":") return term.values.some((wanted) => Number(wanted) === have);
    return compare(have, term.op, Number(term.values[0]));
  }
  const any = term.values.includes(String(value));
  return term.op === ":!" ? !any : any;
}

/** The candidates every term of `filter` keeps; `now` (epoch ms) anchors relative dates. */
export function applyFeedFilter(
  candidates: readonly FeedCandidate[],
  filter: FeedFilter,
  schema: FeedFilterSchema,
  now: number,
): FeedCandidate[] {
  return candidates.filter((candidate) =>
    filter.terms.every((term) => matchesTerm(candidate, term, schema, now)),
  );
}

export function describeFeedFilterError(error: FeedFilterError): string {
  switch (error.kind) {
    case "malformed-term":
      return `"${error.term}" is not key:value; accepted keys: ${error.acceptedKeys.join(", ")}`;
    case "unknown-key":
      return `"${error.term}" names ${JSON.stringify(error.key)}, which no open store carries; accepted keys: ${error.acceptedKeys.join(", ")}`;
    case "type-mismatch":
      return error.message;
  }
}
