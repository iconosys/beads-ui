import type { ServerResponse } from "node:http";
import type { FeedEvent, FeedStatus } from "./heads-feed.ts";

/** The browser's one Server-Sent Events stream; the change feed (Phase W3) writes into it. */
export const EVENTS_PATH = "/api/events";

export const HEARTBEAT_MS = 15_000;

export interface StreamOptions {
  heartbeatMs: number;
  /** Every open stream's end, so a server stop can end them all. */
  open: Set<() => void>;
  /** The change feed whose events the stream carries; a stale feed says so as the stream opens. */
  feed?: {
    subscribe(listener: (event: FeedEvent) => void): () => void;
    status(): FeedStatus;
  };
}

export function openEvents(response: ServerResponse, options: StreamOptions): Promise<void> {
  return new Promise((resolve) => {
    let ended = false;
    const end = () => {
      if (ended) return;
      ended = true;
      clearInterval(timer);
      unfeed();
      options.open.delete(end);
      response.end();
      resolve();
    };
    response.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-store",
      connection: "keep-alive",
    });
    response.write("event: ready\ndata: {}\n\n");
    const send = (event: FeedEvent) => {
      if (!ended) response.write(`event: ${event.type}\ndata: ${JSON.stringify(event.data)}\n\n`);
    };
    const stale = options.feed?.status().stale;
    if (stale !== undefined) send({ type: "stale", data: stale });
    const unfeed = options.feed?.subscribe(send) ?? (() => undefined);
    const timer = setInterval(() => {
      if (!ended) response.write(": heartbeat\n\n");
    }, options.heartbeatMs);
    options.open.add(end);
    response.on("close", end);
  });
}
