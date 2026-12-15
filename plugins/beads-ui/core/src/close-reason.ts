import type { Issue, Result } from "./model.js";

export const DEFAULT_CLOSE_REASON_CLASSES = [
  "done",
  "superseded",
  "duplicate",
  "stale",
  "rejected",
] as const;

export const CLOSE_REASON_CLASS = /^[a-z][a-z_-]*$/;

export function defaultCloseReason(
  classes: readonly string[] = DEFAULT_CLOSE_REASON_CLASSES,
): string {
  const name = classes.includes("done") ? "done" : (classes[0] ?? "done");
  return `${name}: Closed by status change`;
}

/** Translate the shown status or assignee into bd close's atomic revision guard. */
export function closeGuardRevision(
  issue: Issue,
  guard: { ifStatus?: string; ifAssignee?: string },
): Result<string, { kind: "stale" | "missing-revision"; message: string }> {
  if (guard.ifStatus !== undefined && issue.status !== guard.ifStatus) {
    return {
      ok: false,
      error: {
        kind: "stale",
        message: `${issue.id} is now ${issue.status}; review it before closing`,
      },
    };
  }
  if (guard.ifAssignee !== undefined && (issue.assignee ?? "") !== guard.ifAssignee) {
    return {
      ok: false,
      error: { kind: "stale", message: `${issue.id} changed assignee; review it before closing` },
    };
  }
  if (issue.revision === undefined) {
    return {
      ok: false,
      error: {
        kind: "missing-revision",
        message: `bd show did not return a revision for ${issue.id}`,
      },
    };
  }
  return { ok: true, value: issue.revision };
}

export function validCloseReason(reason: string, classes: readonly string[]): boolean {
  const match = /^([a-z][a-z_-]*):\s+\S/.exec(reason.trim());
  return match?.[1] !== undefined && classes.includes(match[1]);
}

export function closeReasonHelp(classes: readonly string[]): string {
  return `A close needs a reason in the form "<class>: <text>". Valid classes are ${classes.join(", ")}.`;
}
