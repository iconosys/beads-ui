import {
  type BuryEntry,
  parseToml,
  type TomlTable,
  type TomlValue,
  tokenizeFeedFilter,
} from "@beads-ui/core";
import type { BdClient } from "@sergeiwallace/beads-ui-bd-node";
import { type ConfigEnv, readUserConfig } from "./config.ts";
import type { OpenStore, StoreRegistry } from "./registry.ts";

/** The `beads-ui.toml` table of the per-host repository allowlist (D-18). */
export const HOSTS_TABLE = "hosts";

/**
 * The repositories a host may show, read at call time from the user's `beads-ui.toml` alone, so a
 * repository's own file can never list itself. Unreadable is never an empty list: it is a reason.
 */
export type Allowlist =
  | { ok: true; repos: ReadonlySet<string>; source: string }
  | { ok: false; reason: string };

const isTable = (value: TomlValue | undefined): value is TomlTable =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * This host's allowlist, `[hosts] allow_repos`; with `host`, another host's published copy,
 * `[hosts.<host>] allow_repos`. Any failure to read it is an unreadable allowlist, never a guess.
 */
export async function readAllowlist(env: ConfigEnv, host?: string): Promise<Allowlist> {
  const where = host === undefined ? "[hosts] allow_repos" : `[hosts.${host}] allow_repos`;
  const file = await readUserConfig(env);
  if (file.kind === "none") {
    return {
      ok: false,
      reason: `${where} cannot be read: neither XDG_CONFIG_HOME nor HOME is set`,
    };
  }
  if (file.kind === "error") {
    return { ok: false, reason: `${where} cannot be read: ${file.path}: ${file.message}` };
  }
  const parsed = parseToml(file.text);
  if (!parsed.ok) {
    return {
      ok: false,
      reason: `${where} cannot be read: ${file.path} line ${parsed.error.line}: ${parsed.error.message}`,
    };
  }
  const hosts = parsed.value[HOSTS_TABLE];
  const table = host === undefined ? hosts : isTable(hosts) ? hosts[host] : undefined;
  const list = isTable(table) ? table.allow_repos : undefined;
  if (list === undefined) return { ok: false, reason: `${where} is missing from ${file.path}` };
  if (!Array.isArray(list) || list.some((repo) => repo.trim() === "")) {
    return { ok: false, reason: `${where} in ${file.path} must be a list of repository names` };
  }
  return { ok: true, repos: new Set(list), source: file.path };
}

/** Whether `repo` is on `allowlist`; an unreadable allowlist allows nothing. */
export const isAllowed = (allowlist: Allowlist, repo: string | undefined): boolean =>
  allowlist.ok && repo !== undefined && allowlist.repos.has(repo);

/** The health line for an `allow_repos` entry that names more than one repository on the host. */
export const ambiguousLine = (entry: string): string =>
  `[hosts] allow_repos entry ${JSON.stringify(entry)} names more than one repository on this host, so none of them is opened through it; name it as owner/name or by its path`;

const counted = (count: number, one: string, many: string) =>
  count === 1 ? `1 ${one}` : `${count} ${many}`;

/**
 * What the allowlist hid, for the health line: rows dropped per source (the work queue), the
 * host's stores left closed, entries naming more than one repository, or that the allowlist could
 * not be read at all. It counts and never names a hidden repository.
 */
export class AllowlistHealth {
  readonly #hidden = new Map<string, number>();
  #stores = 0;
  #ambiguous: readonly string[] = [];
  #unreadable: string | undefined;
  #tenantStores = 0;
  #tenantRows = 0;
  #unattributed = 0;
  #tenantUnreadable: string | undefined;

  /** The rows `source` dropped under a readable allowlist. */
  record(source: string, hidden: number): void {
    this.#unreadable = undefined;
    if (hidden === 0) this.#hidden.delete(source);
    else this.#hidden.set(source, hidden);
  }

  /** The host's stores left closed, and the entries naming more than one, under a readable allowlist. */
  recordStores(hidden: number, ambiguous: readonly string[]): void {
    this.#unreadable = undefined;
    this.#stores = hidden;
    this.#ambiguous = ambiguous;
  }

  /** The allowlist could not be read: nothing is shown, so no earlier count stands. */
  unreadable(reason: string): void {
    this.#hidden.clear();
    this.#stores = 0;
    this.#ambiguous = [];
    this.#unreadable = reason;
  }

  /** The open stores the tenant guard refused on the feed's last read. */
  recordTenant(refused: number): void {
    this.#tenantUnreadable = undefined;
    this.#tenantStores = refused;
  }

  /** The feed's review items dropped for having no repository, or for another tenant's store. */
  recordFeedRows(dropped: { unattributed: number; tenant: number }): void {
    this.#unattributed = dropped.unattributed;
    this.#tenantRows = dropped.tenant;
  }

  /** The tenant declaration could not be read: the feed reads no store, so no tenant count stands. */
  tenantUnreadable(reason: string): void {
    this.#tenantStores = 0;
    this.#tenantRows = 0;
    this.#tenantUnreadable = reason;
  }

  get hidden(): number {
    let total = this.#stores;
    for (const count of this.#hidden.values()) total += count;
    return total;
  }

  /** The hidden-count line, or undefined while nothing is hidden. */
  line(): string | undefined {
    let rows = 0;
    for (const count of this.#hidden.values()) rows += count;
    const parts = [
      ...(this.#stores === 0 ? [] : [counted(this.#stores, "store", "stores")]),
      ...(rows === 0 ? [] : [counted(rows, "row", "rows")]),
    ];
    if (parts.length === 0) return undefined;
    const one = parts.length === 1 && this.#stores + rows === 1;
    return `${parts.join(" and ")} from repositories not on this host's allowlist ${one ? "is" : "are"} hidden`;
  }

  /** Every health line: the unreadable allowlist alone, else the hidden count and each ambiguous entry. */
  lines(): string[] {
    if (this.#unreadable !== undefined) {
      return [`the allowlist is unreadable, so no store or row is shown: ${this.#unreadable}`];
    }
    const line = this.line();
    return [
      ...(line === undefined ? [] : [line]),
      ...this.#ambiguous.map(ambiguousLine),
      ...this.#feedLines(),
    ];
  }

  #feedLines(): string[] {
    const verb = (count: number) => (count === 1 ? "is" : "are");
    const lines: string[] = [];
    if (this.#tenantUnreadable !== undefined) {
      lines.push(
        `the tenant declaration cannot be read, so the feed reads no store: ${this.#tenantUnreadable}`,
      );
    }
    if (this.#tenantStores > 0) {
      lines.push(
        `${counted(this.#tenantStores, "store", "stores")} whose remote belongs to another tenant ${verb(this.#tenantStores)} refused`,
      );
    }
    if (this.#tenantRows > 0) {
      lines.push(
        `${counted(this.#tenantRows, "row", "rows")} from another tenant's stores ${verb(this.#tenantRows)} hidden`,
      );
    }
    if (this.#unattributed > 0) {
      lines.push(
        `${counted(this.#unattributed, "review item", "review items")} with no repository ${verb(this.#unattributed)} dropped`,
      );
    }
    return lines;
  }
}

/**
 * The rows whose repository is on the allowlist, every other row dropped and counted under
 * `source`. A row with no repository is dropped too; an unreadable allowlist keeps nothing and
 * says so in the health line in place of any earlier count.
 */
export function filterAllowed<T>(
  rows: readonly T[],
  repoOf: (row: T) => string | undefined,
  allowlist: Allowlist,
  health: AllowlistHealth,
  source: string,
): T[] {
  if (!allowlist.ok) {
    health.unreadable(allowlist.reason);
    return [];
  }
  const kept = rows.filter((row) => isAllowed(allowlist, repoOf(row)));
  health.record(source, rows.length - kept.length);
  return kept;
}

/** A store read refused because no store, or not the one asked for, is open on this host. */
export class StoreClosed extends Error {}

/**
 * This deployment's tenant and the remote patterns of every other tenant (feed design D-5),
 * `[hosts] tenant` and `[hosts] other_tenant_remotes`, read at call time beside the allowlist.
 * Missing or malformed is never a default: it is a reason, and the feed then reads no store.
 */
export type TenantDeclaration =
  | { ok: true; tenant: string; otherTenantRemotes: readonly string[]; source: string }
  | { ok: false; reason: string };

const TENANT_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export async function readTenant(env: ConfigEnv): Promise<TenantDeclaration> {
  const where = "[hosts] tenant";
  const file = await readUserConfig(env);
  if (file.kind === "none") {
    return {
      ok: false,
      reason: `${where} cannot be read: neither XDG_CONFIG_HOME nor HOME is set`,
    };
  }
  if (file.kind === "error") {
    return { ok: false, reason: `${where} cannot be read: ${file.path}: ${file.message}` };
  }
  const parsed = parseToml(file.text);
  if (!parsed.ok) {
    return {
      ok: false,
      reason: `${where} cannot be read: ${file.path} line ${parsed.error.line}: ${parsed.error.message}`,
    };
  }
  const hosts = parsed.value[HOSTS_TABLE];
  const tenant = isTable(hosts) ? hosts.tenant : undefined;
  if (tenant === undefined) return { ok: false, reason: `${where} is missing from ${file.path}` };
  if (typeof tenant !== "string" || !TENANT_NAME.test(tenant)) {
    return {
      ok: false,
      reason: `${where} must be a name of letters, digits, ".", "_" or "-" in ${file.path}`,
    };
  }
  const patterns = isTable(hosts) ? hosts.other_tenant_remotes : undefined;
  if (patterns === undefined) {
    return { ok: true, tenant, otherTenantRemotes: [], source: file.path };
  }
  if (
    !Array.isArray(patterns) ||
    patterns.some((pattern) => typeof pattern !== "string" || patternSegments(pattern).length === 0)
  ) {
    return {
      ok: false,
      reason: `[hosts] other_tenant_remotes must be a list of remote patterns such as "github.com/org/*" in ${file.path}`,
    };
  }
  return { ok: true, tenant, otherTenantRemotes: patterns as string[], source: file.path };
}

const patternSegments = (pattern: string): string[] =>
  pattern
    .trim()
    .toLowerCase()
    .split("/")
    .filter((part) => part !== "");

const escapeRegExp = (text: string): string => text.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");

const segmentMatches = (pattern: string, segment: string): boolean => {
  const body = pattern.split("*").map(escapeRegExp).join(".*");
  return new RegExp(`^${body}$`).test(segment);
};

/**
 * Whether a remote (host then path segments, as the registry reads it) is another tenant's: a
 * pattern's segments match the remote's leading segments, case folded, `*` within a segment
 * matching any run of characters. A store with no remote matches no pattern.
 */
export function isOtherTenantRemote(
  remote: readonly string[] | undefined,
  patterns: readonly string[],
): boolean {
  if (remote === undefined) return false;
  const segments = remote.map((segment) => segment.toLowerCase());
  return patterns.some((pattern) => {
    const parts = patternSegments(pattern);
    return (
      parts.length > 0 &&
      parts.length <= segments.length &&
      parts.every((part, i) => segmentMatches(part, segments[i] ?? ""))
    );
  });
}

/** The stores the feed may read: open under the allowlist, and no other tenant's. */
export type FeedAccess =
  | {
      ok: true;
      stores: OpenStore[];
      /** The allowlist entries of the open stores the tenant guard refused. */
      refused: ReadonlySet<string>;
    }
  | { ok: false; reason: string };

/**
 * The feed's view of the host's stores: the registry's open stores (D-18) less every store whose
 * remote matches an other-tenant pattern, which is counted on the health line and never read. A
 * tenant declaration that cannot be read opens no store for the feed.
 */
export async function feedAccess(
  registry: StoreRegistry,
  tenant: TenantDeclaration,
  health: AllowlistHealth,
): Promise<FeedAccess> {
  if (!tenant.ok) {
    health.tenantUnreadable(tenant.reason);
    return { ok: false, reason: `the feed reads no store: ${tenant.reason}` };
  }
  let open: OpenStore[];
  try {
    open = await registry.open();
  } catch (error) {
    if (error instanceof StoreClosed) return { ok: false, reason: error.message };
    throw error;
  }
  const refused = open.filter((store) =>
    isOtherTenantRemote(store.remote, tenant.otherTenantRemotes),
  );
  health.recordTenant(refused.length);
  return {
    ok: true,
    stores: open.filter((store) => !refused.includes(store)),
    refused: new Set(refused.map((store) => store.repository)),
  };
}

const FEED_REVIEW_SOURCE = "feed review items";

const readable = (access: Extract<FeedAccess, { ok: true }>, store: string): boolean =>
  access.stores.some((open) => open.repository === store);

/**
 * The review items the feed may show: an item with no repository is dropped and counted, and an
 * item from a store the feed may not read is dropped and counted by the rule that refused it.
 */
export function feedReviewItems<T>(
  items: readonly T[],
  repoOf: (item: T) => string | undefined,
  access: Extract<FeedAccess, { ok: true }>,
  health: AllowlistHealth,
): T[] {
  let unattributed = 0;
  let tenantRows = 0;
  let hidden = 0;
  const kept = items.filter((item) => {
    const repo = repoOf(item);
    if (repo === undefined || repo === "") {
      unattributed++;
      return false;
    }
    if (readable(access, repo)) return true;
    if (access.refused.has(repo)) tenantRows++;
    else hidden++;
    return false;
  });
  health.recordFeedRows({ unattributed, tenant: tenantRows });
  health.record(FEED_REVIEW_SOURCE, hidden);
  return kept;
}

/** A stored feed setting that names a store: a feedback target, a saved filter, a bury rule. */
export type FeedStoreRef =
  | { kind: "feedback-target"; target: string; store: string }
  | { kind: "saved-filter"; profile: string; filter: string }
  | { kind: "bury-rule"; entry: BuryEntry };

export interface FeedRefRefusal {
  /** Which check refused it. */
  rule: "tenant guard" | "allowlist";
  message: string;
}

const refName = (ref: FeedStoreRef): string =>
  ref.kind === "feedback-target"
    ? `feedback target ${ref.target}`
    : ref.kind === "saved-filter"
      ? `the saved filter of profile ${ref.profile}`
      : "the bury rule";

function storesOf(ref: FeedStoreRef): string[] {
  switch (ref.kind) {
    case "feedback-target":
      return [ref.store];
    case "saved-filter": {
      const terms = tokenizeFeedFilter(ref.filter);
      return terms.ok
        ? terms.value.filter((term) => term.key === "store").flatMap((term) => term.values)
        : [];
    }
    case "bury-rule":
      return [
        ref.entry.store,
        ...(ref.entry.rule.kind === "until_closed" ? [ref.entry.rule.store] : []),
      ];
  }
}

/**
 * Why `ref` may not be saved, or undefined when every store it names is one the feed may read.
 * The refusal names the rule and the setting, never the store.
 */
export function refuseFeedRef(
  ref: FeedStoreRef,
  access: Extract<FeedAccess, { ok: true }>,
): FeedRefRefusal | undefined {
  for (const store of storesOf(ref)) {
    if (readable(access, store)) continue;
    if (access.refused.has(store)) {
      return {
        rule: "tenant guard",
        message: `${refName(ref)} names a store the tenant guard refuses: its remote belongs to another tenant`,
      };
    }
    return {
      rule: "allowlist",
      message: `${refName(ref)} names a store that is not open under this host's allowlist`,
    };
  }
  return undefined;
}

/**
 * A bd client that runs no bd command while `closed` gives a reason: each call checks first and
 * rejects with StoreClosed, so no route can read or write a store this host may not show.
 */
export function gatedBd(bd: BdClient, closed: () => Promise<string | undefined>): BdClient {
  return new Proxy(bd, {
    get(target, property, receiver) {
      const value = Reflect.get(target, property, receiver);
      if (typeof value !== "function") return value;
      return async (...args: unknown[]) => {
        const reason = await closed();
        if (reason !== undefined) throw new StoreClosed(reason);
        return value.apply(target, args);
      };
    },
  });
}
