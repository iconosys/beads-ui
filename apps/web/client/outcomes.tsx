import "./outcomes.css";
import type { OutcomesSnapshot } from "../src/outcomes.ts";

export function FleetOutcomes({
  snapshot,
  reviewHref,
}: {
  snapshot: OutcomesSnapshot | undefined;
  reviewHref: string;
}) {
  return (
    <section className="fleet-outcomes" aria-labelledby="fleet-outcomes-heading">
      <header className="fleet-outcomes-header">
        <h2 id="fleet-outcomes-heading">Fleet outcomes</h2>
        <a href={reviewHref}>Review blockers and decisions</a>
      </header>
      {snapshot?.state === "ready" ? (
        <ol className="fleet-outcomes-list">
          {snapshot.outcomes.map((outcome) => (
            <li key={outcome.id}>
              <div className="fleet-outcome-title">
                <span>
                  <span className="sr-only">Rank </span>
                  {outcome.rank}
                </span>
                <h3>{outcome.title}</h3>
              </div>
              <p className="fleet-outcome-meta">
                {outcome.owner} · Due <time dateTime={outcome.due_date}>{outcome.due_date}</time>
              </p>
              <p className="fleet-outcome-reading">
                <span>Latest reading</span>
                <strong>{outcome.last_reading ?? "No reading"}</strong>
              </p>
              <details>
                <summary>Measure command</summary>
                <code>{outcome.measure_command}</code>
              </details>
            </li>
          ))}
        </ol>
      ) : (
        <p className="fleet-outcome-meta" role="status">
          {snapshot === undefined ? "Reading outcomes…" : "Outcome data unavailable"}
        </p>
      )}
    </section>
  );
}
