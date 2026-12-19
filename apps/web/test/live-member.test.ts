// @vitest-environment jsdom
import { clauses } from "@tailnet-app-kit/core/vitest-reporter";
import { act } from "react";
import { expect, it, vi } from "vitest";
import type { BoardPayload } from "../client/api.ts";

declare const __POLL_INTERVAL_SECONDS__: number;

it(
  "boots without a service worker, refreshes the Board, and follows stream recovery",
  clauses("WA-13", "WA-14", "WA-15", "WA-16"),
  async () => {
    const initial = new Date("2026-01-01T12:00:00Z");
    const interval = __POLL_INTERVAL_SECONDS__ * 1_000;
    const stream = new EventTarget();
    const eventSource = vi.fn(function EventSourceStub() {
      return stream;
    });
    const register = vi.fn();
    Object.defineProperty(navigator, "serviceWorker", { value: { register }, configurable: true });
    vi.stubGlobal("EventSource", eventSource);
    vi.stubGlobal("BroadcastChannel", undefined);
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("matchMedia", () => ({
      matches: false,
      addEventListener() {},
      removeEventListener() {},
    }));
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );

    document.head.append(Object.assign(document.createElement("base"), { href: "/beads/" }));
    document.body.append(Object.assign(document.createElement("div"), { id: "root" }));
    window.history.replaceState(null, "", "/beads/");
    const board: BoardPayload = {
      asOf: initial.toISOString(),
      chosen: null,
      store: "work",
      repositories: ["work"],
      reads: [{ repository: "work", ok: true, count: 1 }],
      statuses: [{ name: "open", category: "active", builtin: true }],
      issues: [
        {
          id: "work-1",
          title: "An open task",
          repository: "work",
          type: "task",
          priority: 2,
          status: "open",
          labels: [],
          dependencies: [],
          metadata: {},
          createdAt: initial.toISOString(),
          updatedAt: initial.toISOString(),
        },
      ],
      rank: false,
      closeReasonClasses: [],
      softWipLimit: {},
      refreshSeconds: 10,
      problems: [],
      health: [],
    };
    let stateDown = false;
    const get = vi.fn(async (path: string) => {
      if (path === "/beads/api/outcomes") return Response.json({ state: "unavailable" });
      if (path === "/beads/api/state") {
        if (stateDown) throw new Error("offline");
        return Response.json({ asOf: initial.toISOString(), version: 3, stale: null });
      }
      return Response.json(board);
    });
    vi.stubGlobal("fetch", get);
    vi.useFakeTimers({ now: initial });
    try {
      await act(async () => {
        await import("../client/main.tsx");
      });
      expect(document.querySelector("main")?.textContent).toContain("An open task");
      expect(register).not.toHaveBeenCalled();
      expect(eventSource).toHaveBeenCalledWith("/beads/api/events");
      const stamp = () => document.querySelector(".app-stamp")?.textContent;
      const before = stamp();
      expect(before).toBeTruthy();
      vi.setSystemTime(initial.getTime() + 60_000);
      get.mockClear();
      const button = [...document.querySelectorAll("button")].find(
        (node) => node.textContent?.trim() === "Refresh",
      );
      expect(button).toBeDefined();
      await act(async () => {
        button?.click();
      });
      expect(
        get.mock.calls.map(([path]) => path).filter((path) => path.includes("/api/board")),
      ).toEqual(["/beads/api/board?view=list"]);
      expect(stamp()).not.toBe(before);

      const tick = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
      const paths = () => get.mock.calls.map(([path]) => path);
      const statePaths = () => paths().filter((path) => path.endsWith("/api/state"));
      get.mockClear();
      stream.dispatchEvent(new Event("error"));
      await tick(interval - 1);
      expect(paths()).toEqual([]);
      await tick(1);
      expect(statePaths()).toEqual(["/beads/api/state"]);
      expect(paths().filter((path) => path.includes("/api/board"))).toHaveLength(1);
      get.mockClear();
      await tick(interval);
      expect(paths().sort()).toEqual(["/beads/api/outcomes", "/beads/api/state"]);

      stateDown = true;
      await tick(interval);
      expect(document.body.textContent).toContain("Live updates stale since");
      expect(document.querySelector("main")?.textContent).toContain("An open task");
      get.mockClear();
      await tick(999);
      expect(statePaths()).toHaveLength(0);
      await tick(1);
      expect(statePaths()).toHaveLength(1);
      await tick(1_999);
      expect(statePaths()).toHaveLength(1);
      await tick(1);
      expect(statePaths()).toHaveLength(2);

      await act(async () => {
        stream.dispatchEvent(new Event("open"));
      });
      get.mockClear();
      await tick(interval * 2);
      expect(statePaths()).toHaveLength(0);
      await act(async () => {
        stream.dispatchEvent(
          new MessageEvent("change", {
            data: JSON.stringify({ stores: ["work"], asOf: board.asOf }),
          }),
        );
      });
      expect(get).toHaveBeenCalledWith("/beads/api/board?view=list", undefined);
      expect(document.body.textContent).not.toContain("Live updates stale since");
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  },
);
