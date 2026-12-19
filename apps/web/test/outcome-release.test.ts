import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { startServer } from "../server/server.ts";
import type { OutcomesSnapshot } from "../src/outcomes.ts";
import { hostConfig, hostEnv, send } from "./auth-env.ts";

it("shows a missing configured package as unverified", async () => {
  const host = await hostEnv();
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-18T10:16:00Z"));
  const at = "2026-12-18T10:15:00Z";
  const definitions = Array.from(
    { length: 5 },
    (_, i) =>
      `[[outcome]]\nrank = ${i + 1}\nid = "item-${i + 1}"\nname = "Outcome ${i + 1}"\nowner = "team"\ndue = "2027-01-15"\nmeasure = "${i === 0 ? "chassis" : "wake"}"\ntarget = "target"\n`,
  ).join("\n");
  const fingerprint = createHash("sha256").update(definitions).digest("hex");
  const slot = Math.floor(Date.parse(at) / 900_000) * 900;
  const writeReading = (reading: unknown) =>
    writeFile(
      join(host.configHome, "beads-ui", "readings.jsonl"),
      `${JSON.stringify({ outcome: "item-1", host: "host-a", measure: "chassis", target: "target", at, status: "unmeasured", met: null, value: reading, config_fingerprint: fingerprint, slot_key: `item-1/host-a/${fingerprint}/${slot}` })}\n`,
    );
  try {
    await writeFile(join(host.configHome, "beads-ui", "ranked.toml"), definitions);
    await writeReading("not on PyPI");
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
        last_reading: "Configured package not found; release identity unverified",
        latest_reading: { met: null },
      });
    } finally {
      await server.close();
    }
  } finally {
    clock.mockRestore();
    await host.remove();
  }
});
