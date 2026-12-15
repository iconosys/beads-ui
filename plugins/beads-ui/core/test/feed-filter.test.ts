import { describe, expect, test } from "claude-code/testing";
import {
  type FeedCandidate,
  type FeedFilterError,
  feedFilterSchema,
  type Issue,
  parseFeedFilter,
  parseFeedProfile,
  rankFeed,
  taskEntry,
} from "../src/index.js";
import { unwrap } from "./helpers.js";

const NOW = Date.parse("2026-12-01T00:00:00Z");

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

const candidate = (source: Issue, extra: Partial<FeedCandidate> = {}): FeedCandidate => ({
  key: `${extra.store ?? "myproject"}/${source.id}`,
  kind: "task",
  store: "myproject",
  entry: taskEntry({ issue: source, repo: extra.store ?? "myproject" }),
  waitsOnOwner: false,
  unblocks: 0,
  ...extra,
});

/** The fixture store: one issue per field a filter can test, the rest left at their defaults. */
const STORE: FeedCandidate[] = [
  candidate(
    issue("a-1", {
      priority: 0,
      status: "blocked",
      labels: ["review"],
      assignee: "user",
      metadata: { value: 13, effort: 3, area: { team: "web" } },
      updatedAt: "2026-11-29T00:00:00Z",
      dueAt: "2026-12-03T00:00:00Z",
    }),
    { waitsOnOwner: true, kind: "decision" },
  ),
  candidate(
    issue("a-2", {
      priority: 1,
      labels: ["review", "wontfix"],
      metadata: { value: "8", area: { team: "core" } },
      updatedAt: "2026-11-10T00:00:00Z",
    }),
  ),
  candidate(
    issue("a-3", {
      priority: 3,
      status: "in_progress",
      type: "bug",
      metadata: { value: 2, effort: 1 },
    }),
    {
      store: "other-repo",
    },
  ),
  candidate(issue("a-4", { priority: 4, metadata: { flagged: true } })),
];

const matching = (text: string): string[] => {
  const feed = unwrap(
    rankFeed(STORE, unwrap(parseFeedProfile("test", { filter: text })), { now: NOW }),
  );
  return feed.items.map((item) => item.entry.task ?? "").sort();
};

const refusal = (text: string): FeedFilterError => {
  const parsed = parseFeedFilter(text, feedFilterSchema(STORE));
  if (parsed.ok) throw new Error(`expected ${text} to be refused`);
  return parsed.error;
};

describe("T-1.2 filter grammar over every field", () => {
  test.each([
    ["priority:<=1", ["a-1", "a-2"]],
    ["priority:<1", ["a-1"]],
    ["priority:>3", ["a-4"]],
    ["priority:>=3", ["a-3", "a-4"]],
    ["priority:1,3", ["a-2", "a-3"]],
    ["priority:!0", ["a-2", "a-3", "a-4"]],
    ["status:open,blocked", ["a-1", "a-2", "a-4"]],
    ["status:!open", ["a-1", "a-3"]],
    ["type:bug", ["a-3"]],
    ["label:review", ["a-1", "a-2"]],
    ["label:!wontfix", ["a-1", "a-3", "a-4"]],
    ["metadata.value:>=8", ["a-1", "a-2"]],
    ["metadata.value:<8", ["a-3"]],
    ["metadata.area.team:web", ["a-1"]],
    ["metadata.flagged:true", ["a-4"]],
    ["has:metadata.effort", ["a-1", "a-3"]],
    ["no:assignee", ["a-2", "a-3", "a-4"]],
    ["has:assignee", ["a-1"]],
    ["store:other-repo", ["a-3"]],
    ["kind:decision", ["a-1"]],
    ["waits:owner", ["a-1"]],
    ["updated:<7d", ["a-1"]],
    ["updated:>7d", ["a-2", "a-3", "a-4"]],
    ["due:<2026-12-05", ["a-1"]],
    ["label:review priority:>0", ["a-2"]],
  ])("should apply %s with the comparison its operator names", (text, expected) => {
    expect(matching(text)).toEqual(expected);
  });
});

describe("T-1.2 refusals", () => {
  test("should refuse a metadata key no open store carries and list the accepted keys", () => {
    const error = refusal("metadata.colour:red");

    expect(error.kind).toBe("unknown-key");
    if (error.kind !== "unknown-key") return;
    expect(error.key).toBe("metadata.colour");
    expect(error.acceptedKeys).toEqual(
      expect.arrayContaining([
        "priority",
        "label",
        "metadata.value",
        "metadata.area.team",
        "metadata.effort",
      ]),
    );
    expect(error.acceptedKeys).not.toContain("metadata.colour");
  });

  test("should refuse a field name the grammar does not know and list the accepted keys", () => {
    const error = refusal("colour:red");

    expect(error.kind).toBe("unknown-key");
    if (error.kind === "unknown-key") expect(error.acceptedKeys).toContain("status");
  });

  test("should refuse a has: term naming a key no store carries", () => {
    expect(refusal("has:metadata.colour")).toMatchObject({
      kind: "unknown-key",
      key: "metadata.colour",
    });
  });

  test.each([
    ["priority:<=high"],
    ["metadata.value:>=lots"],
    ["status:<open"],
    ["updated:<soon"],
    ["metadata.flagged:maybe"],
    ["kind:epic"],
  ])(
    "should refuse %s and name the term when its value does not match the field's type",
    (text) => {
      const error = refusal(`label:review ${text}`);

      expect(error).toMatchObject({ kind: "type-mismatch", term: text });
      if (error.kind === "type-mismatch") expect(error.message).toContain(text);
    },
  );

  test("should refuse the feed rather than ignore the term when a profile's filter does not parse", () => {
    const result = rankFeed(
      STORE,
      unwrap(parseFeedProfile("test", { filter: "priority:<=high" })),
      { now: NOW },
    );

    expect(result.ok).toBe(false);
  });
});
