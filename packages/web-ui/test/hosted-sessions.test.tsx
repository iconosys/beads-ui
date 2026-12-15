import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { type HostedSessionRow, HostedSessions } from "../src/index.ts";

afterEach(cleanup);

const row = (session: string, fields: Partial<HostedSessionRow>): HostedSessionRow => ({
  session,
  label: session.split("@")[0] ?? session,
  surface: "web-chat",
  health: "fresh",
  ageSeconds: 600,
  activity: "working",
  lastWork: null,
  blocker: null,
  nextCheckAt: null,
  awaiting: null,
  task: null,
  taskState: null,
  stalled: false,
  ...fields,
});

const cells = (session: string) => {
  const line = document.querySelector(`[data-hosted-session="${session}"]`);
  if (!(line instanceof HTMLElement)) throw new Error(`no row for ${session}`);
  return within(line);
};

describe("HostedSessions", () => {
  it("should show age, last reported work, activity, blocker and next check for each session", () => {
    render(
      <HostedSessions
        view={{
          state: "available",
          generatedAt: "2026-12-06T12:00:00Z",
          rows: [
            row("research-1@web-chat", {
              lastWork: "task-a partial",
              nextCheckAt: "2026-12-06T12:50:00Z",
              task: "task-a",
              taskState: "in_progress",
            }),
            row("research-2@web-chat", {
              health: "stale",
              ageSeconds: 9000,
              activity: "blocked",
              blocker: "approval",
              awaiting: "owner hold",
            }),
            row("research-3@web-chat", { health: "missing", ageSeconds: null, activity: null }),
          ],
        }}
      />,
    );

    const first = cells("research-1@web-chat");
    expect(first.getByText("10m")).toBeTruthy();
    expect(first.getByText("task-a partial")).toBeTruthy();
    expect(first.getByText("working")).toBeTruthy();
    expect(first.getByText("2026-12-06 12:50")).toBeTruthy();
    expect(first.getByText(/tracker: in_progress/)).toBeTruthy();
    const second = cells("research-2@web-chat");
    expect(second.getByText("stale")).toBeTruthy();
    expect(second.getByText("2h 30m")).toBeTruthy();
    expect(second.getByText("approval")).toBeTruthy();
    expect(second.getByText(/owner hold/)).toBeTruthy();
    const third = cells("research-3@web-chat");
    expect(third.getByText("missing")).toBeTruthy();
    expect(third.getByText("never reported")).toBeTruthy();
    expect(screen.getByText(/A task\s+shown here is informational/)).toBeTruthy();
  });

  it("should render report text as plain text when it carries markup", () => {
    const hostile = "<img src=x onerror=alert(1)>";
    render(
      <HostedSessions
        view={{
          state: "available",
          generatedAt: "2026-12-06T12:00:00Z",
          rows: [row("research-1@web-chat", { activity: hostile, lastWork: hostile })],
        }}
      />,
    );

    expect(cells("research-1@web-chat").getAllByText(hostile)).toHaveLength(2);
    expect(document.querySelector("img")).toBeNull();
  });

  it("should say hosted status is unavailable with the reason when the snapshot failed", () => {
    render(<HostedSessions view={{ state: "unavailable", reason: "exit 3" }} />);

    expect(screen.getByRole("status").textContent).toBe("Hosted status is unavailable: exit 3.");
    expect(screen.queryByRole("table")).toBeNull();
  });
});
