import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { startServer } from "../server/server.ts";
import type { OutcomesSnapshot } from "../src/outcomes.ts";
import { hostConfig, hostEnv, send } from "./auth-env.ts";

it("shows measured queue times as unverified and rejects unrecognized evidence", async () => {
  const host = await hostEnv();
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-18T10:16:00Z"));
  const at = "2026-12-18T10:15:00Z";
  const definitions = Array.from(
    { length: 5 },
    (_, i) =>
      `[[outcome]]\nrank = ${i + 1}\nid = "item-${i + 1}"\nname = "Outcome ${i + 1}"\nowner = "team"\ndue = "2027-01-15"\nmeasure = "${i === 0 ? "merge" : "wake"}"\ntarget = "target"\n`,
  ).join("\n");
  const fingerprint = createHash("sha256").update(definitions).digest("hex");
  const slot = Math.floor(Date.parse(at) / 900_000) * 900;
  const value = {
    bookkeeping_pr_share: 0.25,
    code_pr_median_minutes_open_to_merge: 80,
    code_prs: 3,
    sample: 4,
    queue_windows: {
      recent_median_minutes: 40,
      recent_count: 2,
      previous_median_minutes: 90,
      previous_count: 1,
    },
  };
  const writeReading = (reading: unknown) =>
    writeFile(
      join(host.configHome, "beads-ui", "readings.jsonl"),
      `${JSON.stringify({ outcome: "item-1", host: "host-a", measure: "merge", target: "target", at, status: "unmeasured", met: null, value: reading, config_fingerprint: fingerprint, slot_key: `item-1/host-a/${fingerprint}/${slot}` })}\n`,
    );
  try {
    await writeFile(join(host.configHome, "beads-ui", "ranked.toml"), definitions);
    await writeReading(value);
    await host.write(
      hostConfig({
        allowRepos: [],
        extra:
          '[steering]\noutcomes_config = "ranked.toml"\noutcomes_readings = "readings.jsonl"\noutcomes_host = "host-a"\n',
      }),
    );
    const server = await startServer({
      repoRoot: host.configHome,
      clientDir: host.configHome,
      configEnv: host.configEnv,
      port: 0,
    });
    try {
      const data = (await send(server, "/api/outcomes")).json() as OutcomesSnapshot;
      expect(data.state === "ready" && data.outcomes[0]).toMatchObject({
        last_reading:
          "Queue to merge: 40 min (2 PRs) in the last 7 days; 90 min (1 PR) in the previous 7 days; product share unverified",
        latest_reading: { met: null },
      });
      await writeReading({
        proxy_diagnostic: "gh unavailable",
        queue_windows: value.queue_windows,
      });
      const queueOnly = (await send(server, "/api/outcomes")).json() as OutcomesSnapshot;
      expect(queueOnly.state === "ready" && queueOnly.outcomes[0]?.last_reading).toBe(
        "Queue to merge: 40 min (2 PRs) in the last 7 days; 90 min (1 PR) in the previous 7 days; product share unverified",
      );
      await writeReading({
        proxy_diagnostic: "private diagnostic",
        queue_windows: value.queue_windows,
      });
      const unsafe = (await send(server, "/api/outcomes")).json() as OutcomesSnapshot;
      expect(unsafe.state === "ready" && unsafe.outcomes[0]?.last_reading).toBeNull();
      await writeReading({
        ...value,
        queue_windows: { ...value.queue_windows, private_detail: "do not expose" },
      });
      const invalid = (await send(server, "/api/outcomes")).json() as OutcomesSnapshot;
      expect(invalid.state === "ready" && invalid.outcomes[0]?.last_reading).toBeNull();
    } finally {
      await server.close();
    }
  } finally {
    clock.mockRestore();
    await host.remove();
  }
});
