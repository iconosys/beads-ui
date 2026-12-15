import { type ItemOptions, type OptionChoice, optionCardMode } from "@beads-ui/core";
import { type KeyboardEvent, useCallback, useEffect, useRef, useState } from "react";
import { useDispatchStatus } from "../composer/PromptComposer.tsx";
import { StatusIndicators } from "../composer/StatusIndicators.tsx";
import { describeRefusal, findSecrets } from "../composer/secrets.ts";
import type { DispatchStatus, DispatchSummary } from "../composer/types.ts";
import { Markdown } from "../detail/Markdown.tsx";
import { OptionCard } from "./OptionCard.tsx";
import type { AnswerInput, BodyRead } from "./types.ts";

/** How long a one-key answer can be taken back before it is written. */
export const UNDO_MS = 5_000;

export interface HeldAnswerProps {
  /** The item's options as the command printed them; undefined when it printed none for it. */
  options: ItemOptions | undefined;
  /** Why no options could be read at all: the command failed, or its output did not parse. */
  optionsProblem?: string;
  body: BodyRead;
  answer(input: AnswerInput): Promise<DispatchSummary>;
  status(id: string): Promise<DispatchStatus>;
  pollMs?: number;
  showBody?: boolean;
  /** Focuses the first card when the item is shown. */
  autoFocus?: boolean;
}

interface Pending {
  choices: { decision: string; key: string; label: string }[];
}

function fallbackLine(options: ItemOptions | undefined, problem: string | undefined): string {
  if (problem !== undefined) return `No option cards: ${problem}. Type an answer below.`;
  if (options?.error !== undefined) {
    return `No option cards: ${options.error.field} ${options.error.problem}. Type an answer below.`;
  }
  return "No option cards: the options command printed no options for this item. Type an answer below.";
}

export function HeldBody({ body }: { body: BodyRead }) {
  if (body.state === "loading") {
    return (
      <p className="bu-dim" aria-busy="true">
        Reading the item...
      </p>
    );
  }
  if (body.state === "error") {
    return (
      <p className="bu-read-error" role="alert">
        <strong>{body.source}</strong> failed: {body.message}
      </p>
    );
  }
  return (
    <div data-testid="held-body">
      <Markdown text={body.text} className="bu-held-body" />
    </div>
  );
}

export function HeldAnswer({
  options,
  optionsProblem,
  body,
  answer,
  status,
  pollMs,
  autoFocus = true,
  showBody = true,
}: HeldAnswerProps) {
  const mode = optionsProblem === undefined ? optionCardMode(options) : "markdown";
  const cards = mode === "cards" ? (options?.cards ?? []) : [];
  const [chosen, setChosen] = useState<Record<string, OptionChoice>>({});
  const [pending, setPending] = useState<Pending | undefined>(undefined);
  const [sent, setSent] = useState<DispatchSummary | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);
  const [typed, setTyped] = useState("");
  const [general, setGeneral] = useState(false);
  const [advance, setAdvance] = useState(true);
  const [feedback, setFeedback] = useState<Record<string, string>>({});
  const [writing, setWriting] = useState(false);
  const shown = useDispatchStatus(sent, status, pollMs);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const latest = useRef(answer);
  const editor = useRef<HTMLTextAreaElement>(null);
  latest.current = answer;

  const write = async (input: AnswerInput) => {
    setWriting(true);
    setError(undefined);
    try {
      setSent(await latest.current(input));
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setWriting(false);
    }
  };

  const cancel = useCallback(() => {
    if (timer.current !== undefined) clearTimeout(timer.current);
    timer.current = undefined;
    setPending(undefined);
    setChosen({});
  }, []);

  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (general) editor.current?.focus();
  }, [general]);
  useEffect(() => {
    if (pending === undefined) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      cancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pending, cancel]);

  const choicesOf = (selections: Record<string, OptionChoice>) =>
    cards.flatMap(({ id }) => {
      const option = selections[id];
      if (option === undefined) return [];
      const note = feedback[JSON.stringify([id, option.key])]?.trim();
      return [
        { decision: id, key: option.key, label: option.label, ...(note ? { feedback: note } : {}) },
      ];
    });

  const choose = (decision: string, option: OptionChoice, quick = false) => {
    if (pending !== undefined || sent !== undefined || writing) return;
    setAdvance(quick);
    const next = { ...chosen, [decision]: option };
    setChosen(next);
    const choices = choicesOf(next);
    if (!quick || choices.length !== cards.length || choices.some((choice) => choice.feedback))
      return;
    setPending({ choices });
    timer.current = setTimeout(() => {
      timer.current = undefined;
      setPending(undefined);
      void write({ choices: choices.map(({ decision: id, key }) => ({ decision: id, key })) });
    }, UNDO_MS);
  };

  const sendChoices = () => {
    const choices = choicesOf(chosen);
    const [finding] = findSecrets(choices.map((choice) => choice.feedback ?? "").join("\n"));
    if (finding !== undefined) {
      setError(describeRefusal(finding));
      return;
    }
    void write({ choices: choices.map(({ label: _, ...choice }) => choice) });
  };

  const sendTyped = () => {
    if (!typed.trim()) return;
    const [finding] = findSecrets(typed);
    if (finding !== undefined) {
      setError(describeRefusal(finding));
      return;
    }
    void write({ text: typed });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape" && pending !== undefined) {
      event.preventDefault();
      cancel();
    }
  };

  const nextCard = cards.find((card) => chosen[card.id] === undefined);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Escape inside the answer cancels its undo window.
    <div className="bu-held-answer" onKeyDown={onKeyDown}>
      {mode === "cards" && !general ? (
        <>
          {cards.map((card) => {
            const option = chosen[card.id];
            const key = JSON.stringify([card.id, option?.key]);
            return (
              <div key={card.id}>
                <OptionCard
                  card={card}
                  chosen={option?.key}
                  autoFocus={autoFocus && advance && card === nextCard}
                  onChoose={(choice, quick) => choose(card.id, choice, quick)}
                />
                {option !== undefined && pending === undefined && sent === undefined && (
                  <label className="bu-field bu-review-feedback">
                    <span>Feedback for {card.id} (optional)</span>
                    <textarea
                      className="bu-textarea"
                      rows={2}
                      value={feedback[key] ?? ""}
                      onChange={(event) => setFeedback({ ...feedback, [key]: event.target.value })}
                    />
                  </label>
                )}
              </div>
            );
          })}
          {pending === undefined && sent === undefined && (
            <>
              <p className="bu-dim bu-review-feedback-hint">
                Use Space to select and add feedback. Enter sends a quick answer.
              </p>
              <div className="bu-review-answer-actions">
                <button
                  type="button"
                  className="bu-button"
                  disabled={writing || choicesOf(chosen).length !== cards.length}
                  onClick={sendChoices}
                >
                  Send choices
                </button>
                <button
                  type="button"
                  className="bu-button"
                  disabled={writing}
                  onClick={() => {
                    setGeneral(true);
                    setError(undefined);
                  }}
                >
                  Write general feedback
                </button>
              </div>
            </>
          )}
        </>
      ) : (
        <div className="bu-typed-answer">
          {mode !== "cards" && <p className="bu-dim">{fallbackLine(options, optionsProblem)}</p>}
          <label className="bu-field">
            <span>{general ? "General feedback" : "Your answer"}</span>
            <textarea
              className="bu-textarea"
              ref={editor}
              value={typed}
              rows={4}
              onChange={(event) => {
                setTyped(event.target.value);
                setError(undefined);
              }}
            />
          </label>
          <button
            type="button"
            className="bu-button"
            disabled={writing || sent !== undefined || typed.trim() === ""}
            onClick={sendTyped}
          >
            {general ? "Send feedback" : "Send answer"}
          </button>
          {general && sent === undefined && (
            <button
              type="button"
              className="bu-button"
              disabled={writing}
              onClick={() => {
                setGeneral(false);
                setError(undefined);
              }}
            >
              Back to options
            </button>
          )}
        </div>
      )}
      {pending !== undefined && (
        <div className="bu-undo" role="status">
          <span>
            Answering{" "}
            {pending.choices
              .map((choice) => `${choice.decision} (${choice.key}) ${choice.label}`)
              .join("; ")}{" "}
            in {UNDO_MS / 1000} seconds.
          </span>{" "}
          <button type="button" className="bu-button" onClick={cancel}>
            Undo <kbd>Esc</kbd>
          </button>
        </div>
      )}
      {sent !== undefined && shown.status === undefined && (
        <p className="bu-dim" role="status">
          Answer dispatch {sent.id}: {sent.state}
        </p>
      )}
      {shown.status !== undefined && <StatusIndicators status={shown.status} />}
      {error !== undefined && (
        <p className="bu-read-error" role="alert">
          The answer was not sent: {error}
        </p>
      )}
      {showBody && <HeldBody body={body} />}
    </div>
  );
}
