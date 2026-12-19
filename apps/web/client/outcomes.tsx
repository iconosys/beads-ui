import "./outcomes.css";
import { useEffect, useState } from "react";
import type { OutcomeReading, OutcomesSnapshot } from "../src/outcomes.ts";

const SLOT_MILLISECONDS = 15 * 60_000;

function isCurrentReading(reading: OutcomeReading, checkedAt: number, now: number): boolean {
  const observedAt = Date.parse(reading.at);
  return (
    reading.current &&
    Number.isFinite(observedAt) &&
    observedAt <= checkedAt &&
    Math.floor(observedAt / SLOT_MILLISECONDS) === Math.floor(now / SLOT_MILLISECONDS)
  );
}

export function FleetOutcomes({
  snapshot,
  reviewHref,
}: {
  snapshot: OutcomesSnapshot | undefined;
  reviewHref: string;
}) {
  const [now, setNow] = useState(() => Date.now());
  const checkedAt = snapshot?.state === "ready" ? Date.parse(snapshot.checked_at) : NaN;
  const expiresAt = Math.min(
    checkedAt + 120_000,
    (Math.floor(checkedAt / SLOT_MILLISECONDS) + 1) * SLOT_MILLISECONDS,
  );
  const fresh = Number.isFinite(checkedAt) && now >= checkedAt && now < expiresAt;
  useEffect(() => {
    let timer: number | undefined;
    const refreshClock = () => {
      const time = Date.now();
      setNow(time);
      if (timer !== undefined) window.clearTimeout(timer);
      const delay = expiresAt - time;
      timer =
        Number.isFinite(delay) && delay > 0 ? window.setTimeout(refreshClock, delay) : undefined;
    };
    refreshClock();
    window.addEventListener("focus", refreshClock);
    document.addEventListener("visibilitychange", refreshClock);
    return () => {
      if (timer !== undefined) window.clearTimeout(timer);
      window.removeEventListener("focus", refreshClock);
      document.removeEventListener("visibilitychange", refreshClock);
    };
  }, [expiresAt]);
  return (
    <section className="fleet-outcomes" aria-labelledby="fleet-outcomes-heading">
      <header className="fleet-outcomes-header">
        <h2 id="fleet-outcomes-heading">Fleet outcomes</h2>
        <a href={reviewHref}>Review blockers and decisions</a>
      </header>
      {snapshot?.state === "ready" && (
        <div className="fleet-outcome-meta">
          <p>Readings from {snapshot.source_host}. Fleet-wide coverage is unavailable.</p>
          <p>Owner and due-date approval status is unavailable.</p>
          {!fresh && <p role="status">Outcome snapshot is stale or its clock is unverified.</p>}
          <p>
            Freshness checked at <time dateTime={snapshot.checked_at}>{snapshot.checked_at}</time>.
          </p>
          <p>
            Configuration fingerprint (SHA-256): <code>{snapshot.config_fingerprint}</code>
          </p>
        </div>
      )}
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
              <p>
                <a
                  href={`${reviewHref}${reviewHref.includes("?") ? "&" : "?"}outcome=${encodeURIComponent(outcome.id)}`}
                >
                  Review work labelled for this outcome
                </a>
              </p>
              <p className="fleet-outcome-reading">
                <span>Latest reading</span>
                <strong>{outcome.last_reading ?? "No reading"}</strong>
                {outcome.latest_reading && (
                  <span>
                    {!fresh ||
                    !isCurrentReading(outcome.latest_reading, checkedAt, now) ||
                    !outcome.latest_reading.config_verified ||
                    !outcome.latest_reading.slot_verified ||
                    outcome.latest_reading.met === null
                      ? "Outcome unverified"
                      : outcome.latest_reading.met
                        ? "Host target met"
                        : "Host target not met"}
                  </span>
                )}
                {outcome.latest_reading && !outcome.latest_reading.config_verified && (
                  <span>Configuration not verified</span>
                )}
                {outcome.latest_reading &&
                  !isCurrentReading(outcome.latest_reading, checkedAt, now) && (
                    <span>Not a current-slot reading</span>
                  )}
                {outcome.latest_reading && (
                  <time dateTime={outcome.latest_reading.at}>{outcome.latest_reading.at}</time>
                )}
              </p>
              {outcome.history && outcome.history.length > 0 && (
                <details>
                  <summary>Recent readings</summary>
                  <ol>
                    {outcome.history.map((reading) => (
                      <li key={reading.at}>
                        <time dateTime={reading.at}>{reading.at}</time>:{" "}
                        {reading.value ?? "No reading"}
                        {reading.met === null
                          ? " (unverified)"
                          : reading.met
                            ? " (host target met)"
                            : " (host target not met)"}
                      </li>
                    ))}
                  </ol>
                </details>
              )}
              <details>
                <summary>Measurement</summary>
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
      {snapshot?.signals && (
        <section className="fleet-signals" aria-labelledby="fleet-signal-heading">
          <h3 id="fleet-signal-heading">Recent local reports</h3>
          {snapshot.signals.state === "unavailable" ? (
            <p role="status">Signal reports unavailable. Retry by refreshing the board.</p>
          ) : (
            <>
              <p>These are historical reports; their current resolution status is unavailable.</p>
              {snapshot.signals.reports.length === 0 ? (
                <p>No reports in the local journal.</p>
              ) : (
                <ol>
                  {snapshot.signals.reports.map((report) => (
                    <li key={report.sequence}>
                      {report.reason}: {report.subject} · {report.owner} · age at report{" "}
                      {report.age}s
                    </li>
                  ))}
                </ol>
              )}
            </>
          )}
        </section>
      )}
    </section>
  );
}
