import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { parseToml } from "@beads-ui/core";
import type { Outcome, OutcomesSnapshot } from "../src/outcomes.ts";
import { type ConfigEnv, readUserConfig } from "./config.ts";
import { isObject } from "./routes.ts";

export interface OutcomeSource {
  read(): Promise<OutcomesSnapshot>;
}

const OUTCOME_COUNT = 5;
const unavailable: OutcomesSnapshot = { state: "unavailable" };
const hasText = (value: unknown): value is string =>
  typeof value === "string" && value.trim() !== "";

function isDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}

function readOutcome(value: unknown): Outcome | undefined {
  if (!isObject(value)) return undefined;
  const { id, rank, title, owner, due_date, measure_command, last_reading } = value;
  if (
    !hasText(id) ||
    typeof rank !== "number" ||
    !Number.isInteger(rank) ||
    rank < 1 ||
    rank > OUTCOME_COUNT ||
    !hasText(title) ||
    !hasText(owner) ||
    !isDate(due_date) ||
    !hasText(measure_command)
  ) {
    return undefined;
  }
  if (
    last_reading !== null &&
    !hasText(last_reading) &&
    !(typeof last_reading === "number" && Number.isFinite(last_reading))
  ) {
    return undefined;
  }
  return { id, rank, title, owner, due_date, measure_command, last_reading };
}

/** Reads the host operator's selected snapshot. Board consumes these strings as display data. */
export function fileOutcomeSource(env: ConfigEnv): OutcomeSource {
  return {
    async read() {
      const config = await readUserConfig(env);
      if (config.kind !== "file") return unavailable;
      const parsed = parseToml(config.text);
      const steering = parsed.ok ? parsed.value.steering : undefined;
      if (!isObject(steering) || !hasText(steering.outcomes_file)) return unavailable;
      const path = resolve(dirname(config.path), steering.outcomes_file);

      let snapshot: unknown;
      try {
        snapshot = JSON.parse(await readFile(path, "utf8"));
      } catch {
        return unavailable;
      }
      if (
        !isObject(snapshot) ||
        !Array.isArray(snapshot.outcomes) ||
        snapshot.outcomes.length !== OUTCOME_COUNT
      ) {
        return unavailable;
      }

      const outcomes: Outcome[] = [];
      for (const value of snapshot.outcomes) {
        const outcome = readOutcome(value);
        if (outcome === undefined) return unavailable;
        outcomes.push(outcome);
      }
      if (
        new Set(outcomes.map(({ id }) => id)).size !== OUTCOME_COUNT ||
        new Set(outcomes.map(({ rank }) => rank)).size !== OUTCOME_COUNT
      ) {
        return unavailable;
      }
      return { state: "ready", outcomes: outcomes.sort((a, b) => a.rank - b.rank) };
    },
  };
}
