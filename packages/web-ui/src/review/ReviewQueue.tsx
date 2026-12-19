import {
  commandForPress,
  type DecisionOptionsOutput,
  isReviewBlocked,
  type Keymap,
  optionCardMode,
  optionsForItem,
  parseDecisionOptions,
  type QueueFilters,
  REVIEW_QUEUE_FILTER_KEYS,
  type ReviewAction,
  type ReviewQueueEntry,
  type ReviewQueueFilterKey,
  type ReviewQueueSort,
  type ReviewQueueState,
  reviewFilterValues,
  reviewQueueView,
} from "@beads-ui/core";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { PromptComposer } from "../composer/PromptComposer.tsx";
import { BulkApprove, type BulkItem } from "./BulkApprove.tsx";
import { HeldAnswer } from "./HeldAnswer.tsx";
import { ReviewContext } from "./ReviewContext.tsx";
import type { BodyRead, ReviewActions } from "./types.ts";
import { UnblockForm } from "./UnblockForm.tsx";
import "./review.css";

/** The Review view's own commands, beside core's defaults, for the key map. */
export const REVIEW_SHORTCUTS = [
  { command: "review.list", label: "Back to the list", key: "u" },
  { command: "review.select", label: "Select for approve recommendations", key: "x" },
] as const;

const SECTION_LABELS: Readonly<Record<ReviewAction, string>> = {
  answer: "Answer",
  unblock: "Unblock",
  prompt: "Prompt",
};

const FILTER_LABELS: Readonly<Record<ReviewQueueFilterKey, string>> = {
  epic: "Epic",
  goal: "Goal",
  type: "Type",
  size: "Size",
  owner: "Owner",
  repo: "Repository",
  outcome: "Outcome label",
  priority: "Priority",
  impact: "Impact (Beads value)",
  "blocked-state": "Blocked state",
};

const PAGE_SIZE = 15;
const ORDER_STORAGE = "beads-ui.review-order";

function storedOrder(): string[] {
  try {
    const keys: unknown = JSON.parse(window.localStorage.getItem(ORDER_STORAGE) ?? "[]");
    return Array.isArray(keys) ? keys.filter((key): key is string => typeof key === "string") : [];
  } catch {
    return [];
  }
}

function saveOrder(keys: string[]) {
  try {
    window.localStorage.setItem(ORDER_STORAGE, JSON.stringify(keys));
  } catch {
    return;
  }
}

function filterLabel(key: ReviewQueueFilterKey, value: string) {
  if (value === "unrated" && (key === "priority" || key === "impact")) return "Unrated";
  if (key === "priority") return `P${value}`;
  if (key === "blocked-state") return value === "blocked" ? "Blocked" : "Unblocked";
  return value;
}

/** The options command's output as the view reads it. */
export type OptionsRead =
  | { state: "loading" }
  | { state: "ok"; output: DecisionOptionsOutput }
  | { state: "failed"; problem: string };

/**
 * The options command's stdout as the view reads it: output the decision-options model refuses as
 * a whole names the field at fault, and every item then falls back to its Markdown body.
 */
export function readOptionsOutput(stdout: string): OptionsRead {
  const parsed = parseDecisionOptions(stdout);
  return parsed.ok
    ? { state: "ok", output: parsed.value }
    : {
        state: "failed",
        problem: `the options command's ${parsed.error.field}: ${parsed.error.problem}`,
      };
}

export interface ReviewQueueProps {
  state: ReviewQueueState;
  /** The filters chosen; the app writes them into the URL. */
  onFilters(filters: QueueFilters): void;
  options: OptionsRead;
  /** Why held items are not read at all (no `[review] command`), when they are not. */
  heldUnset?: string;
  actions: ReviewActions;
  keymap: Keymap;
  issueHref?: (entry: ReviewQueueEntry) => string | undefined;
  pollMs?: number;
}

function valuesFor(entries: readonly ReviewQueueEntry[], key: ReviewQueueFilterKey): string[] {
  const values = [...new Set(entries.flatMap((entry) => reviewFilterValues(entry, key)))];
  if (key === "impact") {
    return values.sort((a, b) => (Number(b) || 0) - (Number(a) || 0));
  }
  return values.sort();
}

const isTextField = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement &&
  (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));

/** The decisions an entry carries as cards, when every one has a recommendation to approve. */
function approvable(entry: ReviewQueueEntry, options: OptionsRead) {
  if (options.state !== "ok" || entry.item === undefined) return undefined;
  const item = optionsForItem(options.output, entry.item.path);
  if (optionCardMode(item) !== "cards" || item === undefined) return undefined;
  return item.cards.every((card) => card.recommended !== null) ? item.cards : undefined;
}

function Filters({
  state,
  onFilters,
  sort,
  onSort,
}: {
  state: ReviewQueueState;
  onFilters: ReviewQueueProps["onFilters"];
  sort: ReviewQueueSort;
  onSort: (sort: ReviewQueueSort) => void;
}) {
  const active = REVIEW_QUEUE_FILTER_KEYS.some((key) => (state.filters[key] ?? []).length > 0);
  return (
    <fieldset className="bu-review-filters">
      <legend className="bu-dim">Filters</legend>
      {REVIEW_QUEUE_FILTER_KEYS.map((key) => {
        const values = valuesFor(state.entries, key);
        const chosen = state.filters[key] ?? [];
        for (const value of chosen) if (!values.includes(value)) values.push(value);
        return (
          <label
            key={key}
            className="bu-review-filter"
            title={key === "impact" ? "Beads curation value from the associated task" : undefined}
          >
            <span>{FILTER_LABELS[key]}</span>
            <select
              className="bu-select"
              value={chosen[0] ?? ""}
              onChange={(event) =>
                onFilters({
                  ...state.filters,
                  [key]: event.target.value === "" ? [] : [event.target.value],
                })
              }
            >
              <option value="">any</option>
              {values.map((value) => (
                <option key={value} value={value}>
                  {filterLabel(key, value)}
                </option>
              ))}
            </select>
          </label>
        );
      })}
      <label className="bu-review-filter">
        <span>Sort review queue</span>
        <select
          className="bu-select"
          value={sort}
          onChange={(event) => onSort(event.target.value as ReviewQueueSort)}
        >
          <option value="priority">Priority first</option>
          <option value="impact">Impact first</option>
          <option value="blocked">Blocked first</option>
          <option value="manual">Manual order</option>
        </select>
      </label>
      {active && (
        <button type="button" className="bu-button" onClick={() => onFilters({})}>
          Clear filters
        </button>
      )}
    </fieldset>
  );
}

function useBody(
  entry: ReviewQueueEntry | undefined,
  read: ReviewActions["body"],
): BodyRead | undefined {
  const [state, setState] = useState<{ key: string; body: BodyRead } | undefined>(undefined);
  const key = entry?.source === "held" ? entry.key : undefined;
  const latest = useRef(entry);
  latest.current = entry;
  useEffect(() => {
    const shown = latest.current;
    if (key === undefined || shown === undefined) return;
    let live = true;
    setState({ key, body: { state: "loading" } });
    read(shown).then(
      (text) => live && setState({ key, body: { state: "ok", text } }),
      (error: unknown) => {
        if (!live) return;
        const failure = error as Error & { source?: string };
        setState({
          key,
          body: {
            state: "error",
            source: failure.source ?? "held show",
            message: failure.message,
          },
        });
      },
    );
    return () => {
      live = false;
    };
  }, [key, read]);
  return state?.key === key ? state?.body : undefined;
}

interface BulkResult {
  key: string;
  title: string;
  text: string;
  ok: boolean;
}

export function ReviewQueue({
  state,
  onFilters,
  options,
  heldUnset,
  actions,
  keymap,
  issueHref,
  pollMs,
}: ReviewQueueProps) {
  const [manual, setManual] = useState(storedOrder);
  const [sort, setSort] = useState<ReviewQueueSort>(() =>
    manual.length > 0 ? "manual" : "priority",
  );
  const [pages, setPages] = useState<Partial<Record<ReviewAction, number>>>({});
  const view = useMemo(() => reviewQueueView(state, sort, manual), [state, sort, manual]);
  const ordered = useMemo(() => view.sections.flatMap((section) => section.entries), [view]);
  const [selectedKey, setSelectedKey] = useState<string | undefined>(undefined);
  const [showing, setShowing] = useState<"list" | "detail">("detail");
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const [bulkResults, setBulkResults] = useState<BulkResult[]>([]);
  const [rowFocus, setRowFocus] = useState<string>();
  const rowButtons = useRef(new Map<string, HTMLButtonElement>());
  const detailHeading = useRef<HTMLHeadingElement>(null);
  const selected = ordered.find((entry) => entry.key === selectedKey) ?? ordered[0];
  const body = useBody(selected, actions.body);

  const select = useCallback(
    (entry: ReviewQueueEntry | undefined, focusRow = false) => {
      if (entry === undefined) return;
      setSelectedKey(entry.key);
      setShowing(focusRow ? "list" : "detail");
      setRowFocus(focusRow ? entry.key : undefined);
      const index = view.sections
        .find(({ action }) => action === entry.action)
        ?.entries.indexOf(entry);
      if (index !== undefined && index >= 0) {
        const page = Math.floor(index / PAGE_SIZE);
        setPages((current) =>
          current[entry.action] === page ? current : { ...current, [entry.action]: page },
        );
      }
    },
    [view.sections],
  );

  useEffect(() => {
    if (rowFocus !== undefined) rowButtons.current.get(rowFocus)?.focus();
  }, [rowFocus]);

  function setFilters(filters: QueueFilters) {
    setPages({});
    onFilters(filters);
  }

  function reorder(entry: ReviewQueueEntry, target: ReviewQueueEntry) {
    const all = reviewQueueView({ ...state, filters: {} }, sort, manual);
    const keys =
      all.sections.find(({ action }) => action === entry.action)?.entries.map(({ key }) => key) ??
      [];
    const source = keys.indexOf(entry.key);
    const destination = keys.indexOf(target.key);
    if (source < 0 || destination < 0 || source === destination) return;
    keys.splice(source, 1);
    keys.splice(destination, 0, entry.key);
    const touched = new Set(keys);
    const next = [...manual.filter((key) => !touched.has(key)), ...keys];
    setManual(next);
    saveOrder(next);
    setSort("manual");
    setPages((current) => ({
      ...current,
      [entry.action]: Math.floor(
        (view.sections.find(({ action }) => action === entry.action)?.entries.indexOf(target) ??
          0) / PAGE_SIZE,
      ),
    }));
    requestAnimationFrame(() => rowButtons.current.get(entry.key)?.focus());
  }

  function moveFocus(event: ReactKeyboardEvent<HTMLButtonElement>, entry: ReviewQueueEntry) {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const step = event.key === "ArrowDown" ? 1 : -1;
    const index = ordered.indexOf(entry) + step;
    event.preventDefault();
    event.stopPropagation();
    select(ordered[index], true);
  }

  const togglePick = useCallback(
    (entry: ReviewQueueEntry) => {
      if (approvable(entry, options) === undefined) return;
      setPicked((current) => {
        const next = new Set(current);
        if (next.has(entry.key)) next.delete(entry.key);
        else next.add(entry.key);
        return next;
      });
    },
    [options],
  );

  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      const command = commandForPress(keymap, event, { inTextField: isTextField(event.target) });
      if (command === undefined) return;
      const at = ordered.findIndex((entry) => entry.key === selected?.key);
      if (command === "review.next") select(ordered[Math.min(ordered.length - 1, at + 1)]);
      else if (command === "review.previous") select(ordered[Math.max(0, at - 1)]);
      else if (command === "review.list") select(selected, true);
      else if (command === "review.select" && selected !== undefined) togglePick(selected);
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [keymap, ordered, selected, select, togglePick]);

  const bulkItems: BulkItem[] = ordered.flatMap((entry) => {
    if (!picked.has(entry.key)) return [];
    const cards = approvable(entry, options);
    return cards === undefined ? [] : [{ key: entry.key, title: entry.title, cards }];
  });

  const approveAll = async () => {
    setConfirming(false);
    const results: BulkResult[] = [];
    for (const item of bulkItems) {
      const entry = ordered.find((one) => one.key === item.key);
      if (entry === undefined) continue;
      const choices = item.cards.map((card) => ({
        decision: card.id,
        key: card.recommended ?? "",
      }));
      try {
        const sent = await actions.answer(entry, { choices });
        results.push({
          key: item.key,
          title: item.title,
          ok: true,
          text: `answer dispatch ${sent.id}: ${sent.state}`,
        });
      } catch (error) {
        results.push({
          key: item.key,
          title: item.title,
          ok: false,
          text: `not sent: ${(error as Error).message}`,
        });
      }
      setBulkResults([...results]);
    }
    setPicked(new Set());
  };

  const optionsProblem = options.state === "failed" ? options.problem : undefined;
  const heldOptions =
    options.state === "ok" && selected?.item !== undefined
      ? optionsForItem(options.output, selected.item.path)
      : undefined;
  const href = selected === undefined ? undefined : issueHref?.(selected);

  return (
    <div className="bu-review" data-showing={selected === undefined ? "list" : showing}>
      <div className="bu-review-list">
        <Filters
          state={state}
          onFilters={setFilters}
          sort={sort}
          onSort={(next) => {
            setSort(next);
            setPages({});
          }}
        />
        {heldUnset !== undefined && <p className="bu-dim">{heldUnset}</p>}
        {view.failureLines.map((line) => (
          <p key={line} className="bu-read-error" role="alert">
            {line}
          </p>
        ))}
        <div className="bu-review-bulk">
          <button
            type="button"
            className="bu-button"
            disabled={bulkItems.length === 0}
            onClick={() => setConfirming(true)}
          >
            Approve recommendations ({bulkItems.length})
          </button>
        </div>
        {bulkResults.length > 0 && (
          <ul className="bu-bulk-results" aria-label="Approve recommendations results">
            {bulkResults.map((result) => (
              <li key={result.key} data-ok={result.ok ? "true" : "false"}>
                {result.title}: {result.text}
              </li>
            ))}
          </ul>
        )}
        {view.emptyText !== undefined && (
          <p className="bu-dim" role="status">
            {view.emptyText}
          </p>
        )}
        {view.sections.map((section) => {
          const pageCount = Math.ceil(section.entries.length / PAGE_SIZE);
          const page = Math.min(pages[section.action] ?? 0, Math.max(0, pageCount - 1));
          const start = page * PAGE_SIZE;
          const visible = section.entries.slice(start, start + PAGE_SIZE);
          return (
            <section
              key={section.action}
              className="bu-review-section"
              aria-label={SECTION_LABELS[section.action]}
            >
              <h2 className="bu-review-heading">
                {SECTION_LABELS[section.action]} ({section.entries.length})
              </h2>
              <ul className="bu-review-rows">
                {visible.map((entry, index) => {
                  const itemOptions =
                    options.state === "ok" && entry.item !== undefined
                      ? optionsForItem(options.output, entry.item.path)
                      : undefined;
                  const recommendations =
                    itemOptions?.cards.flatMap((card) =>
                      card.options
                        .filter((option) => option.recommended)
                        .map((option) => `${card.id} (${option.key}) ${option.label}`),
                    ) ?? [];
                  const canPick =
                    recommendations.length > 0 && approvable(entry, options) !== undefined;
                  const previous = section.entries[start + index - 1];
                  const next = section.entries[start + index + 1];
                  return (
                    <li
                      key={entry.key}
                      className="bu-review-row"
                      aria-current={entry.key === selected?.key ? "true" : undefined}
                    >
                      {section.action === "answer" && (
                        <input
                          type="checkbox"
                          aria-label={`Select ${entry.title} for approve recommendations`}
                          disabled={!canPick}
                          checked={picked.has(entry.key)}
                          onChange={() => togglePick(entry)}
                        />
                      )}
                      <button
                        type="button"
                        className="bu-review-open"
                        data-entry={entry.key}
                        ref={(node) => {
                          if (node === null) rowButtons.current.delete(entry.key);
                          else rowButtons.current.set(entry.key, node);
                        }}
                        onKeyDown={(event) => moveFocus(event, entry)}
                        onClick={() => {
                          select(entry);
                          if (entry.action !== "answer" || (itemOptions?.cards.length ?? 0) === 0) {
                            requestAnimationFrame(() => detailHeading.current?.focus());
                          }
                        }}
                      >
                        <span className="bu-review-priority">
                          {entry.priority === undefined ? "P-" : `P${entry.priority}`}
                        </span>{" "}
                        <span className="bu-review-kind">{entry.kind}</span>{" "}
                        <span className="bu-review-title">{entry.title}</span>{" "}
                        {entry.source === "task" && <span className="bu-dim">{entry.id}</span>}
                        {entry.impact !== undefined && (
                          <span className="bu-review-tag">Impact {entry.impact}</span>
                        )}
                        {isReviewBlocked(entry) && <span className="bu-review-tag">Blocked</span>}
                        {recommendations.length > 0 && (
                          <span className="bu-review-recommendation">
                            Recommended: {recommendations.join(" · ")}
                          </span>
                        )}
                      </button>
                      {section.action !== "prompt" && section.entries.length > 1 && (
                        <div className="bu-review-move">
                          <button
                            type="button"
                            className="bu-button"
                            aria-label={`Move ${entry.title} up`}
                            disabled={previous === undefined}
                            onClick={() => {
                              if (previous !== undefined) reorder(entry, previous);
                            }}
                          >
                            ↑
                          </button>
                          <button
                            type="button"
                            className="bu-button"
                            aria-label={`Move ${entry.title} down`}
                            disabled={next === undefined}
                            onClick={() => {
                              if (next !== undefined) reorder(entry, next);
                            }}
                          >
                            ↓
                          </button>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
              {pageCount > 1 && (
                <div className="bu-review-pages">
                  <button
                    type="button"
                    className="bu-button"
                    disabled={page === 0}
                    onClick={() => setPages({ ...pages, [section.action]: page - 1 })}
                  >
                    Previous page
                  </button>
                  <span aria-live="polite">
                    Page {page + 1} of {pageCount}
                  </span>
                  <button
                    type="button"
                    className="bu-button"
                    disabled={page + 1 === pageCount}
                    onClick={() => setPages({ ...pages, [section.action]: page + 1 })}
                  >
                    Next page
                  </button>
                </div>
              )}
            </section>
          );
        })}
      </div>
      <section className="bu-review-detail" aria-label="Review item">
        <button
          type="button"
          className="bu-button bu-review-back"
          onClick={() => select(selected, true)}
        >
          Back to the list <kbd>u</kbd>
        </button>
        {selected === undefined ? (
          <p className="bu-dim">Nothing selected.</p>
        ) : (
          <article key={selected.key} data-entry={selected.key}>
            <h2 ref={detailHeading} tabIndex={-1} className="bu-review-item-title">
              {selected.title}
            </h2>
            <p className="bu-dim">
              {selected.kind}
              {selected.owner === undefined ? "" : `, held by ${selected.owner}`}
              {selected.repo === undefined ? "" : `, ${selected.repo}`}
              {selected.task === undefined ? "" : `, task ${selected.task}`}
              {href === undefined ? null : (
                <>
                  {" "}
                  <a href={href}>Open the task</a>
                </>
              )}
            </p>
            {selected.item !== undefined && selected.item.ask !== "" && (
              <p className="bu-review-ask">{selected.item.ask}</p>
            )}
            {selected.action === "answer" && (
              <HeldAnswer
                options={heldOptions}
                {...(optionsProblem === undefined ? {} : { optionsProblem })}
                body={body ?? { state: "loading" }}
                showBody={false}
                autoFocus={rowFocus === undefined}
                answer={(input) => actions.answer(selected, input)}
                status={actions.status}
                {...(pollMs === undefined ? {} : { pollMs })}
              />
            )}
            <ReviewContext entry={selected} body={body} readIssue={actions.issue} />
            {selected.action === "unblock" && (
              <UnblockForm
                unblock={(resolution, followUp) => actions.unblock(selected, resolution, followUp)}
                status={actions.status}
                {...(pollMs === undefined ? {} : { pollMs })}
              />
            )}
            <PromptComposer
              label={`Prompt ${selected.id}`}
              send={(text, options) => actions.prompt(selected, text, options)}
              status={actions.status}
              {...(actions.deliverNow === undefined ? {} : { deliverNow: actions.deliverNow })}
              {...(actions.loadSkills === undefined ? {} : { loadSkills: actions.loadSkills })}
              {...(pollMs === undefined ? {} : { pollMs })}
            />
          </article>
        )}
      </section>
      <BulkApprove
        open={confirming}
        items={bulkItems}
        onOpenChange={setConfirming}
        onConfirm={() => void approveAll()}
      />
    </div>
  );
}
