/** What the server's change feed pushes (server/heads-feed.ts FeedEvent). */
export type FeedMessage =
  | { type: "change"; data: { stores: string[]; asOf: string } }
  | { type: "stale"; data: { since: string; message: string; retryInMs: number } };

export type FeedListener = (message: FeedMessage) => void;

export interface FeedSnapshot {
  version: number;
  asOf: string | null;
  stale: Extract<FeedMessage, { type: "stale" }>["data"] | null;
}

declare const __POLL_INTERVAL_SECONDS__: number;
declare const __MAX_BACKOFF_SECONDS__: number;

/** Whether this tab holds the stream, or is sent its events by the tab that does. */
export type FeedRole = "holder" | "follower" | "alone";

export interface FeedPlatform {
  locks?: Pick<LockManager, "request"> | undefined;
  channel?: ((name: string) => BroadcastChannel) | undefined;
  eventSource?(url: string): EventSource;
  readState(url: string): Promise<FeedSnapshot>;
  pollIntervalMs: number;
  maxBackoffMs: number;
}

const FEED_TYPES = ["change", "stale"] as const;

export interface SharedFeed {
  subscribe(listener: FeedListener): () => void;
  role(): FeedRole;
}

/**
 * Starts the shared feed for the app at `eventsUrl`. `name` keys the lock and the channel, so two
 * apps on one origin (two base paths) never share a stream.
 */
export function createSharedFeed(
  eventsUrl: string,
  name: string,
  platform: FeedPlatform,
  onRole: (role: FeedRole) => void = () => undefined,
): SharedFeed {
  const listeners = new Set<FeedListener>();
  const deliver = (message: FeedMessage) => {
    for (const listener of [...listeners]) listener(message);
  };
  let role: FeedRole = "alone";
  const setRole = (next: FeedRole) => {
    role = next;
    onRole(next);
  };

  const open = (relay: (message: FeedMessage) => void) => {
    const publish = (message: FeedMessage) => {
      deliver(message);
      relay(message);
    };
    const stateUrl = eventsUrl.replace(/events$/, "state");
    let disconnected = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let version: number | undefined;
    let failures = 0;
    let staleSince: string | undefined;
    const poll = async () => {
      let delay = platform.pollIntervalMs;
      try {
        const state = await platform.readState(stateUrl);
        if (!disconnected) return;
        failures = 0;
        if (state.stale !== null) {
          staleSince = state.stale.since;
          publish({ type: "stale", data: state.stale });
        } else if (state.asOf !== null && (version !== state.version || staleSince !== undefined)) {
          version = state.version;
          staleSince = undefined;
          publish({ type: "change", data: { stores: [], asOf: state.asOf } });
        }
      } catch {
        if (!disconnected) return;
        delay = Math.min(1_000 * 2 ** failures, platform.maxBackoffMs);
        failures += 1;
        staleSince ??= new Date().toISOString();
        publish({
          type: "stale",
          data: { since: staleSince, message: "The change feed is unavailable", retryInMs: delay },
        });
      }
      if (disconnected) timer = setTimeout(poll, delay);
    };
    const fallback = () => {
      if (disconnected) return;
      disconnected = true;
      timer = setTimeout(poll, platform.pollIntervalMs);
    };
    const source = platform.eventSource?.(eventsUrl);
    if (source === undefined) {
      fallback();
      return;
    }
    source.addEventListener("error", fallback);
    source.addEventListener("open", () => {
      if (!disconnected) return;
      disconnected = false;
      failures = 0;
      version = undefined;
      clearTimeout(timer);
      staleSince = undefined;
      publish({ type: "change", data: { stores: [], asOf: new Date().toISOString() } });
    });
    for (const type of FEED_TYPES) {
      source.addEventListener(type, (event) => {
        const message = { type, data: JSON.parse((event as MessageEvent<string>).data) };
        publish(message as FeedMessage);
      });
    }
  };

  const channel = platform.channel?.(name);
  if (platform.locks === undefined || channel === undefined) {
    setRole("alone");
    open(() => undefined);
  } else {
    setRole("follower");
    channel.onmessage = (event: MessageEvent<FeedMessage>) => deliver(event.data);
    void platform.locks.request(
      name,
      () =>
        new Promise<never>(() => {
          setRole("holder");
          open((message) => channel.postMessage(message));
        }),
    );
  }

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    role: () => role,
  };
}

let shared: SharedFeed | undefined;

/**
 * The page's shared feed, started on first use: the stream at `<base>api/events`. The page's root
 * element carries `data-feed-role` and `data-feed-seen` (events delivered to this tab).
 */
export function pageFeed(base: string): SharedFeed {
  if (shared !== undefined) return shared;
  const root = document.documentElement;
  const browser = globalThis as typeof globalThis & { BroadcastChannel?: typeof BroadcastChannel };
  shared = createSharedFeed(
    `${base}api/events`,
    `beads-ui-feed:${location.origin}${base}`,
    {
      locks: typeof navigator !== "undefined" ? navigator.locks : undefined,
      channel:
        browser.BroadcastChannel === undefined ? undefined : (name) => new BroadcastChannel(name),
      ...(typeof EventSource === "undefined" ? {} : { eventSource: (url) => new EventSource(url) }),
      async readState(url) {
        const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
        if (!response.ok && response.status !== 503) throw new Error("The state request failed");
        return response.json() as Promise<FeedSnapshot>;
      },
      pollIntervalMs: __POLL_INTERVAL_SECONDS__ * 1_000,
      maxBackoffMs: __MAX_BACKOFF_SECONDS__ * 1_000,
    },
    (role) => {
      root.dataset.feedRole = role;
    },
  );
  let seen = 0;
  root.dataset.feedSeen = "0";
  shared.subscribe(() => {
    seen += 1;
    root.dataset.feedSeen = String(seen);
  });
  return shared;
}
