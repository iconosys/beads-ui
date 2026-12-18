import { createReadStream } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { parseToml } from "@beads-ui/core";
import { parse as parseFullToml } from "smol-toml";
import type { Outcome, OutcomeReading, OutcomesSnapshot } from "../src/outcomes.ts";
import { type ConfigEnv, readUserConfig } from "./config.ts";
import { isObject } from "./routes.ts";

export interface OutcomeSource {
  read(): Promise<OutcomesSnapshot>;
}

const COUNT = 5;
const HISTORY_LIMIT = 10;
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

/** Read the operator-selected ranked configuration and its reconciler's local journal. */
export function fileOutcomeSource(env: ConfigEnv): OutcomeSource {
  return {
    async read() {
      const user = await readUserConfig(env);
      if (user.kind !== "file") return unavailable;
      const parsed = parseToml(user.text);
      const settings = parsed.ok ? parsed.value.steering : undefined;
      if (
        !isObject(settings) ||
        !hasText(settings.outcomes_config) ||
        !hasText(settings.outcomes_readings) ||
        !hasText(settings.outcomes_host)
      )
        return unavailable;
      try {
        const root = dirname(user.path);
        const rawConfig = await readFile(resolve(root, settings.outcomes_config), "utf8");
        const config = parseFullToml(rawConfig);
        if (!Array.isArray(config.outcome) || config.outcome.length !== COUNT) return unavailable;
        const rows = config.outcome.map(definition);
        if (rows.some((row) => row === undefined)) return unavailable;
        const outcomes = rows as Definition[];
        if (
          new Set(outcomes.map((row) => row.id)).size !== COUNT ||
          new Set(outcomes.map((row) => row.rank)).size !== COUNT
        )
          return unavailable;
        const byId = new Map(outcomes.map((row) => [row.id, row]));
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
          const point: OutcomeReading = {
            at: reading.at,
            value: reading.status === "measured" ? display(reading.value) : null,
            met:
              reading.status === "measured" && typeof reading.met === "boolean"
                ? reading.met
                : null,
          };
          const previous = outcome.history.findIndex((entry) => entry.at === point.at);
          if (previous !== -1) outcome.history.splice(previous, 1);
          outcome.history.push(point);
          outcome.history.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
          if (outcome.history.length > HISTORY_LIMIT) outcome.history.shift();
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
        return {
          state: "ready",
          outcomes: outcomes
            .sort((a, b) => a.rank - b.rank)
            .map((row) => {
              const history = row.history
                .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
                .slice(-HISTORY_LIMIT);
              const { measure: _measure, target: _target, ...result } = row;
              return { ...result, history, last_reading: history.at(-1)?.value ?? null };
            }),
        };
      } catch {
        return unavailable;
      }
    },
  };
}
