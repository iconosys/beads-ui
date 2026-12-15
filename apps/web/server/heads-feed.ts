import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { BdResult } from "@sergeiwallace/beads-ui-bd-node";
import { StoreClosed } from "./allowlist.ts";
import { requestScope } from "./bd-queue.ts";
import { declaration } from "./declaration.ts";
import type { OpenStore, StoreRegistry } from "./registry.ts";

/** The longest a failing heads query waits before its next try, unless the interval is longer. */
const MAX_BACKOFF_MS = declaration.max_backoff_seconds * 1_000;
const POLL_LEASE_MS = declaration.poll_interval_seconds * 2_000 + MAX_BACKOFF_MS;

export const WATCHED_READ_AGE_MS = 60_000;

/** What the feed pushes to every open event stream. */
export type FeedEvent =
  | {
      type: "change";
      /** The stores whose head moved since the last poll, by the repository the allowlist opened. */
      data: { stores: string[]; asOf: string };
    }
  | {
      type: "stale";
      /** The heads could not be read: the last state stands, and the next try is `retryInMs` away. */
      data: { since: string; message: string; retryInMs: number };
    };

export interface FeedStatus {
  /** When the heads were last read whole. */
  asOf?: string;
  stale?: { since: string; message: string; retryInMs: number };
}

/** How bd reaches a store's database, from the store's `.beads/metadata.json`. */
export interface StoreDatabase {
  /** The database's name on its Dolt server. */
  name: string;
  /** Stores with the same key are on the same Dolt server, so one query reads all their heads. */
  server: string;
}

/**
 * The database a store in server mode uses and the server it is on, or undefined for an embedded
 * store or one whose metadata cannot be read: that store's head is read on its own.
 */
export async function storeDatabase(path: string): Promise<StoreDatabase | undefined> {
  let metadata: unknown;
  try {
    metadata = JSON.parse(await readFile(join(path, ".beads", "metadata.json"), "utf8"));
  } catch {
    return undefined;
  }
  if (typeof metadata !== "object" || metadata === null) return undefined;
  const fields = metadata as Record<string, unknown>;
  if (fields.dolt_mode !== "server" || typeof fields.dolt_database !== "string") return undefined;
  const host = typeof fields.dolt_server_host === "string" ? fields.dolt_server_host : "127.0.0.1";
  let port = typeof fields.dolt_server_port === "number" ? String(fields.dolt_server_port) : "";
  if (port === "") {
    port = await readFile(join(path, ".beads", "dolt-server.port"), "utf8").then(
      (text) => text.trim(),
      () => "shared",
    );
  }
  return { name: fields.dolt_database, server: `${host}:${port}` };
}

export interface HeadsFeedOptions<T> {
  stores: StoreRegistry;
  /** Re-reads one store whose head moved; the feed keeps what it returns for that head. */
  read(store: OpenStore): Promise<T>;
  /** Whether a read is worth keeping: a failed read is read again next time. */
  keep(value: T): boolean;
  /** The poll interval, read again before every poll. */
  intervalMs(): Promise<number>;
  maxReadAgeMs?: number;
  /** Milliseconds since the epoch. */
  clock?: () => number;
}

type Attempt<T> = BdResult<T> | { kind: "closed" } | { kind: "thrown"; message: string };

/** A bd call that may throw: a store closed since the poll began is skipped, not a failure. */
async function attempt<T>(call: () => Promise<BdResult<T>>): Promise<Attempt<T>> {
  try {
    return await call();
  } catch (error) {
    if (error instanceof StoreClosed) return { kind: "closed" };
    return { kind: "thrown", message: error instanceof Error ? error.message : String(error) };
  }
}

const failureText = (result: Exclude<Attempt<unknown>, { kind: "ok" | "closed" }>): string =>
  result.kind === "thrown"
    ? result.message
    : result.kind === "timeout"
      ? `${result.command} took longer than ${result.timeoutMs} ms`
      : result.kind === "failed"
        ? result.message
        : result.kind;

/**
 * The change feed (D-13 of the web app design): every allowed store's Dolt head in one query per
 * Dolt server, which on a host whose stores share one server is one query; then only the stores
 * whose head moved are read again, and one `change` event names them.
 */
export class HeadsFeed<T> {
  readonly #options: HeadsFeedOptions<T>;
  readonly #clock: () => number;
  readonly #listeners = new Set<(event: FeedEvent) => void>();
  /** Each open store's head at the last poll, by its path. */
  #heads: Map<string, string> | undefined;
  readonly #kept = new Map<string, { key: string; at: number; value: T }>();
  readonly #pending = new Map<string, { signal: AbortSignal | undefined; value: Promise<T> }>();
  #revision = 0;
  #version = 0;
  #pollLeaseUntil = 0;
  #status: FeedStatus = {};
  #failures = 0;
  #timer: NodeJS.Timeout | undefined;
  #polling: Promise<void> = Promise.resolve();
  #stopped = true;

  constructor(options: HeadsFeedOptions<T>) {
    this.#options = options;
    this.#clock = options.clock ?? Date.now;
  }

  subscribe(listener: (event: FeedEvent) => void): () => void {
    const active = this.#active();
    this.#listeners.add(listener);
    if (!active) this.#schedule(0);
    return () => {
      this.#listeners.delete(listener);
      if (!this.#active()) this.#idle();
    };
  }

  #active(): boolean {
    return this.#listeners.size > 0 || this.#clock() < this.#pollLeaseUntil;
  }

  /** A fallback browser joins the same cache and upstream poll as an event stream. */
  snapshot() {
    const active = this.#active();
    this.#pollLeaseUntil = this.#clock() + POLL_LEASE_MS;
    if (!active) this.#schedule(0);
    const { asOf, stale } = this.#status;
    return {
      version: this.#version,
      asOf: asOf ?? null,
      stale: stale ?? null,
    };
  }

  #idle(): void {
    clearTimeout(this.#timer);
    this.#heads = undefined;
    this.forget();
    this.#status = {};
    this.#failures = 0;
  }

  status(): FeedStatus {
    return { ...this.#status };
  }

  get maxReadAgeMs(): number {
    const bound = Math.min(5_000, this.#options.maxReadAgeMs ?? Infinity);
    return this.#heads === undefined ? bound : Math.max(bound, WATCHED_READ_AGE_MS);
  }

  cacheKey(stores: readonly OpenStore[]): string | undefined {
    if (this.#status.stale !== undefined) return undefined;
    return JSON.stringify([
      this.#revision,
      stores.map(({ path, repository }) => [path, repository, this.#heads?.get(path)]),
    ]);
  }

  cacheTime(): number {
    return this.#clock();
  }

  async read(store: OpenStore, share = false): Promise<T> {
    const key = this.cacheKey([store]);
    if (key === undefined) return this.#options.read(store);
    const at = this.#clock();
    const kept = this.#kept.get(store.path);
    if (kept !== undefined && kept.key === key && at - kept.at < this.maxReadAgeMs) {
      return kept.value;
    }
    if (!share) return this.#read(store, key, at);
    const pending = this.#pending.get(key);
    if (pending !== undefined && !pending.signal?.aborted) {
      const value = await pending.value;
      if (!pending.signal?.aborted || this.#options.keep(value)) return value;
      return this.read(store, share);
    }
    const entry = { signal: requestScope.getStore(), value: this.#read(store, key, at) };
    this.#pending.set(key, entry);
    try {
      return await entry.value;
    } finally {
      if (this.#pending.get(key) === entry) this.#pending.delete(key);
    }
  }

  async #read(store: OpenStore, key: string, at: number): Promise<T> {
    const value = await this.#options.read(store);
    if (key === this.cacheKey([store]) && this.#options.keep(value)) {
      if ((this.#kept.get(store.path)?.at ?? -Infinity) <= at) {
        this.#kept.set(store.path, { key, at, value });
      }
    }
    return value;
  }

  /** Drops every kept read: a write through the server moves a head the next poll has not seen. */
  forget(): void {
    this.#revision += 1;
    this.#kept.clear();
  }

  start(): void {
    if (!this.#stopped) return;
    this.#stopped = false;
    if (this.#active()) this.#schedule(0);
  }

  async stop(): Promise<void> {
    this.#stopped = true;
    clearTimeout(this.#timer);
    await this.#polling;
  }

  /** One poll, after any poll still running. */
  poll(): Promise<void> {
    this.#polling = this.#polling.then(() => this.#poll());
    return this.#polling;
  }

  #schedule(delayMs: number): void {
    if (this.#stopped || !this.#active()) return;
    clearTimeout(this.#timer);
    this.#timer = requestScope.exit(() =>
      setTimeout(() => {
        void this.poll().finally(async () => {
          if (!this.#active()) {
            this.#idle();
            return;
          }
          this.#schedule(this.#wait(await this.#interval()));
        });
      }, delayMs),
    );
    this.#timer.unref();
  }

  /** The configured interval while polls succeed. Failed reads retry after 1, 2, 4… seconds. */
  #wait(interval: number): number {
    if (this.#failures === 0) return interval;
    return Math.min(1_000 * 2 ** (this.#failures - 1), MAX_BACKOFF_MS);
  }

  async #interval(): Promise<number> {
    try {
      return await this.#options.intervalMs();
    } catch {
      return MAX_BACKOFF_MS;
    }
  }

  #emit(event: FeedEvent): void {
    for (const listener of [...this.#listeners]) listener(event);
  }

  async #poll(): Promise<void> {
    try {
      await this.#pollOnce();
    } catch (error) {
      await this.#fail(error instanceof Error ? error.message : String(error));
    }
  }

  async #fail(message: string): Promise<void> {
    this.forget();
    this.#failures += 1;
    const retryInMs = this.#wait(await this.#interval());
    const since = this.#status.stale?.since ?? new Date(this.#clock()).toISOString();
    this.#status = {
      ...(this.#status.asOf === undefined ? {} : { asOf: this.#status.asOf }),
      stale: { since, message, retryInMs },
    };
    this.#emit({ type: "stale", data: { since, message, retryInMs } });
  }

  async #pollOnce(): Promise<void> {
    let stores: OpenStore[];
    try {
      stores = await this.#options.stores.open();
    } catch (error) {
      if (!(error instanceof StoreClosed)) throw error;
      stores = [];
    }
    const read = await this.#readHeads(stores);
    if (!this.#active()) return;
    if (!read.ok) {
      await this.#fail(read.message);
      return;
    }
    const now = new Date(this.#clock()).toISOString();
    const recovered = this.#failures > 0;
    const previous = this.#heads;
    if (previous === undefined) {
      this.forget();
      this.#failures = 0;
      this.#heads = read.heads;
      this.#status = { asOf: now };
      this.#version += 1;
      if (recovered) this.#emit({ type: "change", data: { stores: [], asOf: now } });
      return;
    }
    const moved = stores.filter((store) => {
      const head = read.heads.get(store.path);
      return head !== undefined && previous.get(store.path) !== head;
    });
    const gone = [...previous.keys()].filter((path) => !read.heads.has(path));
    for (const path of gone) this.#kept.delete(path);
    const refreshed: { store: OpenStore; at: number; value: T }[] = [];
    const revision = this.#revision;
    for (const store of moved) {
      if (!this.#active()) return;
      const at = this.#clock();
      const value = await this.#options.read(store);
      if (this.#options.keep(value)) refreshed.push({ store, at, value });
      this.#kept.delete(store.path);
    }
    if (!this.#active()) return;
    this.#failures = 0;
    this.#heads = read.heads;
    this.#status = { asOf: now };
    if (revision === this.#revision) {
      for (const { store, at, value } of refreshed) {
        const key = this.cacheKey([store]);
        if (key !== undefined) this.#kept.set(store.path, { key, at, value });
      }
    }
    if (moved.length > 0 || gone.length > 0 || recovered) {
      this.#version += 1;
      this.#emit({
        type: "change",
        data: { stores: moved.map((store) => store.repository), asOf: now },
      });
    }
  }

  /** Every store's head: one query per Dolt server, and one `bd vc status` per embedded store. */
  async #readHeads(
    stores: readonly OpenStore[],
  ): Promise<{ ok: true; heads: Map<string, string> } | { ok: false; message: string }> {
    const heads = new Map<string, string>();
    const groups = new Map<string, { store: OpenStore; database: string }[]>();
    const alone: OpenStore[] = [];
    for (const store of stores) {
      const database = await storeDatabase(store.path);
      if (database === undefined) {
        alone.push(store);
        continue;
      }
      const group = groups.get(database.server) ?? [];
      group.push({ store, database: database.name });
      groups.set(database.server, group);
    }
    const failures: string[] = [];
    for (const group of groups.values()) {
      if (!this.#active()) break;
      const [first] = group;
      if (first === undefined) continue;
      const result = await attempt(() =>
        first.store.bd.heads(group.map((entry) => entry.database)),
      );
      if (result.kind === "ok") {
        for (const [i, entry] of group.entries()) {
          const head = result.value[i];
          if (head !== undefined) heads.set(entry.store.path, head);
        }
      } else {
        alone.push(...group.map((entry) => entry.store));
      }
    }
    for (const store of alone) {
      if (!this.#active()) break;
      const result = await attempt(() => store.bd.head());
      if (result.kind === "ok") heads.set(store.path, result.value);
      else if (result.kind !== "closed") {
        failures.push(`${store.repository}: ${failureText(result)}`);
      }
    }
    if (failures.length > 0) {
      return { ok: false, message: `the heads query failed: ${failures.join("; ")}` };
    }
    return { ok: true, heads };
  }
}
