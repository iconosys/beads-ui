import { CLOSE_REASON_CLASS, DEFAULT_CLOSE_REASON_CLASSES } from "./close-reason.js";
import { DEFAULT_ID_POLICY, type IdPolicy, parseIdPolicy } from "./mint.js";
import type { Result } from "./model.js";
import { windowMs } from "./snapshot.js";
import {
  DEFAULT_QUIET_SECONDS,
  DEFAULT_SYNC_TIMEOUT_SECONDS,
  MAX_SYNC_TIMEOUT_SECONDS,
  STORE_TOKEN,
  type SyncSettings,
} from "./sync.js";
import { isToken, TOKENS, type Token } from "./tokens.js";
import {
  BAND_LEVELS,
  BAND_PARTS,
  type BandLevel,
  type BandPart,
  type BandSettings,
  DEFAULT_BAND_SETTINGS,
  isBandLevel,
  isBandPart,
  isBandRows,
  MAX_BAND_ROWS,
} from "./views/band.js";
import {
  COLLAPSE_RULES,
  DEFAULT_PANEL_SETTINGS,
  isCollapseRule,
  isPanelMode,
  isShownCount,
  MAX_SHOWN,
  PANEL_MODES,
  type PanelSettings,
} from "./views/panel.js";
import { isSurfaceSetting, SURFACE_SETTINGS, type SurfaceSetting } from "./views/surfaces.js";

/** The settings the mod reads from `beads-ui.toml` (design, Configuration), at call time. */
export interface BeadsUiConfig {
  closeReasonClasses: readonly string[];
  idPolicy: IdPolicy;
  refreshSeconds: number;
  /**
   * The longest the pane waits between its own reads of the store while a live host refresher
   * cannot serve it: the spacing doubles from `refreshSeconds` up to this.
   */
  backoffMaxSeconds: number;
  softWipLimit: Readonly<Record<string, number>>;
}

export const CONFIG_FILE_NAME = "beads-ui.toml";

/** The band and the pane refresh at most this often (T-1.6), whatever the file says. */
export const MIN_REFRESH_SECONDS = 10;

export const DEFAULT_CONFIG: BeadsUiConfig = {
  closeReasonClasses: DEFAULT_CLOSE_REASON_CLASSES,
  idPolicy: DEFAULT_ID_POLICY,
  refreshSeconds: 10,
  backoffMaxSeconds: 300,
  softWipLimit: { in_progress: 5 },
};

export type TomlValue = string | number | boolean | string[] | TomlTable;
export interface TomlTable {
  [key: string]: TomlValue;
}

export interface TomlError {
  kind: "toml-error";
  line: number;
  message: string;
}

const BARE_KEY = /^[A-Za-z0-9_-]+$/;
const QUOTED_KEY = /^"([^"\\=]+)"$|^'([^'=]+)'$/;
const INTEGER = /^[+-]?(?:0|[1-9](?:_?[0-9])*)$/;
const FLOAT = /^[+-]?(?:0|[1-9](?:_?[0-9])*)\.[0-9](?:_?[0-9])*$/;

class TomlInvalid {
  readonly message: string;
  constructor(message: string) {
    this.message = message;
  }
}

const isTable = (value: TomlValue | undefined): value is TomlTable =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function withoutComment(line: string): string {
  let quote: string | undefined;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote === undefined) {
      if (ch === "#") return line.slice(0, i);
      if (ch === '"' || ch === "'") quote = ch;
    } else if (quote === '"' && ch === "\\") {
      i++;
    } else if (ch === quote) {
      quote = undefined;
    }
  }
  return line;
}

const ESCAPES: Readonly<Record<string, string>> = {
  '"': '"',
  "\\": "\\",
  n: "\n",
  t: "\t",
  r: "\r",
};

function readValue(text: string): [TomlValue, string] {
  const s = text.trimStart();
  if (s.startsWith('"')) {
    let out = "";
    for (let i = 1; i < s.length; i++) {
      const ch = s[i] ?? "";
      if (ch === '"') return [out, s.slice(i + 1)];
      if (ch === "\\") {
        const escaped = ESCAPES[s[i + 1] ?? ""];
        if (escaped === undefined) throw new TomlInvalid(`unsupported escape \\${s[i + 1] ?? ""}`);
        out += escaped;
        i++;
      } else {
        out += ch;
      }
    }
    throw new TomlInvalid("unterminated string");
  }
  if (s.startsWith("'")) {
    const end = s.indexOf("'", 1);
    if (end === -1) throw new TomlInvalid("unterminated string");
    return [s.slice(1, end), s.slice(end + 1)];
  }
  if (s.startsWith("{")) {
    const table: TomlTable = {};
    let rest = s.slice(1).trimStart();
    if (rest.startsWith("}")) return [table, rest.slice(1)];
    for (;;) {
      const eq = rest.indexOf("=");
      if (eq === -1) throw new TomlInvalid("expected key = value in an inline table");
      const key = rest.slice(0, eq).trim();
      if (!BARE_KEY.test(key)) throw new TomlInvalid(`invalid key ${JSON.stringify(key)}`);
      if (key in table) throw new TomlInvalid(`duplicate key ${key}`);
      const [value, after] = readValue(rest.slice(eq + 1));
      if (isTable(value)) throw new TomlInvalid("nested inline tables are not supported");
      table[key] = value;
      rest = after.trimStart();
      if (rest.startsWith(",")) {
        rest = rest.slice(1).trimStart();
        continue;
      }
      if (rest.startsWith("}")) return [table, rest.slice(1)];
      throw new TomlInvalid("expected , or } in an inline table");
    }
  }
  if (s.startsWith("[")) {
    const items: string[] = [];
    let rest = s.slice(1).trimStart();
    for (;;) {
      if (rest.startsWith("]")) return [items, rest.slice(1)];
      if (!rest.startsWith('"') && !rest.startsWith("'")) {
        throw new TomlInvalid("arrays hold strings only, on one line");
      }
      const [item, after] = readValue(rest);
      if (typeof item !== "string") throw new TomlInvalid("arrays hold strings only, on one line");
      items.push(item);
      rest = after.trimStart();
      if (rest.startsWith(",")) rest = rest.slice(1).trimStart();
      else if (!rest.startsWith("]")) throw new TomlInvalid("expected , or ] in an array");
    }
  }
  const token = /^[^\s,}]+/.exec(s)?.[0] ?? "";
  const rest = s.slice(token.length);
  if (token === "true") return [true, rest];
  if (token === "false") return [false, rest];
  if (INTEGER.test(token) || FLOAT.test(token)) return [Number(token.replace(/_/g, "")), rest];
  throw new TomlInvalid(`unsupported value ${JSON.stringify(token)}`);
}

/**
 * The TOML subset `beads-ui.toml` uses: `[table]` and `[dotted.table]` headers, `key = value`
 * with bare keys or quoted keys without escapes, basic and literal strings, integers, floats, booleans,
 * one-line arrays of strings, and flat inline tables.
 * Anything else is an error naming the line, never a guess.
 */
export function parseToml(text: string): Result<TomlTable, TomlError> {
  const root: TomlTable = {};
  let current = root;
  const lines = text.split(/\r?\n/);
  for (let index = 0; index < lines.length; index++) {
    const line = withoutComment(lines[index] ?? "").trim();
    const fail = (message: string) => ({
      ok: false as const,
      error: { kind: "toml-error" as const, line: index + 1, message },
    });
    if (line === "") continue;
    try {
      if (line.startsWith("[")) {
        if (line.startsWith("[[")) return fail("arrays of tables are not supported");
        if (!line.endsWith("]")) return fail("expected ] to end the table header");
        const path = line
          .slice(1, -1)
          .split(".")
          .map((part) => part.trim());
        if (path.some((part) => !BARE_KEY.test(part))) return fail("invalid table name");
        current = root;
        for (const part of path) {
          const next = current[part];
          if (next === undefined) {
            const table: TomlTable = {};
            current[part] = table;
            current = table;
          } else if (isTable(next)) {
            current = next;
          } else {
            return fail(`${part} is already a value, not a table`);
          }
        }
        continue;
      }
      const eq = line.indexOf("=");
      if (eq === -1) return fail("expected key = value");
      const written = line.slice(0, eq).trim();
      const quoted = QUOTED_KEY.exec(written);
      const key = quoted?.[1] ?? quoted?.[2] ?? written;
      if (key === written && !BARE_KEY.test(key)) {
        return fail(`invalid key ${JSON.stringify(key)}`);
      }
      if (key in current) return fail(`duplicate key ${key}`);
      const [value, rest] = readValue(line.slice(eq + 1));
      if (rest.trim() !== "") return fail(`unexpected text after the value: ${rest.trim()}`);
      current[key] = value;
    } catch (error) {
      if (error instanceof TomlInvalid) return fail(error.message);
      throw error;
    }
  }
  return { ok: true, value: root };
}

const joinPath = (dir: string, name: string) => `${dir.replace(/\/+$/, "")}/${name}`;

/**
 * The user's `beads-ui.toml`: `$XDG_CONFIG_HOME/beads-ui/beads-ui.toml`, else
 * `$HOME/.config/beads-ui/beads-ui.toml`; undefined with neither. `[sync]` is read from this
 * file alone, so a repository's own file can never name a command the mod runs.
 */
export function userConfigPath(env: {
  xdgConfigHome?: string | undefined;
  home?: string | undefined;
}): string | undefined {
  const configHome =
    env.xdgConfigHome !== undefined && env.xdgConfigHome !== ""
      ? env.xdgConfigHome
      : env.home !== undefined && env.home !== ""
        ? joinPath(env.home, ".config")
        : undefined;
  return configHome === undefined
    ? undefined
    : joinPath(joinPath(configHome, "beads-ui"), CONFIG_FILE_NAME);
}

/**
 * Where the mod looks for `beads-ui.toml`, in order; the first file that exists is used. The
 * repository root first, then the user's file (userConfigPath).
 */
export function configCandidates(
  repoRoot: string,
  env: { xdgConfigHome?: string | undefined; home?: string | undefined },
): string[] {
  const user = userConfigPath(env);
  const candidates = [joinPath(repoRoot, CONFIG_FILE_NAME)];
  if (user !== undefined) candidates.push(user);
  return candidates;
}

export interface ResolvedConfig {
  config: BeadsUiConfig;
  /** One line per setting the file got wrong; the default stands for each. */
  problems: string[];
}

const samePath = (a: string, b: string) => a.replace(/\/+$/, "") === b.replace(/\/+$/, "");

/**
 * The settings for the store at `storePath`: `[stores.<name>]` whose `path` is that store, else
 * `[stores.default]`, then `[views]`. No file (`text` undefined) gives the defaults.
 */
export function resolveConfig(text: string | undefined, storePath: string): ResolvedConfig {
  if (text === undefined) return { config: DEFAULT_CONFIG, problems: [] };
  const parsed = parseToml(text);
  if (!parsed.ok) {
    return {
      config: DEFAULT_CONFIG,
      problems: [
        `${CONFIG_FILE_NAME} line ${parsed.error.line}: ${parsed.error.message}; using the defaults`,
      ],
    };
  }
  const problems: string[] = [];
  const config: BeadsUiConfig = { ...DEFAULT_CONFIG };
  const closeReasons = parsed.value.close_reasons;
  if (closeReasons !== undefined) {
    const classes = isTable(closeReasons) ? closeReasons.classes : undefined;
    if (
      Array.isArray(classes) &&
      classes.length > 0 &&
      classes.every((one) => typeof one === "string" && CLOSE_REASON_CLASS.test(one)) &&
      new Set(classes).size === classes.length
    ) {
      config.closeReasonClasses = classes as string[];
    } else {
      problems.push("close_reasons.classes must list unique lowercase class names; using defaults");
    }
  }
  const stores = parsed.value.stores;
  const storeTables = isTable(stores) ? Object.values(stores).filter(isTable) : [];
  const store =
    storeTables.find(
      (table) => typeof table.path === "string" && samePath(table.path, storePath),
    ) ?? (isTable(stores) && isTable(stores.default) ? stores.default : undefined);

  if (store?.id_policy !== undefined) {
    const policy = typeof store.id_policy === "string" ? parseIdPolicy(store.id_policy) : undefined;
    if (policy?.ok === true) config.idPolicy = policy.value;
    else
      problems.push(
        `id_policy ${JSON.stringify(store.id_policy)} is not one of auto, fleet-slug, off; using ${DEFAULT_CONFIG.idPolicy}`,
      );
  }
  if (store?.refresh_seconds !== undefined) {
    const seconds = store.refresh_seconds;
    if (typeof seconds !== "number" || !Number.isInteger(seconds) || seconds < 1) {
      problems.push(
        `refresh_seconds must be a whole number of seconds; using ${DEFAULT_CONFIG.refreshSeconds}`,
      );
    } else if (seconds < MIN_REFRESH_SECONDS) {
      config.refreshSeconds = MIN_REFRESH_SECONDS;
      problems.push(
        `refresh_seconds ${seconds} is below ${MIN_REFRESH_SECONDS}; using ${MIN_REFRESH_SECONDS}`,
      );
    } else {
      config.refreshSeconds = seconds;
    }
  }
  if (store?.backoff_max_seconds !== undefined) {
    const seconds = store.backoff_max_seconds;
    if (typeof seconds !== "number" || !Number.isInteger(seconds) || seconds < 1) {
      problems.push(
        `backoff_max_seconds must be a whole number of seconds; using ${DEFAULT_CONFIG.backoffMaxSeconds}`,
      );
    } else {
      config.backoffMaxSeconds = seconds;
    }
  }
  if (config.backoffMaxSeconds < config.refreshSeconds) {
    if (store?.backoff_max_seconds !== undefined) {
      problems.push(
        `backoff_max_seconds ${config.backoffMaxSeconds} is below refresh_seconds; using ${config.refreshSeconds}`,
      );
    }
    config.backoffMaxSeconds = config.refreshSeconds;
  }
  const views = parsed.value.views;
  const limits = isTable(views) ? views.soft_wip_limit : undefined;
  if (limits !== undefined) {
    if (!isTable(limits)) {
      problems.push("soft_wip_limit must be an inline table such as { in_progress = 5 }");
    } else {
      const softWipLimit: Record<string, number> = {};
      for (const [status, limit] of Object.entries(limits)) {
        if (typeof limit === "number" && Number.isInteger(limit) && limit >= 0) {
          softWipLimit[status] = limit;
        } else {
          problems.push(`soft_wip_limit.${status} must be a whole number; ignored`);
        }
      }
      config.softWipLimit = softWipLimit;
    }
  }
  return { config, problems };
}

/**
 * `views.rank`'s default per surface (D-6, web app D-21): on in the web app, so cards can be
 * rearranged as shipped; the mod keeps sort-only views. The key turns it off for one store.
 */
export const WEB_RANK_DEFAULT = true;

export interface ResolvedRank {
  rank: boolean;
  problems: string[];
}

/**
 * `[views] rank`, read at call time, else the surface's default. A value that is not true or
 * false keeps the default with one line saying so; a file that does not parse is resolveConfig's
 * to report.
 */
export function resolveRank(text: string | undefined, surfaceDefault: boolean): ResolvedRank {
  const fallback = { rank: surfaceDefault, problems: [] };
  if (text === undefined) return fallback;
  const parsed = parseToml(text);
  if (!parsed.ok) return fallback;
  const views = parsed.value.views;
  const value = isTable(views) ? views.rank : undefined;
  if (value === undefined) return fallback;
  if (typeof value === "boolean") return { rank: value, problems: [] };
  return {
    rank: surfaceDefault,
    problems: [
      `views.rank must be true or false, not ${JSON.stringify(value)}; using ${surfaceDefault}`,
    ],
  };
}

/** The `beads-ui.toml` table of the web server's own settings. */
export const WEB_TABLE = "web";

export interface ResolvedWeb {
  /** As written: the server, not the parser, decides which address it accepts. */
  host?: string;
  port?: number;
  /**
   * The path the app is mounted under, such as `/beads/` behind app-portal: always with a leading
   * and a trailing slash. Unset is `/`.
   */
  basePath?: string;
  problems: string[];
}

const BASE_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** A base path as `/a/b/`, or undefined when it is not one: segments of letters, digits, `.`, `_`, `-`. */
export function normalizeBasePath(value: string): string | undefined {
  if (!value.startsWith("/")) return undefined;
  const segments = value.split("/").filter((segment) => segment !== "");
  if (!segments.every((segment) => BASE_SEGMENT.test(segment))) return undefined;
  return segments.length === 0 ? "/" : `/${segments.join("/")}/`;
}

/**
 * `[web] host`, `[web] port` and `[web] base_path`, read when the server starts. A wrong value is
 * left unset.
 */
export function resolveWeb(text: string | undefined): ResolvedWeb {
  const resolved: ResolvedWeb = { problems: [] };
  if (text === undefined) return resolved;
  const parsed = parseToml(text);
  if (!parsed.ok) return resolved;
  const table = parsed.value[WEB_TABLE];
  if (table === undefined) return resolved;
  if (!isTable(table)) {
    resolved.problems.push(`${WEB_TABLE} must be a table; using the defaults`);
    return resolved;
  }
  if (table.host !== undefined) {
    if (typeof table.host === "string") resolved.host = table.host;
    else resolved.problems.push(`web.host must be a string, not ${JSON.stringify(table.host)}`);
  }
  if (table.port !== undefined) {
    const port = table.port;
    if (typeof port === "number" && Number.isInteger(port) && port >= 0 && port <= 65_535) {
      resolved.port = port;
    } else {
      resolved.problems.push(
        `web.port must be a whole number from 0 to 65535, not ${JSON.stringify(port)}`,
      );
    }
  }
  if (table.base_path !== undefined) {
    const base =
      typeof table.base_path === "string" ? normalizeBasePath(table.base_path) : undefined;
    if (base !== undefined) resolved.basePath = base;
    else {
      resolved.problems.push(
        `web.base_path must be a path such as "/beads", not ${JSON.stringify(table.base_path)}`,
      );
    }
  }
  return resolved;
}

/** The `beads-ui.toml` table of the work-queue adapter (D-11, T-3.4). */
export const QUEUE_TABLE = "queue";

export interface ResolvedQueue {
  /** The queue's base URL, without a trailing slash; unset turns the adapter off. */
  url?: string;
  /** The repository name the queue keys this store by; the store's directory name when unset. */
  repo?: string;
  problems: string[];
}

const HTTP_URL = /^https?:\/\/[^\s/?#]+(\/[^\s?#]*)?$/;

/**
 * `[queue] url` and `[queue] repo`, read at call time. An empty url, the default, turns the
 * adapter off; one that is not an http or https URL also leaves it off and says so.
 */
export function resolveQueue(text: string | undefined): ResolvedQueue {
  const resolved: ResolvedQueue = { problems: [] };
  if (text === undefined) return resolved;
  const parsed = parseToml(text);
  if (!parsed.ok) return resolved;
  const table = parsed.value[QUEUE_TABLE];
  if (table === undefined) return resolved;
  if (!isTable(table)) {
    resolved.problems.push(`${QUEUE_TABLE} must be a table; the queue adapter is off`);
    return resolved;
  }
  const { url, repo } = table;
  if (url !== undefined && url !== "") {
    if (typeof url === "string" && HTTP_URL.test(url)) resolved.url = url.replace(/\/+$/, "");
    else
      resolved.problems.push(
        `queue.url must be an http or https URL, not ${JSON.stringify(url)}; the queue adapter is off`,
      );
  }
  if (repo !== undefined) {
    if (typeof repo === "string" && repo !== "") resolved.repo = repo;
    else
      resolved.problems.push(`queue.repo must be a repository name, not ${JSON.stringify(repo)}`);
  }
  return resolved;
}

/** The `beads-ui.toml` table of Analytics' settings (T-3.3). */
export const ANALYTICS_TABLE = "analytics";

export interface ResolvedAnalytics {
  /** The Claude Code cost export to read, an OTLP JSON Lines file; unset shows no cost. */
  costExport?: string;
  problems: string[];
}

/** `[analytics] cost_export`, read at call time. */
export function resolveAnalytics(text: string | undefined): ResolvedAnalytics {
  const resolved: ResolvedAnalytics = { problems: [] };
  if (text === undefined) return resolved;
  const parsed = parseToml(text);
  if (!parsed.ok) return resolved;
  const table = parsed.value[ANALYTICS_TABLE];
  if (table === undefined) return resolved;
  if (!isTable(table)) {
    resolved.problems.push(`${ANALYTICS_TABLE} must be a table; no cost export is read`);
    return resolved;
  }
  const path = table.cost_export;
  if (path === undefined || path === "") return resolved;
  if (typeof path === "string") resolved.costExport = path;
  else
    resolved.problems.push(
      `analytics.cost_export must be a file path, not ${JSON.stringify(path)}; no cost export is read`,
    );
  return resolved;
}

/** The `beads-ui.toml` table of the band's settings (T-1B.5, T-1B.11). */
export const BAND_TABLE = "band";

export interface ResolvedBand {
  settings: BandSettings;
  /** One line per band setting the file got wrong; the default stands for each. */
  problems: string[];
}

function partsOf(value: unknown, problems: string[], where: string): BandPart[] | undefined {
  if (!Array.isArray(value)) {
    problems.push(`${where} must be a list of parts such as ["total", "open"]; using the default`);
    return undefined;
  }
  const parts: BandPart[] = [];
  for (const item of value) {
    if (typeof item === "string" && isBandPart(item)) {
      if (!parts.includes(item)) parts.push(item);
    } else {
      problems.push(
        `${where}: ${JSON.stringify(item)} is not one of ${BAND_PARTS.join(", ")}; ignored`,
      );
    }
  }
  return parts;
}

function windowOf(value: unknown, problems: string[], where: string): string | undefined {
  if (typeof value === "string" && windowMs(value) !== undefined) return value.trim();
  problems.push(
    `${where} ${JSON.stringify(value)} is not a window such as 24h, 90m, 7d or 2w; using the default`,
  );
  return undefined;
}

function bandRowsOf(value: unknown, problems: string[], where: string): number | undefined {
  if (isBandRows(value)) return value;
  problems.push(
    `${where} ${JSON.stringify(value)} is not a whole number from 1 to ${MAX_BAND_ROWS}; using the default`,
  );
  return undefined;
}

function bandLevelOf(value: unknown, problems: string[], where: string): BandLevel | undefined {
  if (isBandLevel(value)) return value;
  problems.push(
    `${where} ${JSON.stringify(value)} is not one of ${BAND_LEVELS.join(", ")}; using the default`,
  );
  return undefined;
}

/**
 * The band's settings from `[band]`: `done_window`, `parts`, `debug`, `rows` and `level`, read at
 * call time.
 */
export function resolveBand(text: string | undefined): ResolvedBand {
  const settings: BandSettings = {
    ...DEFAULT_BAND_SETTINGS,
    parts: [...DEFAULT_BAND_SETTINGS.parts],
  };
  const problems: string[] = [];
  if (text === undefined) return { settings, problems };
  const parsed = parseToml(text);
  if (!parsed.ok) return { settings, problems };
  const band = parsed.value[BAND_TABLE];
  if (band === undefined) return { settings, problems };
  if (!isTable(band)) {
    problems.push(`${BAND_TABLE} must be a table; using the band's defaults`);
    return { settings, problems };
  }
  if (band.done_window !== undefined) {
    const span = windowOf(band.done_window, problems, "band.done_window");
    if (span !== undefined) settings.doneWindow = span;
  }
  if (band.parts !== undefined) {
    const parts = partsOf(band.parts, problems, "band.parts");
    if (parts !== undefined) settings.parts = parts;
  }
  if (band.debug !== undefined) {
    if (typeof band.debug === "boolean") settings.debug = band.debug;
    else problems.push("band.debug must be true or false; using false");
  }
  if (band.rows !== undefined) {
    const rows = bandRowsOf(band.rows, problems, "band.rows");
    if (rows !== undefined) settings.rows = rows;
  }
  if (band.level !== undefined) {
    const level = bandLevelOf(band.level, problems, "band.level");
    if (level !== undefined) settings.level = level;
  }
  return { settings, problems };
}

/** The band settings the pane changed, kept in `$.store` until Save to file writes them. */
export interface BandOverrides {
  doneWindow?: string;
  parts?: BandPart[];
  debug?: boolean;
  rows?: number;
  level?: BandLevel;
}

/** Reads the pane's stored band settings, dropping anything malformed. */
export function bandOverridesOf(value: unknown): BandOverrides {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  const record = value as Record<string, unknown>;
  const overrides: BandOverrides = {};
  const ignored: string[] = [];
  if (record.doneWindow !== undefined) {
    const span = windowOf(record.doneWindow, ignored, "doneWindow");
    if (span !== undefined) overrides.doneWindow = span;
  }
  if (record.parts !== undefined) {
    const parts = partsOf(record.parts, ignored, "parts");
    if (parts !== undefined) overrides.parts = parts;
  }
  if (typeof record.debug === "boolean") overrides.debug = record.debug;
  if (isBandRows(record.rows)) overrides.rows = record.rows;
  if (isBandLevel(record.level)) overrides.level = record.level;
  return overrides;
}

export const withOverrides = (settings: BandSettings, overrides: BandOverrides): BandSettings => ({
  ...settings,
  ...(overrides.doneWindow === undefined ? {} : { doneWindow: overrides.doneWindow }),
  ...(overrides.parts === undefined ? {} : { parts: [...overrides.parts] }),
  ...(overrides.debug === undefined ? {} : { debug: overrides.debug }),
  ...(overrides.rows === undefined ? {} : { rows: overrides.rows }),
  ...(overrides.level === undefined ? {} : { level: overrides.level }),
});

const HEADER = /^\s*\[([^\]]*)\]\s*(?:#.*)?$/;

/**
 * `text` with its `[name]` table replaced by `lines` (appended when it has none), every other
 * line kept as written; a file that does not exist yet (`undefined`) becomes the table alone.
 */
function withTable(text: string | undefined, name: string, lines: readonly string[]): string {
  const table = [`[${name}]`, ...lines];
  if (text === undefined || text.trim() === "") return `${table.join("\n")}\n`;
  const all = text.replace(/\n$/, "").split("\n");
  const start = all.findIndex((line) => HEADER.exec(line)?.[1]?.trim() === name);
  if (start === -1) return `${[...all, "", ...table].join("\n")}\n`;
  let end = start + 1;
  while (end < all.length && !HEADER.test(all[end] ?? "")) end++;
  while (end > start + 1 && (all[end - 1] ?? "").trim() === "") end--;
  return `${[...all.slice(0, start), ...table, ...all.slice(end)].join("\n")}\n`;
}

/** `text` with its `[band]` table replaced by `settings`, every other line kept as written. */
export function withBandTable(text: string | undefined, settings: BandSettings): string {
  return withTable(text, BAND_TABLE, [
    `done_window = ${JSON.stringify(settings.doneWindow)}`,
    `parts = [${settings.parts.map((part) => JSON.stringify(part)).join(", ")}]`,
    `debug = ${settings.debug ? "true" : "false"}`,
    `rows = ${settings.rows}`,
    `level = ${JSON.stringify(settings.level)}`,
  ]);
}

/** The `beads-ui.toml` table of the task panel's settings (T-2B.2, T-2B.8). */
export const PANEL_TABLE = "panel";

export interface ResolvedPanel {
  settings: PanelSettings;
  /** One line per panel setting the file got wrong; the default stands for each. */
  problems: string[];
}

/**
 * The task panel's settings from `[panel]`: `shown`, `collapse`, `mode` and `open_at_start`,
 * read at call time.
 */
export function resolvePanel(text: string | undefined): ResolvedPanel {
  const settings: PanelSettings = { ...DEFAULT_PANEL_SETTINGS };
  const problems: string[] = [];
  if (text === undefined) return { settings, problems };
  const parsed = parseToml(text);
  if (!parsed.ok) return { settings, problems };
  const panel = parsed.value[PANEL_TABLE];
  if (panel === undefined) return { settings, problems };
  if (!isTable(panel)) {
    problems.push(`${PANEL_TABLE} must be a table; using the panel's defaults`);
    return { settings, problems };
  }
  if (panel.shown !== undefined) {
    if (isShownCount(panel.shown)) settings.shown = panel.shown;
    else
      problems.push(
        `panel.shown must be a whole number from 1 to ${MAX_SHOWN}; using ${DEFAULT_PANEL_SETTINGS.shown}`,
      );
  }
  if (panel.collapse !== undefined) {
    if (isCollapseRule(panel.collapse)) settings.collapse = panel.collapse;
    else
      problems.push(
        `panel.collapse ${JSON.stringify(panel.collapse)} is not one of ${COLLAPSE_RULES.join(", ")}; using ${DEFAULT_PANEL_SETTINGS.collapse}`,
      );
  }
  if (panel.mode !== undefined) {
    if (isPanelMode(panel.mode)) settings.mode = panel.mode;
    else
      problems.push(
        `panel.mode ${JSON.stringify(panel.mode)} is not one of ${PANEL_MODES.join(", ")}; using ${DEFAULT_PANEL_SETTINGS.mode}`,
      );
  }
  if (panel.open_at_start !== undefined) {
    if (typeof panel.open_at_start === "boolean") settings.openAtStart = panel.open_at_start;
    else
      problems.push(
        `panel.open_at_start must be true or false; using ${DEFAULT_PANEL_SETTINGS.openAtStart}`,
      );
  }
  return { settings, problems };
}

/** `text` with its `[panel]` table replaced by `settings`, every other line kept as written. */
export function withPanelTable(text: string | undefined, settings: PanelSettings): string {
  return withTable(text, PANEL_TABLE, [
    `shown = ${settings.shown}`,
    `collapse = ${JSON.stringify(settings.collapse)}`,
    `mode = ${JSON.stringify(settings.mode)}`,
    `open_at_start = ${settings.openAtStart}`,
  ]);
}

/** The `beads-ui.toml` table naming the surfaces each view draws on (D-35, T-2C.1). */
export const SURFACES_TABLE = "surfaces";

export interface ResolvedSurfaces {
  /** One setting per view the table names; a view it does not name draws on both. */
  settings: Record<string, SurfaceSetting>;
  /** One line per entry the file got wrong; that view draws on both. */
  problems: string[];
}

/**
 * `[surfaces]`, read at call time: one key per view id, `both`, `band` or `pane`. A key naming
 * no view the registry holds is kept, so a view registered later reads it too.
 */
export function resolveSurfaces(text: string | undefined): ResolvedSurfaces {
  const settings: Record<string, SurfaceSetting> = {};
  const problems: string[] = [];
  if (text === undefined) return { settings, problems };
  const parsed = parseToml(text);
  if (!parsed.ok) return { settings, problems };
  const table = parsed.value[SURFACES_TABLE];
  if (table === undefined) return { settings, problems };
  if (!isTable(table)) {
    problems.push(`${SURFACES_TABLE} must be a table; every view draws on both surfaces`);
    return { settings, problems };
  }
  for (const [view, value] of Object.entries(table)) {
    if (isSurfaceSetting(value)) settings[view] = value;
    else
      problems.push(
        `surfaces.${view} ${JSON.stringify(value)} is not one of ${SURFACE_SETTINGS.join(", ")}; using both`,
      );
  }
  return { settings, problems };
}

/**
 * `text` with its `[surfaces]` table replaced by `settings`, every other line kept as written;
 * with no setting and no table in the file, `text` as it was.
 */
export function withSurfacesTable(
  text: string,
  settings: Readonly<Record<string, SurfaceSetting>>,
): string {
  const entries = Object.entries(settings);
  const has = text.split("\n").some((line) => HEADER.exec(line)?.[1]?.trim() === SURFACES_TABLE);
  if (entries.length === 0 && !has) return text;
  return withTable(
    text,
    SURFACES_TABLE,
    entries.map(([view, setting]) => `${view} = ${JSON.stringify(setting)}`),
  );
}

/** The `beads-ui.toml` table of hex colours, one key per token (D-43, T-2C.9). */
export const THEME_TABLE = "theme";

export interface ResolvedTheme {
  /** The hex value of each token the table sets; every other token keeps its theme key. */
  overrides: Partial<Record<Token, string>>;
  /** One line per key the file got wrong, naming it; that token keeps its theme key. */
  problems: string[];
}

const HEX_COLOR = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

/**
 * `[theme]`, read at call time: `"<token>" = "#rrggbb"` (or `#rgb`) for any D-19 token. A key
 * naming no token, or a value that is not a hex colour, is ignored with one line naming the key.
 */
export function resolveTheme(text: string | undefined): ResolvedTheme {
  const overrides: Partial<Record<Token, string>> = {};
  const problems: string[] = [];
  if (text === undefined) return { overrides, problems };
  const parsed = parseToml(text);
  if (!parsed.ok) return { overrides, problems };
  const table = parsed.value[THEME_TABLE];
  if (table === undefined) return { overrides, problems };
  if (!isTable(table)) {
    problems.push(`${THEME_TABLE} must be a table; using the theme's colours`);
    return { overrides, problems };
  }
  for (const [key, value] of Object.entries(table)) {
    if (!isToken(key)) {
      problems.push(`theme.${key} names no token; it is one of ${TOKENS.join(", ")}`);
    } else if (typeof value === "string" && HEX_COLOR.test(value)) {
      overrides[key] = value;
    } else {
      problems.push(
        `theme.${key} ${JSON.stringify(value)} is not a hex colour such as "#d77757"; using the theme's colour`,
      );
    }
  }
  return { overrides, problems };
}

/** The `beads-ui.toml` table of the row indicators and the glyphs' form (D-41, T-2C.10). */
export const INDICATORS_TABLE = "indicators";

export interface ResolvedGlyphs {
  /** True: every table glyph draws its ASCII form (glyphs.ts). */
  ascii: boolean;
  /** One switch per indicator the table sets; an indicator it does not set is on (D-41). */
  switches: Record<string, boolean>;
  problems: string[];
}

/**
 * `[indicators]`, read at call time: `ascii`, true to draw every glyph of the table in its ASCII
 * form, and one boolean per indicator of the registry (D-41), each on unless set to false. A key
 * naming no indicator yet is kept, so an indicator registered later reads it too.
 */
export function resolveGlyphs(text: string | undefined): ResolvedGlyphs {
  const problems: string[] = [];
  const switches: Record<string, boolean> = {};
  const none = () => ({ ascii: false, switches, problems });
  if (text === undefined) return none();
  const parsed = parseToml(text);
  if (!parsed.ok) return none();
  const table = parsed.value[INDICATORS_TABLE];
  if (table === undefined) return none();
  if (!isTable(table)) {
    problems.push(`${INDICATORS_TABLE} must be a table; drawing the glyphs and every indicator`);
    return none();
  }
  let ascii = false;
  for (const [key, value] of Object.entries(table)) {
    if (typeof value !== "boolean") {
      problems.push(
        key === "ascii"
          ? `${INDICATORS_TABLE}.ascii must be true or false; drawing the glyphs`
          : `${INDICATORS_TABLE}.${key} must be true or false; drawing it`,
      );
    } else if (key === "ascii") {
      ascii = value;
    } else {
      switches[key] = value;
    }
  }
  return { ascii, switches, problems };
}

/**
 * `text` with its `[indicators]` table replaced by `ascii` and `switches`, every other line kept
 * as written.
 */
export function withIndicatorsTable(
  text: string | undefined,
  ascii: boolean,
  switches: Readonly<Record<string, boolean>>,
): string {
  return withTable(text, INDICATORS_TABLE, [
    `ascii = ${ascii}`,
    ...Object.entries(switches).map(([key, on]) => `${tomlKey(key)} = ${on}`),
  ]);
}

/** A table key as TOML writes it: bare when it can be, else quoted. */
const tomlKey = (key: string): string => (/^[A-Za-z0-9_-]+$/.test(key) ? key : JSON.stringify(key));

/** The `beads-ui.toml` table of the publish run after an edit (D-33, T-2B.6). */
export const SYNC_TABLE = "sync";

export interface ResolvedSync {
  /** Undefined when `sync.command` is unset or empty: nothing publishes. */
  settings: SyncSettings | undefined;
  /** One line per sync setting the file got wrong. */
  problems: string[];
}

const wholeSeconds = (value: unknown, max: number): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= max;

/**
 * The publish settings from `[sync]`, read at call time: `command`, an argument list whose
 * `{store}` is the written store's directory; `quiet_seconds` (default 10), the quiet after the
 * last write; `timeout_seconds` (default 300, at most 600). An unset or empty command, or one
 * that is not a list of strings, publishes nothing.
 */
export function resolveSync(text: string | undefined): ResolvedSync {
  const problems: string[] = [];
  if (text === undefined) return { settings: undefined, problems };
  const parsed = parseToml(text);
  if (!parsed.ok) return { settings: undefined, problems };
  const sync = parsed.value[SYNC_TABLE];
  if (sync === undefined) return { settings: undefined, problems };
  if (!isTable(sync)) {
    problems.push(`${SYNC_TABLE} must be a table; nothing is published`);
    return { settings: undefined, problems };
  }
  const command = sync.command;
  if (command === undefined) return { settings: undefined, problems };
  if (!Array.isArray(command)) {
    problems.push(
      `sync.command must be a list of arguments such as ["publish", "--repo", "${STORE_TOKEN}"]; nothing is published`,
    );
    return { settings: undefined, problems };
  }
  if (command.length === 0 || (command[0] ?? "").trim() === "") {
    return { settings: undefined, problems };
  }
  const settings: SyncSettings = {
    command: [...command],
    quietSeconds: DEFAULT_QUIET_SECONDS,
    timeoutSeconds: DEFAULT_SYNC_TIMEOUT_SECONDS,
  };
  if (sync.quiet_seconds !== undefined) {
    if (wholeSeconds(sync.quiet_seconds, Number.MAX_SAFE_INTEGER)) {
      settings.quietSeconds = sync.quiet_seconds;
    } else {
      problems.push(
        `sync.quiet_seconds must be a whole number of seconds from 1; using ${DEFAULT_QUIET_SECONDS}`,
      );
    }
  }
  if (sync.timeout_seconds !== undefined) {
    if (wholeSeconds(sync.timeout_seconds, MAX_SYNC_TIMEOUT_SECONDS)) {
      settings.timeoutSeconds = sync.timeout_seconds;
    } else {
      problems.push(
        `sync.timeout_seconds must be a whole number of seconds from 1 to ${MAX_SYNC_TIMEOUT_SECONDS}; using ${DEFAULT_SYNC_TIMEOUT_SECONDS}`,
      );
    }
  }
  return { settings, problems };
}

/** The `beads-ui.toml` table naming the held store's command (D-37, T-2C.5). */
export const REVIEW_TABLE = "review";

export interface ResolvedReview {
  /** Undefined when `review.command` is unset or empty: no held items are read or shown. */
  command: string[] | undefined;
  /** One line per review setting the file got wrong. */
  problems: string[];
}

/**
 * `[review] command` from the user's own `beads-ui.toml`, read at call time: an argument list that
 * runs the held store's tool (on the fleet, `held_cli.py`), whose `review`, `show` and `answer`
 * verbs the mod and the host refresher run with no shell. Unset, empty or not a list of strings,
 * nothing is read.
 */
export function resolveReview(text: string | undefined): ResolvedReview {
  const problems: string[] = [];
  if (text === undefined) return { command: undefined, problems };
  const parsed = parseToml(text);
  if (!parsed.ok) return { command: undefined, problems };
  const review = parsed.value[REVIEW_TABLE];
  if (review === undefined) return { command: undefined, problems };
  if (!isTable(review)) {
    problems.push(`${REVIEW_TABLE} must be a table; no held items are read`);
    return { command: undefined, problems };
  }
  const command = review.command;
  if (command === undefined) return { command: undefined, problems };
  if (!Array.isArray(command) || !command.every((arg) => typeof arg === "string")) {
    problems.push(
      `review.command must be a list of arguments such as ["held_cli.py"]; no held items are read`,
    );
    return { command: undefined, problems };
  }
  if (command.length === 0 || (command[0] ?? "").trim() === "") {
    return { command: undefined, problems };
  }
  return { command: [...command], problems };
}
