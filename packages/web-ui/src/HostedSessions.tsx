export interface HostedSessionRow {
  session: string;
  label: string;
  surface: string;
  health: string;
  ageSeconds: number | null;
  activity: string | null;
  lastWork: string | null;
  blocker: string | null;
  nextCheckAt: string | null;
  awaiting: string | null;
  task: string | null;
  taskState: string | null;
  stalled: boolean;
}

export type HostedStatusView =
  | { state: "available"; generatedAt: string; rows: HostedSessionRow[] }
  | { state: "unavailable"; reason: string };

export interface HostedSessionsProps {
  view: HostedStatusView;
}

const stamp = (value: string) => value.slice(0, 16).replace("T", " ");

function age(seconds: number | null): string {
  if (seconds === null) return "never reported";
  if (seconds < 60) return `${Math.floor(seconds)}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  return `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`;
}

const shown = (value: string | null) => value ?? "none";

function Task({ row }: { row: HostedSessionRow }) {
  if (row.task === null) return <span className="bu-dim">none</span>;
  return (
    <span>
      {row.task}
      {row.taskState !== null && <span className="bu-dim"> tracker: {row.taskState}</span>}
    </span>
  );
}

function Rows({ rows }: { rows: HostedSessionRow[] }) {
  return (
    <table className="bu-table bu-stack">
      <thead>
        <tr>
          <th scope="col">Session</th>
          <th scope="col">Surface</th>
          <th scope="col">Reporting</th>
          <th scope="col">Age</th>
          <th scope="col">Last reported work</th>
          <th scope="col">Current activity</th>
          <th scope="col">Blocker</th>
          <th scope="col">Next check</th>
          <th scope="col">Task (informational)</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.session} data-hosted-session={row.session} data-health={row.health}>
            <th scope="row" data-label="Session">
              {row.label}
            </th>
            <td data-label="Surface">{row.surface}</td>
            <td data-label="Reporting">
              <span className="bu-session-state" data-state={row.health}>
                {row.health}
              </span>
              {row.stalled && <span className="bu-dim"> possibly stalled</span>}
              {row.awaiting !== null && <span className="bu-dim"> ({row.awaiting})</span>}
            </td>
            <td data-label="Age">{age(row.ageSeconds)}</td>
            <td data-label="Last reported work">{shown(row.lastWork)}</td>
            <td data-label="Current activity">{shown(row.activity)}</td>
            <td data-label="Blocker">{shown(row.blocker)}</td>
            <td data-label="Next check">
              {row.nextCheckAt === null ? "none" : stamp(row.nextCheckAt)}
            </td>
            <td data-label="Task (informational)">
              <Task row={row} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function HostedSessions({ view }: HostedSessionsProps) {
  return (
    <section className="bu-hosted-sessions" aria-labelledby="bu-hosted-sessions-title">
      <h2 id="bu-hosted-sessions-title" className="bu-view-title">
        Hosted sessions
      </h2>
      {view.state === "unavailable" && (
        <p className="bu-dim" role="status" data-hosted="unavailable">
          Hosted status is unavailable: {view.reason}.
        </p>
      )}
      {view.state === "available" && view.rows.length === 0 && (
        <p className="bu-dim" role="status" data-hosted="empty">
          No hosted session is enrolled.
        </p>
      )}
      {view.state === "available" && view.rows.length > 0 && (
        <>
          <p className="bu-sessions-note" role="status" data-hosted="available">
            Reported by each hosted session about itself, as of {stamp(view.generatedAt)}. A task
            shown here is informational; the tracker holds the authoritative state.
          </p>
          <Rows rows={view.rows} />
        </>
      )}
    </section>
  );
}
