import { access, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import { startServer } from "../server/server.ts";
import { hostConfig, hostEnv, send } from "./auth-env.ts";

it("should serve ranked outcomes when the host snapshot changes and fall back when it is invalid", async () => {
  const host = await hostEnv(hostConfig({ allowRepos: [] }));
  const marker = join(host.configHome, "command-ran");
  const rows = [4, 2, 1, 5, 3].map((rank) => ({
    id: `outcome-${rank}`,
    rank,
    title: `Outcome ${rank}`,
    owner: "Example team",
    due_date: "2027-01-15",
    measure_command: `touch "${marker}"`,
    last_reading: rank === 1 ? null : rank - 2,
  }));
  const snapshot = join(host.configHome, "beads-ui", "outcomes.json");
  const writeSnapshot = (outcomes: unknown) => writeFile(snapshot, JSON.stringify({ outcomes }));
  const setting = '[steering]\noutcomes_file = "outcomes.json"\n';
  try {
    const server = await startServer({
      repoRoot: host.configHome,
      clientDir: host.configHome,
      configEnv: host.configEnv,
      port: 0,
    });
    try {
      const get = async (query = "") => {
        const reply = await send(server, `/api/outcomes${query}`);
        expect(reply.status).toBe(200);
        return reply.json();
      };
      const unavailable = { state: "unavailable" };
      const boardBefore = await send(server, "/api/board");
      expect(boardBefore.status).toBe(503);

      await writeSnapshot(rows);
      await writeFile(
        join(host.configHome, "beads-ui.toml"),
        setting.replace("outcomes.json", "beads-ui/outcomes.json"),
      );
      expect(await get()).toEqual(unavailable);

      await host.write(hostConfig({ allowRepos: [], extra: setting }));
      const ranked = [...rows].sort((a, b) => a.rank - b.rank);
      await writeSnapshot(rows.map((row) => ({ ...row, internal: "producer metadata" })));
      expect(await get("?file=ignored.json")).toEqual({ state: "ready", outcomes: ranked });
      await expect(access(marker)).rejects.toMatchObject({ code: "ENOENT" });

      const refused = await send(server, "/api/outcomes", { headers: { host: "refused.invalid" } });
      expect(refused.status).toBe(403);
      expect(refused.text).not.toContain("Outcome 1");

      await writeFile(snapshot, "{ incomplete");
      expect(await get()).toEqual(unavailable);
      await writeSnapshot(rows.map((row) => ({ ...row, rank: 1 })));
      expect(await get()).toEqual(unavailable);
      await writeSnapshot(rows.map((row) => ({ ...row, id: "duplicate" })));
      expect(await get()).toEqual(unavailable);
      await writeSnapshot(rows.slice(1));
      expect(await get()).toEqual(unavailable);
      await writeSnapshot(rows.map((row) => ({ ...row, due_date: "2027-02-30" })));
      expect(await get()).toEqual(unavailable);

      await writeSnapshot(rows.map((row) => ({ ...row, last_reading: "Updated" })));
      expect(await get()).toEqual({
        state: "ready",
        outcomes: ranked.map((row) => ({ ...row, last_reading: "Updated" })),
      });
      await host.write(
        hostConfig({ allowRepos: [], extra: setting.replace("outcomes.json", "absent.json") }),
      );
      expect(await get()).toEqual(unavailable);
      const board = await send(server, "/api/board");
      expect(board.status).toBe(boardBefore.status);
      expect(board.json()).toEqual(boardBefore.json());
    } finally {
      await server.close();
    }
  } finally {
    await host.remove();
  }
});
