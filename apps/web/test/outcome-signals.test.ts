import { rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { FleetOutcomes } from "../client/outcomes.tsx";
import { startServer } from "../server/server.ts";
import type { OutcomesSnapshot } from "../src/outcomes.ts";
import { hostConfig, hostEnv, send } from "./auth-env.ts";

it("shows bounded local signal reports and exposes a journal outage until recovery", async () => {
  const host = await hostEnv();
  const dir = join(host.configHome, "beads-ui");
  const signals = join(dir, "signals.jsonl");
  const definitions = Array.from({ length: 5 }, (_, i) => {
    const n = i + 1;
    return `[[outcome]]\nrank = ${n}\nid = "item-${n}"\nname = "Outcome ${n}"\nowner = "team"\ndue = "2027-01-15"\nmeasure = "measure-${n}"\ntarget = "target-${n}"\n`;
  }).join("\n");
  try {
    await writeFile(join(dir, "ranked.toml"), definitions);
    await writeFile(join(dir, "readings.jsonl"), "");
    await writeFile(
      signals,
      `${Array.from({ length: 12 }, (_, i) =>
        JSON.stringify({
          reason: "wip-claim-error",
          subject: `task-${i}`,
          owner: "worker",
          age: i,
          private_detail: "must-not-be-projected",
        }),
      ).join("\n")}\n`,
    );
    await host.write(
      hostConfig({
        allowRepos: [],
        extra:
          '[steering]\noutcomes_config = "ranked.toml"\noutcomes_readings = "readings.jsonl"\noutcomes_host = "host-a"\noutcomes_signals = "signals.jsonl"\n',
      }),
    );
    const server = await startServer({
      repoRoot: host.configHome,
      clientDir: host.configHome,
      configEnv: host.configEnv,
      port: 0,
    });
    try {
      const ready = await send(server, "/api/outcomes");
      expect(ready.status).toBe(200);
      const report = ready.json() as {
        state: string;
        signals: { state: string; reports: Array<{ subject: string; reason: string }> };
      };
      expect(report.state).toBe("ready");
      expect(report.signals.state).toBe("ready");
      expect(report.signals.reports.map((entry) => entry.subject)).toEqual(
        Array.from({ length: 10 }, (_, i) => `task-${i + 2}`),
      );
      expect(report.signals.reports.every((entry) => entry.reason === "wip-claim-error")).toBe(
        true,
      );
      expect(ready.text).not.toContain("must-not-be-projected");
      const markup = renderToStaticMarkup(
        createElement(FleetOutcomes, {
          snapshot: ready.json() as OutcomesSnapshot,
          reviewHref: "/review",
        }),
      );
      expect(markup).toContain("historical reports");
      expect(markup).toContain("Readings from host-a. Fleet-wide coverage is unavailable.");
      expect(markup).toContain("Owner and due-date approval status is unavailable.");
      expect(markup).toContain("Configuration fingerprint (SHA-256)");
      expect(markup).toContain("wip-claim-error: task-11");
      expect(markup).not.toContain("must-not-be-projected");
      await rename(join(dir, "ranked.toml"), join(dir, "ranked.toml.offline"));
      const missingConfig = (await send(server, "/api/outcomes")).json() as OutcomesSnapshot;
      expect(missingConfig.state).toBe("unavailable");
      expect(missingConfig.signals?.state).toBe("ready");
      const missingConfigMarkup = renderToStaticMarkup(
        createElement(FleetOutcomes, { snapshot: missingConfig, reviewHref: "/review" }),
      );
      expect(missingConfigMarkup).toContain("Outcome data unavailable");
      expect(missingConfigMarkup).toContain("wip-claim-error: task-11");
      await rename(join(dir, "ranked.toml.offline"), join(dir, "ranked.toml"));
      await rename(join(dir, "readings.jsonl"), join(dir, "readings.jsonl.offline"));
      const missingReadings = (await send(server, "/api/outcomes")).json() as OutcomesSnapshot;
      expect(missingReadings.state).toBe("unavailable");
      expect(missingReadings.signals?.state).toBe("ready");
      await rename(join(dir, "readings.jsonl.offline"), join(dir, "readings.jsonl"));
      await rename(signals, `${signals}.offline`);
      const offline = (await send(server, "/api/outcomes")).json() as {
        state: string;
        signals: { state: string };
      };
      expect(offline.state).toBe("ready");
      expect(offline.signals.state).toBe("unavailable");
      const offlineMarkup = renderToStaticMarkup(
        createElement(FleetOutcomes, {
          snapshot: offline as OutcomesSnapshot,
          reviewHref: "/review",
        }),
      );
      expect(offlineMarkup).toContain("Signal reports unavailable");
      await writeFile(signals, '{"reason":"wip-claim-error"');
      expect(((await send(server, "/api/outcomes")).json() as typeof offline).signals.state).toBe(
        "unavailable",
      );
      await rename(`${signals}.offline`, signals);
      expect(((await send(server, "/api/outcomes")).json() as typeof offline).signals.state).toBe(
        "ready",
      );
      await writeFile(
        signals,
        `${JSON.stringify({ reason: "lease-unverified", subject: "task", owner: "worker", age: 0 })}\n`,
      );
      const held = await send(server, "/api/outcomes");
      expect((held.json() as typeof report).signals.reports[0]?.reason).toBe("lease-unverified");
      await writeFile(
        signals,
        `${JSON.stringify({ reason: "wake-disabled", subject: "task", owner: "worker", age: 0 })}\n`,
      );
      const disabled = await send(server, "/api/outcomes");
      expect((disabled.json() as typeof report).signals.reports[0]?.reason).toBe("wake-disabled");
      await writeFile(
        signals,
        `${JSON.stringify({ reason: "worker-ack-unverified", subject: "task", owner: "worker", age: 0 })}\n`,
      );
      const unverified = await send(server, "/api/outcomes");
      expect((unverified.json() as typeof report).signals.reports[0]?.reason).toBe(
        "worker-ack-unverified",
      );
      await writeFile(
        signals,
        `${JSON.stringify({ reason: "unexpected-private-detail", subject: "task", owner: "worker", age: 0 })}\n`,
      );
      const unknown = await send(server, "/api/outcomes");
      expect(unknown.text).not.toContain("unexpected-private-detail");
      expect((unknown.json() as typeof report).signals.reports[0]?.reason).toBe("other");
      await writeFile(
        signals,
        `${JSON.stringify({ reason: "wip-sessions-error", subject: "live_sessions", owner: "", age: 0 })}\n`,
      );
      const missingOwner = (await send(server, "/api/outcomes")).json() as OutcomesSnapshot;
      expect(missingOwner.signals?.state).toBe("ready");
      const missingOwnerMarkup = renderToStaticMarkup(
        createElement(FleetOutcomes, { snapshot: missingOwner, reviewHref: "/review" }),
      );
      expect(missingOwnerMarkup).toContain("wip-sessions-error: live_sessions · Unknown owner");
      expect(
        (await send(server, "/api/outcomes", { headers: { host: "refused.invalid" } })).status,
      ).toBe(403);
    } finally {
      await server.close();
    }
  } finally {
    await host.remove();
  }
});
