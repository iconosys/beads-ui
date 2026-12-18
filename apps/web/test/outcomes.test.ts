import { access, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import { startServer } from "../server/server.ts";
import { hostConfig, hostEnv, send } from "./auth-env.ts";

it("should show current ranked producer readings for the configured host without running measurements", async () => {
  const host = await hostEnv();
  const config = join(host.configHome, "beads-ui", "ranked.toml");
  const readings = join(host.configHome, "beads-ui", "readings.jsonl");
  const marker = join(host.configHome, "command-ran");
  const definitions = [3, 1, 5, 2, 4]
    .map(
      (rank) =>
        `[[outcome]]\nrank = ${rank}\nid = "item-${rank}"\nname = "Outcome ${rank}"\nowner = "team"\ndue = "2027-01-15"\nmeasure = ${JSON.stringify(rank === 5 ? `touch ${marker}` : `measure-${rank}`)}\ntarget = "target-${rank}"\n`,
    )
    .join("\n");
  const row = (rank: number, at: string, value: unknown, machine = "host-a") => ({
    outcome: `item-${rank}`,
    host: machine,
    measure: `measure-${rank}`,
    target: `target-${rank}`,
    at,
    status: "measured",
    met: false,
    value,
    slot_key: `item-${rank}/${machine}/${Date.parse(at) / 1000}`,
  });
  try {
    await writeFile(config, definitions);
    await writeFile(
      readings,
      [
        row(1, "2026-12-18T10:00:00Z", 4),
        row(1, "2026-12-18T10:15:00Z", 2),
        row(1, "2026-12-18T10:30:00Z", 999, "host-b"),
        row(2, "2026-12-18T10:15:00Z", { lag: 3 }),
      ]
        .map((x) => JSON.stringify(x))
        .join("\n") + "\n",
    );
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
      const reply = await send(server, "/api/outcomes");
      expect(reply.status).toBe(200);
      const body = reply.json() as {
        state: string;
        outcomes: Array<{ rank: number; last_reading: unknown; history: unknown[] }>;
      };
      expect(body.state).toBe("ready");
      expect(body.outcomes.map((x) => x.rank)).toEqual([1, 2, 3, 4, 5]);
      expect(body.outcomes[0]?.last_reading).toBe(2);
      expect(body.outcomes[0]?.history).toHaveLength(2);
      expect(body.outcomes[1]?.last_reading).toBe('{"lag":3}');
      expect(body.outcomes[2]?.last_reading).toBeNull();
      await expect(access(marker)).rejects.toMatchObject({ code: "ENOENT" });
      expect((await send(server, "/api/outcomes?file=ignored.json")).json()).toEqual(body);
      const denied = await send(server, "/api/outcomes", { headers: { host: "refused.invalid" } });
      expect(denied.status).toBe(403);
      expect(denied.text).not.toContain("Outcome 1");
      await writeFile(
        readings,
        Array.from({ length: 12 }, (_, i) =>
          JSON.stringify(row(1, `2026-12-18T10:${String(11 - i).padStart(2, "0")}:00Z`, 11 - i)),
        ).join("\n") + "\n",
      );
      const bounded = (await send(server, "/api/outcomes")).json() as {
        outcomes: Array<{ last_reading: unknown; history: Array<{ value: unknown }> }>;
      };
      expect(bounded.outcomes[0]?.last_reading).toBe(11);
      expect(bounded.outcomes[0]?.history.map((point) => point.value)).toEqual([
        2, 3, 4, 5, 6, 7, 8, 9, 10, 11,
      ]);
      await writeFile(
        readings,
        `${JSON.stringify({ ...row(1, "2026-12-18T10:45:00Z", "error: failed"), status: "unknown" })}\n`,
      );
      const unknown = (await send(server, "/api/outcomes")).json() as {
        outcomes: Array<{ last_reading: unknown; history: Array<{ met: unknown }> }>;
      };
      expect(unknown.outcomes[0]?.last_reading).toBeNull();
      expect(unknown.outcomes[0]?.history[0]?.met).toBeNull();
      await writeFile(readings, JSON.stringify(row(1, "2026-12-18T10:00:00Z", 4)) + "\n{partial");
      const partial = (await send(server, "/api/outcomes")).json() as {
        outcomes: Array<{ last_reading: unknown }>;
      };
      expect(partial.outcomes[0]?.last_reading).toBe(4);
      await writeFile(readings, "{invalid}\n");
      expect((await send(server, "/api/outcomes")).json()).toEqual({ state: "unavailable" });
      await writeFile(readings, `${JSON.stringify(row(1, "2026-12-18T10:00:00Z", 4))}\n`);
      await writeFile(config, definitions.replace('id = "item-2"', 'id = "item-1"'));
      expect((await send(server, "/api/outcomes")).json()).toEqual({ state: "unavailable" });
      await writeFile(config, definitions.replace("rank = 2", "rank = 1"));
      expect((await send(server, "/api/outcomes")).json()).toEqual({ state: "unavailable" });
      await writeFile(config, definitions.replace("2027-01-15", "2027-02-30"));
      expect((await send(server, "/api/outcomes")).json()).toEqual({ state: "unavailable" });
      await writeFile(config, "[[outcome]]\nrank = 1\n");
      expect((await send(server, "/api/outcomes")).json()).toEqual({ state: "unavailable" });
    } finally {
      await server.close();
    }
  } finally {
    await host.remove();
  }
});
