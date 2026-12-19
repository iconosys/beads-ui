import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { parseToml } from "@beads-ui/core";
import { parse as parseFullToml } from "smol-toml";
import type {
  Outcome,
  OutcomeReading,
  OutcomeSignal,
  OutcomeSignals,
  OutcomesSnapshot,
} from "../src/outcomes.ts";
import { type ConfigEnv, readUserConfig } from "./config.ts";
import { isObject } from "./routes.ts";

export interface OutcomeSource {
  read(): Promise<OutcomesSnapshot>;
}

const COUNT = 5;
const HISTORY_LIMIT = 10;
const SLOT_MS = 15 * 60 * 1000;
const SIGNAL_LINE_LIMIT = 65536;
const SIGNAL_REASONS = new Set([
  "ambiguous-delivery",
  "beads-reading-error",
  "duplicate-outcome-labels",
  "lease-unverified",
  "outcome-labels-error",
  "verification",
  "wake-disabled",
  "wip",
  "wip-claim-error",
  "wip-sessions-error",
  "worker-ack-timeout",
  "worker-ack-unverified",
]);
const unavailable: OutcomesSnapshot = { state: "unavailable" };
const hasText = (value: unknown): value is string =>
  typeof value === "string" && value.trim() !== "";

type Definition = Outcome & { measure: string; target: string; history: OutcomeReading[] };

function definition(value: unknown): Definition | undefined {
  if (!isObject(value)) return undefined;
  const { id, rank, name, owner, due, measure, target } = value;
  if (
    !hasText(id) ||
    !Number.isInteger(rank) ||
    (rank as number) < 1 ||
    (rank as number) > COUNT ||
    !hasText(name) ||
    !hasText(owner) ||
    !hasText(due) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(due) ||
    !Number.isFinite(Date.parse(due)) ||
    new Date(due).toISOString().slice(0, 10) !== due ||
    !hasText(measure) ||
    !hasText(target)
  )
    return undefined;
  return {
    id,
    rank: rank as number,
    title: name,
    owner,
    due_date: due,
    measure_command: measure,
    last_reading: null,
    latest_reading: null,
    history: [],
    measure,
    target,
  };
}

function display(value: unknown): string | number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") return value;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  return JSON.stringify(value) ?? null;
}

/** Only known diagnostic shapes may leave the local journal. */
function diagnostic(measure: string, value: unknown): string | number | null {
  const messages = new Set([
    "census unusable",
    "census configuration unavailable",
    "census stale or unavailable",
    "rev-list failed",
    "liveness unreadable",
    "backlog unreadable",
    "gh unavailable",
    "gh failed",
    "no merged code PRs",
  ]);
  if (typeof value === "string") {
    if (measure === "chassis" && value === "not on PyPI")
      return "Configured package not found; release identity unverified";
    if (messages.has(value)) return value;
    return measure === "chassis" && /^[0-9][a-zA-Z0-9.+_-]{0,127}$/.test(value) ? value : null;
  }
  if (measure === "behind" && Number.isSafeInteger(value) && (value as number) >= 0)
    return value as number;
  if (!isObject(value)) return null;
  const keys = Object.keys(value).sort().join(",");
  if (
    measure === "behind" &&
    (keys === "commits_behind,install_durations" ||
      keys === "commit_diagnostic,commits_behind,install_durations") &&
    (value.commit_diagnostic === undefined ||
      value.commit_diagnostic === null ||
      (typeof value.commit_diagnostic === "string" && messages.has(value.commit_diagnostic))) &&
    (value.commits_behind === null ||
      (Number.isSafeInteger(value.commits_behind) && (value.commits_behind as number) >= 0)) &&
    Array.isArray(value.install_durations) &&
    value.install_durations.length <= 3 &&
    value.install_durations.every(
      (sample: unknown) =>
        isObject(sample) &&
        Object.keys(sample).sort().join(",") === "finished_at,seconds" &&
        typeof sample.finished_at === "string" &&
        /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(sample.finished_at) &&
        Number.isFinite(Date.parse(sample.finished_at)) &&
        new Date(sample.finished_at).toISOString().replace(".000Z", "Z") === sample.finished_at &&
        Date.parse(sample.finished_at) <= Date.now() &&
        Number.isSafeInteger(sample.seconds) &&
        (sample.seconds as number) >= 0,
    )
  ) {
    const count =
      value.commits_behind === null
        ? `Commit count unavailable${typeof value.commit_diagnostic === "string" ? ` (${value.commit_diagnostic})` : ""}`
        : `${value.commits_behind} commits behind`;
    if (value.install_durations.length === 0)
      return `${count}; completed install durations unavailable`;
    const times = value.install_durations
      .map((sample) => `${sample.seconds}s at ${sample.finished_at}`)
      .join(", ");
    return `${count}; completed installs: ${times}`;
  }
  if (
    measure === "wake" &&
    keys === "offline_event_chain" &&
    typeof value.offline_event_chain === "string" &&
    ["pass", "fail", "skipped", "unavailable"].includes(value.offline_event_chain)
  )
    return `Offline wake test: ${value.offline_event_chain}`;
  if (
    measure === "idle" &&
    keys === "live_sessions_without_goal,proxy,workable_backlog" &&
    value.proxy === "goal_armed=false" &&
    [value.live_sessions_without_goal, value.workable_backlog].every(
      (number) => Number.isSafeInteger(number) && (number as number) >= 0,
    )
  )
    return `${value.live_sessions_without_goal} sessions without a goal; ${value.workable_backlog} ready items (proxy)`;
  if (
    measure === "merge" &&
    ((keys === "proxy_diagnostic,queue_windows" &&
      typeof value.proxy_diagnostic === "string" &&
      ["gh unavailable", "gh failed", "no merged code PRs"].includes(value.proxy_diagnostic)) ||
      (keys ===
        "bookkeeping_pr_share,code_pr_median_minutes_open_to_merge,code_prs,queue_windows,sample" &&
        [
          value.bookkeeping_pr_share,
          value.code_pr_median_minutes_open_to_merge,
          value.code_prs,
          value.sample,
        ].every((number) => typeof number === "number" && Number.isFinite(number) && number >= 0)))
  ) {
    const queue = value.queue_windows;
    if (queue === null) return "Queue-to-merge history unavailable; product share unverified";
    if (
      !isObject(queue) ||
      Object.keys(queue).sort().join(",") !==
        "previous_count,previous_median_minutes,recent_count,recent_median_minutes" ||
      ![queue.recent_count, queue.previous_count].every(
        (count) => Number.isSafeInteger(count) && (count as number) >= 0,
      ) ||
      ![
        [queue.recent_count, queue.recent_median_minutes],
        [queue.previous_count, queue.previous_median_minutes],
      ].every(([count, median]) =>
        count === 0
          ? median === null
          : typeof median === "number" && Number.isFinite(median) && median >= 0,
      )
    )
      return null;
    const window = (median: unknown, count: unknown) =>
      count === 0 ? "no queue merges" : `${median} min (${count} ${count === 1 ? "PR" : "PRs"})`;
    return `Queue to merge: ${window(queue.recent_median_minutes, queue.recent_count)} in the last 7 days; ${window(queue.previous_median_minutes, queue.previous_count)} in the previous 7 days; product share unverified`;
  }
  if (
    measure === "merge" &&
    keys === "bookkeeping_pr_share,code_pr_median_minutes_open_to_merge,code_prs,sample" &&
    Object.values(value).every((number) => typeof number === "number" && Number.isFinite(number))
  )
    return `${value.code_pr_median_minutes_open_to_merge} min open to merge; ${Math.round(Number(value.bookkeeping_pr_share) * 100)}% bookkeeping (${value.code_prs}/${value.sample} code PRs)`;
  return null;
}

/** Show reports as history: this journal has no resolution or observation timestamp. */
async function signalReports(path: string): Promise<OutcomeSignals> {
  try {
    const reports: OutcomeSignal[] = [];
    let sequence = 0;
    let pending = "";
    for await (const chunk of createReadStream(path, { encoding: "utf8" })) {
      pending += chunk;
      const lines = pending.split("\n");
      pending = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.trim()) continue;
        if (line.length > SIGNAL_LINE_LIMIT) throw new Error("oversized signal");
        const row: unknown = JSON.parse(line);
        if (
          !isObject(row) ||
          !hasText(row.reason) ||
          !hasText(row.subject) ||
          typeof row.owner !== "string" ||
          !/^[\w.@:/-]{1,200}$/.test(row.subject) ||
          (row.owner !== "" && !/^[\w.@:/-]{1,200}$/.test(row.owner)) ||
          typeof row.age !== "number" ||
          !Number.isFinite(row.age) ||
          row.age < 0
        )
          throw new Error("invalid signal");
        reports.push({
          sequence: ++sequence,
          reason: SIGNAL_REASONS.has(row.reason) ? row.reason : "other",
          subject: row.subject,
          owner: row.owner || "Unknown owner",
          age: row.age,
        });
        if (reports.length > HISTORY_LIMIT) reports.shift();
      }
      if (pending.length > SIGNAL_LINE_LIMIT) throw new Error("oversized signal");
    }
    if (pending.length) throw new Error("incomplete signal");
    return { state: "ready", reports };
  } catch {
    return { state: "unavailable" };
  }
}

/** Read the operator-selected ranked configuration and its reconciler's local journal. */
export function fileOutcomeSource(
  env: ConfigEnv,
  readConfig: (path: string) => Promise<Buffer> = readFile,
): OutcomeSource {
  return {
    async read() {
      const user = await readUserConfig(env);
      if (user.kind !== "file") return unavailable;
      const parsed = parseToml(user.text);
      const settings = parsed.ok ? parsed.value.steering : undefined;
      if (!isObject(settings)) return unavailable;
      const root = dirname(user.path);
      const signals = hasText(settings.outcomes_signals)
        ? await signalReports(resolve(root, settings.outcomes_signals))
        : { state: "unavailable" as const };
      const outcomesUnavailable: OutcomesSnapshot = hasText(settings.outcomes_signals)
        ? { state: "unavailable", signals }
        : unavailable;
      if (
        !hasText(settings.outcomes_config) ||
        !hasText(settings.outcomes_readings) ||
        !hasText(settings.outcomes_host) ||
        !/^[\w.@:/-]{1,200}$/.test(settings.outcomes_host)
      )
        return outcomesUnavailable;
      try {
        const configPath = resolve(root, settings.outcomes_config);
        const configBytes = await readConfig(configPath);
        const configFingerprint = createHash("sha256").update(configBytes).digest("hex");
        const rawConfig = configBytes.toString("utf8");
        const config = parseFullToml(rawConfig);
        if (!Array.isArray(config.outcome) || config.outcome.length !== COUNT)
          return outcomesUnavailable;
        const rows = config.outcome.map(definition);
        if (rows.some((row) => row === undefined)) return outcomesUnavailable;
        const outcomes = rows as Definition[];
        if (
          new Set(outcomes.map((row) => row.id)).size !== COUNT ||
          new Set(outcomes.map((row) => row.rank)).size !== COUNT
        )
          return outcomesUnavailable;
        const byId = new Map(outcomes.map((row) => [row.id, row]));
        const now = Date.now();
        const currentSlot = Math.floor(now / SLOT_MS) * SLOT_MS;
        const consume = (line: string) => {
          if (!line.trim()) return;
          const reading: unknown = JSON.parse(line);
          if (!isObject(reading) || !hasText(reading.outcome)) return;
          const outcome = byId.get(reading.outcome);
          if (
            !outcome ||
            reading.host !== settings.outcomes_host ||
            reading.measure !== outcome.measure ||
            reading.target !== outcome.target ||
            !hasText(reading.at) ||
            !Number.isFinite(Date.parse(reading.at))
          )
            return;
          const prefix = `${outcome.id}/${settings.outcomes_host}/${configFingerprint}/`;
          const slotText =
            typeof reading.slot_key === "string" && reading.slot_key.startsWith(prefix)
              ? reading.slot_key.slice(prefix.length)
              : "";
          const slot = /^\d+$/.test(slotText) ? Number(slotText) * 1000 : NaN;
          const observedAt = Date.parse(reading.at);
          const slotVerified =
            Number.isSafeInteger(slot) &&
            slot % SLOT_MS === 0 &&
            /(?:[zZ]|[+-]\d{2}:?\d{2})$/.test(reading.at) &&
            observedAt >= slot &&
            observedAt < slot + SLOT_MS &&
            observedAt <= now;
          const point: OutcomeReading = {
            at: reading.at,
            value:
              reading.status === "measured"
                ? display(reading.value)
                : reading.status === "unmeasured"
                  ? diagnostic(outcome.measure, reading.value)
                  : null,
            config_verified: reading.config_fingerprint === configFingerprint,
            slot_verified: slotVerified,
            current:
              reading.config_fingerprint === configFingerprint &&
              slotVerified &&
              slot === currentSlot,
            met:
              reading.config_fingerprint === configFingerprint &&
              slotVerified &&
              reading.status === "measured" &&
              typeof reading.met === "boolean"
                ? reading.met
                : null,
          };
          const previous = outcome.history.findIndex((entry) => entry.at === point.at);
          if (previous !== -1) outcome.history.splice(previous, 1);
          outcome.history.push(point);
          outcome.history.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
          if (outcome.history.length > HISTORY_LIMIT) outcome.history.shift();
          const latest = outcome.latest_reading;
          const eligible = point.config_verified && point.slot_verified;
          const latestEligible = latest?.config_verified && latest.slot_verified;
          if (
            observedAt <= now &&
            (!latest ||
              (eligible && !latestEligible) ||
              (eligible === Boolean(latestEligible) && observedAt >= Date.parse(latest.at)))
          ) {
            outcome.latest_reading = point;
          }
        };
        let pending = "";
        for await (const chunk of createReadStream(resolve(root, settings.outcomes_readings), {
          encoding: "utf8",
        })) {
          pending += chunk;
          const lines = pending.split("\n");
          pending = lines.pop() ?? "";
          for (const line of lines) consume(line);
        }
        const [currentConfig, currentUser] = await Promise.all([
          readConfig(configPath),
          readUserConfig(env),
        ]);
        if (
          currentUser.kind !== "file" ||
          currentUser.path !== user.path ||
          currentUser.text !== user.text
        )
          return unavailable;
        if (!currentConfig.equals(configBytes)) return outcomesUnavailable;
        return {
          state: "ready",
          signals,
          source_host: settings.outcomes_host,
          config_fingerprint: configFingerprint,
          checked_at: new Date(now).toISOString(),
          outcomes: outcomes
            .sort((a, b) => a.rank - b.rank)
            .map((row) => {
              const history = row.history
                .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
                .slice(-HISTORY_LIMIT);
              const { measure: _measure, target: _target, ...result } = row;
              return { ...result, history, last_reading: row.latest_reading?.value ?? null };
            }),
        };
      } catch {
        return outcomesUnavailable;
      }
    },
  };
}
