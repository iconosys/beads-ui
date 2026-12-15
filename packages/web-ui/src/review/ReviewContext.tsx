import type { ReviewQueueEntry } from "@beads-ui/core";
import { useEffect, useState } from "react";
import { Markdown } from "../detail/Markdown.tsx";
import { HeldBody } from "./HeldAnswer.tsx";
import type { BodyRead, ReviewActions, ReviewIssueContext } from "./types.ts";

export function ReviewContext({
  entry,
  body,
  readIssue,
}: {
  entry: ReviewQueueEntry;
  body: BodyRead | undefined;
  readIssue: ReviewActions["issue"];
}) {
  const [expanded, setExpanded] = useState(false);
  const [result, setResult] = useState<ReviewIssueContext>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (
      !expanded ||
      readIssue === undefined ||
      entry.task === undefined ||
      result !== undefined ||
      error !== undefined
    )
      return;
    let current = true;
    readIssue(entry).then(
      (context) => {
        if (current) setResult(context);
      },
      (failure: unknown) => {
        if (current) setError((failure as Error).message);
      },
    );
    return () => {
      current = false;
    };
  }, [expanded, readIssue, entry, result, error]);

  const issue = result?.issue ?? entry.issue;
  const fields = [
    ["Description", issue?.description],
    ["Design", issue?.design],
    ["Acceptance criteria", issue?.acceptanceCriteria],
    ["Notes", issue?.notes],
  ] as const;

  return (
    <details
      className="bu-review-context"
      onToggle={(event) => setExpanded(event.currentTarget.open)}
    >
      <summary>Full context</summary>
      {entry.item !== undefined && <HeldBody body={body ?? { state: "loading" }} />}
      {issue !== undefined && (
        <section aria-label="Beads task context">
          <h3>
            {issue.displayId ?? issue.id} · {issue.title}
          </h3>
          <dl className="bu-review-issue-fields">
            <dt>Status</dt>
            <dd>{issue.status}</dd>
            <dt>Priority</dt>
            <dd>P{issue.priority}</dd>
            <dt>Owner</dt>
            <dd>{issue.assignee ?? issue.owner ?? "Unassigned"}</dd>
            {issue.labels.length > 0 && (
              <>
                <dt>Labels</dt>
                <dd>{issue.labels.join(", ")}</dd>
              </>
            )}
            {issue.parent !== undefined && (
              <>
                <dt>Parent</dt>
                <dd>{issue.parent}</dd>
              </>
            )}
            {issue.dependencies.length > 0 && (
              <>
                <dt>Dependencies</dt>
                <dd>
                  <ul>
                    {issue.dependencies.map((dependency) => (
                      <li key={`${dependency.type}:${dependency.id}`}>
                        {dependency.type}: {dependency.title ?? dependency.id} {dependency.status}
                      </li>
                    ))}
                  </ul>
                </dd>
              </>
            )}
          </dl>
          {fields.map(([label, text]) =>
            text?.trim() ? (
              <div key={label}>
                <h4>{label}</h4>
                <Markdown text={text} />
              </div>
            ) : null,
          )}
          {error !== undefined && <p role="alert">Beads task details could not be read: {error}</p>}
          {expanded &&
            readIssue !== undefined &&
            entry.task !== undefined &&
            result === undefined &&
            error === undefined && (
              <p role="status" className="bu-dim">
                Reading Beads task details…
              </p>
            )}
          {result?.commentsProblem !== undefined && <p role="alert">{result.commentsProblem}</p>}
          {result?.comments?.length ? (
            <section aria-label="Beads comments">
              <h4>Comments</h4>
              {result.comments.map((comment) => (
                <div key={comment.id}>
                  <p className="bu-dim">
                    {comment.author} · {comment.createdAt}
                  </p>
                  <Markdown text={comment.text} />
                </div>
              ))}
            </section>
          ) : null}
        </section>
      )}
    </details>
  );
}
