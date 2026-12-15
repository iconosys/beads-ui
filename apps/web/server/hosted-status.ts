import { execFile } from "node:child_process";
import type { TomlTable, TomlValue } from "@beads-ui/core";
import { parseToml } from "@beads-ui/core";
import { readUserConfig } from "./config.ts";
import type { ApiContext, ApiReply, ApiRequest } from "./routes.ts";

export const DEFAULT_HOSTED_STATUS_COMMAND = ["hosted-status"];
export const SNAPSHOT_SCHEMA = "hosted-status-snapshot/1";
const TOOL_TIMEOUT_MS = 30_000;
const MAX_ROWS = 200;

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

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown): string | null =>
  typeof value === "string" && value !== "" ? value.slice(0, 200) : null;
const isTable = (value: TomlValue | undefined): value is TomlTable =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function lastWork(report: Json): string | null {
  const work = Array.isArray(report.work) ? report.work.filter(isObject) : [];
  const last = work[work.length - 1];
  if (last === undefined) return null;
  const task = text(last.task);
  const state = text(last.state);
  return task === null ? text(last.marker) : `${task} ${state ?? "unknown"}`;
}

function blocker(report: Json): string | null {
  const classes = Array.isArray(report.blockers) ? report.blockers.map(text) : [];
  const shown = classes.filter((value): value is string => value !== null);
  return shown.length === 0 ? null : shown.join(", ");
}

function awaiting(row: Json): string | null {
  const wait = isObject(row.awaiting) ? row.awaiting : {};
  if (wait.hold === true) return "owner hold";
  const recovery = text(wait.recovery);
  if (recovery !== null) return `owner recovery: ${recovery}`;
  const rollover = text(wait.rollover);
  if (rollover !== null) return `rollover: ${rollover}`;
  const slot = text(wait.slot);
  return slot === null ? null : `${slot} ${text(wait.phase) ?? ""}`.trim();
}

function toRow(row: unknown): HostedSessionRow | undefined {
  if (!isObject(row)) return undefined;
  const session = text(row.session);
  const health = text(row.health);
  if (session === null || health === null) return undefined;
  const report = isObject(row.report) ? row.report : undefined;
  const join = isObject(row.task_join) ? row.task_join : {};
  const age = row.age_s;
  return {
    session,
    label: text(row.label) ?? session,
    surface: text(row.surface) ?? "unknown",
    health,
    ageSeconds: typeof age === "number" && Number.isFinite(age) && age >= 0 ? age : null,
    activity: report === undefined ? null : text(report.activity),
    lastWork: report === undefined ? null : lastWork(report),
    blocker: report === undefined ? null : blocker(report),
    nextCheckAt: text(row.next_check_at),
    awaiting: awaiting(row),
    task: join.state === "verified" ? text(join.task) : null,
    taskState: join.state === "verified" ? text(join.authoritative_state) : null,
    stalled: row.possibly_stalled === true,
  };
}

export function parseSnapshot(stdout: string): HostedStatusView {
  let document: unknown;
  try {
    document = JSON.parse(stdout);
  } catch {
    return { state: "unavailable", reason: "the snapshot command printed no JSON" };
  }
  if (!isObject(document) || document.schema !== SNAPSHOT_SCHEMA) {
    return { state: "unavailable", reason: "the snapshot command printed no snapshot" };
  }
  if (document.available !== true || !Array.isArray(document.sessions)) {
    return { state: "unavailable", reason: text(document.reason) ?? "hosted status is off here" };
  }
  const rows = document.sessions
    .slice(0, MAX_ROWS)
    .map(toRow)
    .filter((row): row is HostedSessionRow => row !== undefined);
  return { state: "available", generatedAt: text(document.generated_at) ?? "", rows };
}

export function readHostedStatus(command: readonly string[]): Promise<HostedStatusView> {
  const [bin, ...args] = command;
  if (bin === undefined) return Promise.resolve({ state: "unavailable", reason: "no command" });
  return new Promise((resolve) => {
    execFile(
      bin,
      [...args, "snapshot", "--json"],
      { encoding: "utf8", timeout: TOOL_TIMEOUT_MS },
      (error, stdout) => {
        if (error === null) resolve(parseSnapshot(stdout));
        else if (error.killed === true) resolve({ state: "unavailable", reason: "timed out" });
        else if (typeof error.code === "number") {
          resolve({ state: "unavailable", reason: `exit ${error.code}` });
        } else resolve({ state: "unavailable", reason: "the snapshot command cannot run" });
      },
    );
  });
}

export async function hostedStatusCommand(context: ApiContext): Promise<string[]> {
  const file = await readUserConfig(context.dispatches.configEnv);
  const parsed = file.kind === "file" ? parseToml(file.text) : undefined;
  const root = parsed?.ok === true ? parsed.value : {};
  const table = isTable(root.hosted_status) ? root.hosted_status : {};
  const command = table.command;
  return Array.isArray(command) &&
    command.length > 0 &&
    command.every((arg) => typeof arg === "string")
    ? (command as string[])
    : [...DEFAULT_HOSTED_STATUS_COMMAND];
}

export async function hostedStatusRoute(
  _request: ApiRequest,
  context: ApiContext,
): Promise<ApiReply> {
  const view = await readHostedStatus(await hostedStatusCommand(context));
  return { status: 200, body: { asOf: context.now(), view } };
}
