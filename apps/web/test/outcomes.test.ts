import { createHash } from "node:crypto";
import { access, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { FleetOutcomes } from "../client/outcomes.tsx";
import { fileOutcomeSource } from "../server/outcomes.ts";
import { startServer } from "../server/server.ts";
import type { OutcomesSnapshot } from "../src/outcomes.ts";
import { hostConfig, hostEnv, repoName, send } from "./auth-env.ts";
import { createStore } from "./store.ts";

it("serves outcome readings alongside a real isolated Beads board", async () => {
  const store = await createStore("visual");
  const host = await hostEnv();
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-18T10:16:00Z"));
  try {
    const issue = await store.create("Synthetic ranked task");
    const at = "2026-12-18T10:15:00Z";
    const slot = Math.floor(Date.parse(at) / 900_000) * 900;
    const definitions = Array.from(
      { length: 5 },
      (_, i) =>
        `[[outcome]]\nrank = ${i + 1}\nid = "item-${i + 1}"\nname = "Outcome ${i + 1}"\nowner = "team"\ndue = "2027-01-15"\nmeasure = "${i === 1 ? "behind" : "wake"}"\ntarget = "target"\n`,
    ).join("\n");
    const fingerprint = createHash("sha256").update(definitions).digest("hex");
    await writeFile(join(host.configHome, "beads-ui", "ranked.toml"), definitions);
    await writeFile(
      join(host.configHome, "beads-ui", "readings.jsonl"),
      `${JSON.stringify({ outcome: "item-1", host: "fixture-host", measure: "wake", target: "target", at, status: "unmeasured", met: null, value: { offline_event_chain: "pass" }, config_fingerprint: fingerprint, slot_key: `item-1/fixture-host/${fingerprint}/${slot}` })}\n${JSON.stringify({ outcome: "item-2", host: "fixture-host", measure: "behind", target: "target", at, status: "unmeasured", met: null, value: { commits_behind: 0, install_durations: [{ finished_at: "2026-12-18T10:10:00Z", seconds: 251 }] }, config_fingerprint: fingerprint, slot_key: `item-2/fixture-host/${fingerprint}/${slot}` })}\n`,
    );
    await host.write(
      hostConfig({
        allowRepos: [repoName(store.dir)],
        extra:
          '[steering]\noutcomes_config = "ranked.toml"\noutcomes_readings = "readings.jsonl"\noutcomes_host = "fixture-host"\n',
      }),
    );
    const server = await startServer({
      repoRoot: store.dir,
      clientDir: host.configHome,
      configEnv: host.configEnv,
      port: 0,
    });
    try {
      const board = await send(server, "/api/board");
      expect(board.status).toBe(200);
      expect((board.json() as { issues: Array<{ id: string }> }).issues.map((x) => x.id)).toContain(
        issue,
      );
      const outcomes = await send(server, "/api/outcomes");
      expect(outcomes.status).toBe(200);
      const data = outcomes.json() as OutcomesSnapshot;
      expect(data).toMatchObject({
        state: "ready",
        source_host: "fixture-host",
      });
      expect(data.state === "ready" && data.outcomes[0]).toMatchObject({
        last_reading: "Offline wake test: pass",
        latest_reading: { met: null },
      });
      expect(data.state === "ready" && data.outcomes[1]).toMatchObject({
        last_reading: "0 commits behind; completed installs: 251s at 2026-12-18T10:10:00Z",
        latest_reading: { met: null },
      });
      await writeFile(
        join(host.configHome, "beads-ui", "readings.jsonl"),
        `${JSON.stringify({ outcome: "item-2", host: "fixture-host", measure: "behind", target: "target", at, status: "unmeasured", met: null, value: { commits_behind: null, commit_diagnostic: "census unusable", install_durations: [{ finished_at: "2026-12-18T10:10:00Z", seconds: 251 }] }, config_fingerprint: fingerprint, slot_key: `item-2/fixture-host/${fingerprint}/${slot}` })}\n`,
      );
      const noCensus = (await send(server, "/api/outcomes")).json() as OutcomesSnapshot;
      expect(noCensus.state === "ready" && noCensus.outcomes[1]?.last_reading).toBe(
        "Commit count unavailable (census unusable); completed installs: 251s at 2026-12-18T10:10:00Z",
      );
      await writeFile(
        join(host.configHome, "beads-ui", "readings.jsonl"),
        `${JSON.stringify({ outcome: "item-2", host: "fixture-host", measure: "behind", target: "target", at, status: "unmeasured", met: null, value: { commits_behind: 0, install_durations: [] }, config_fingerprint: fingerprint, slot_key: `item-2/fixture-host/${fingerprint}/${slot}` })}\n`,
      );
      const noInstalls = (await send(server, "/api/outcomes")).json() as OutcomesSnapshot;
      expect(noInstalls.state === "ready" && noInstalls.outcomes[1]?.last_reading).toBe(
        "0 commits behind; completed install durations unavailable",
      );
      await writeFile(join(host.configHome, "beads-ui", "readings.jsonl"), "{invalid}\n");
      expect((await send(server, "/api/outcomes")).json()).toEqual({ state: "unavailable" });
      const boardWithoutOutcomes = await send(server, "/api/board");
      expect(boardWithoutOutcomes.status).toBe(board.status);
      expect(boardWithoutOutcomes.json()).toEqual(board.json());
    } finally {
      await server.close();
    }
  } finally {
    clock.mockRestore();
    await store.remove();
    await host.remove();
  }
});

it("should show current ranked producer readings for the configured host without running measurements", async () => {
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-18T10:16:00Z"));
  const host = await hostEnv();
  const config = join(host.configHome, "beads-ui", "ranked.toml");
  const readings = join(host.configHome, "beads-ui", "readings.jsonl");
  const marker = join(host.configHome, "command-ran");
  const definitions = [3, 1, 5, 2, 4]
    .map(
      (rank) =>
        `[[outcome]]\nrank = ${rank}\nid = "item-${rank}"\nname = "Outcome ${rank}"\nowner = "team"\ndue = "2027-01-15"\nmeasure = ${JSON.stringify(rank === 5 ? `touch ${marker}` : rank === 1 ? "wake" : `measure-${rank}`)}\ntarget = "target-${rank}"\n`,
    )
    .join("\n");
  const row = (rank: number, at: string, value: unknown, machine = "host-a") => ({
    outcome: `item-${rank}`,
    host: machine,
    measure: rank === 1 ? "wake" : `measure-${rank}`,
    target: `target-${rank}`,
    at,
    status: "measured",
    met: false,
    config_fingerprint: createHash("sha256").update(definitions).digest("hex"),
    value,
    slot_key: `item-${rank}/${machine}/${createHash("sha256").update(definitions).digest("hex")}/${Math.floor(Date.parse(at) / 900_000) * 900}`,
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
        config_fingerprint: string;
        checked_at: string;
        outcomes: Array<{
          rank: number;
          last_reading: unknown;
          latest_reading: { at: string; current: boolean } | null;
          history: Array<{
            met: unknown;
            config_verified: boolean;
            slot_verified: boolean;
            current: boolean;
          }>;
        }>;
      };
      expect(body.state).toBe("ready");
      expect(body.checked_at).toBe("2026-12-18T10:16:00.000Z");
      expect(body.config_fingerprint).toBe(createHash("sha256").update(definitions).digest("hex"));
      expect(body.outcomes.map((x) => x.rank)).toEqual([1, 2, 3, 4, 5]);
      expect(body.outcomes[0]?.last_reading).toBe(2);
      expect(body.outcomes[0]?.history).toHaveLength(2);
      expect(body.outcomes[0]?.history[0]).toMatchObject({ met: false, config_verified: true });
      expect(body.outcomes[0]?.history[0]).toMatchObject({ slot_verified: true, current: false });
      expect(body.outcomes[0]?.history[1]).toMatchObject({ slot_verified: true, current: true });
      expect(body.outcomes[1]?.last_reading).toBe('{"lag":3}');
      expect(body.outcomes[2]?.last_reading).toBeNull();
      await expect(access(marker)).rejects.toMatchObject({ code: "ENOENT" });
      expect((await send(server, "/api/outcomes?file=ignored.json")).json()).toEqual(body);
      await writeFile(config, `${definitions}\n# changed\n`);
      const changed = (await send(server, "/api/outcomes")).json() as typeof body;
      expect(changed.config_fingerprint).not.toBe(body.config_fingerprint);
      expect(changed.outcomes[0]?.history[0]).toMatchObject({ met: null, config_verified: false });
      await writeFile(config, definitions);
      const { config_fingerprint: _fingerprint, ...legacy } = row(1, "2026-12-18T10:45:00Z", 7);
      await writeFile(readings, `${JSON.stringify(legacy)}\n`);
      const old = (await send(server, "/api/outcomes")).json() as typeof body;
      expect(old.outcomes[0]?.history[0]).toMatchObject({ met: null, config_verified: false });
      const late = {
        ...row(1, "2026-12-18T10:15:30Z", 7),
        slot_key: row(1, "2026-12-18T10:00:00Z", 7).slot_key,
      };
      const future = row(1, "2026-12-18T10:20:00Z", 9);
      await writeFile(
        readings,
        `${JSON.stringify(row(1, "2026-12-18T10:15:00Z", 4))}\n${JSON.stringify(late)}\n${JSON.stringify(future)}\n`,
      );
      const invalidSlot = (await send(server, "/api/outcomes")).json() as typeof body;
      expect(invalidSlot.outcomes[0]?.history.slice(1)).toMatchObject([
        { met: null, slot_verified: false, current: false },
        { met: null, slot_verified: false, current: false },
      ]);
      expect(invalidSlot.outcomes[0]?.last_reading).toBe(4);
      expect(invalidSlot.outcomes[0]?.latest_reading).toMatchObject({
        at: "2026-12-18T10:15:00Z",
        current: true,
      });
      await writeFile(
        readings,
        [
          row(1, "2026-12-18T10:15:00Z", 4),
          ...Array.from({ length: 12 }, (_, i) =>
            row(1, `2026-12-18T11:${String(i).padStart(2, "0")}:00Z`, i),
          ),
        ]
          .map((value) => JSON.stringify(value))
          .join("\n") + "\n",
      );
      const futureFlood = (await send(server, "/api/outcomes")).json() as typeof body;
      expect(futureFlood.outcomes[0]?.history).toHaveLength(10);
      expect(futureFlood.outcomes[0]?.last_reading).toBe(4);
      expect(futureFlood.outcomes[0]?.latest_reading?.current).toBe(true);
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
        `${JSON.stringify({ ...row(1, "2026-12-18T10:15:00Z", { offline_event_chain: "pass" }), status: "unmeasured", met: null })}\n`,
      );
      const diagnostic = (await send(server, "/api/outcomes")).json() as {
        outcomes: Array<{
          last_reading: unknown;
          latest_reading: { met: unknown; current: boolean };
        }>;
      };
      expect(diagnostic.outcomes[0]?.last_reading).toBe("Offline wake test: pass");
      expect(diagnostic.outcomes[0]?.latest_reading).toMatchObject({ met: null, current: true });
      const rendered = renderToStaticMarkup(
        createElement(FleetOutcomes, {
          snapshot: diagnostic as unknown as OutcomesSnapshot,
          reviewHref: "/review",
        }),
      );
      expect(rendered).toContain("Offline wake test: pass");
      expect(rendered).toContain("Outcome unverified");
      expect(rendered).toContain('href="/review?outcome=item-1"');
      expect(rendered).toContain("Review work labelled for this outcome");
      await writeFile(
        readings,
        `${JSON.stringify({ ...row(1, "2026-12-18T10:15:00Z", { offline_event_chain: "pass", detail: "private diagnostic" }), status: "unmeasured", met: null })}\n`,
      );
      const unsafe = (await send(server, "/api/outcomes")).json() as {
        outcomes: Array<{ last_reading: unknown }>;
      };
      expect(unsafe.outcomes[0]?.last_reading).toBeNull();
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
    clock.mockRestore();
    await host.remove();
  }
});

it("withholds a snapshot when either configuration changes during the read", async () => {
  const host = await hostEnv();
  const config = join(host.configHome, "beads-ui", "ranked.toml");
  const readings = join(host.configHome, "beads-ui", "readings.jsonl");
  const definitions = Array.from(
    { length: 5 },
    (_, i) =>
      `[[outcome]]\nrank = ${i + 1}\nid = "item-${i + 1}"\nname = "Outcome ${i + 1}"\nowner = "team"\ndue = "2027-01-15"\nmeasure = "wake"\ntarget = "target"\n`,
  ).join("\n");
  const userConfig = hostConfig({
    allowRepos: [],
    extra:
      '[steering]\noutcomes_config = "ranked.toml"\noutcomes_readings = "readings.jsonl"\noutcomes_host = "host-a"\n',
  });
  try {
    await writeFile(config, definitions);
    await writeFile(readings, "");
    await host.write(userConfig);
    let reads = 0;
    const source = fileOutcomeSource(host.configEnv, async (path) => {
      const bytes = await readFile(path);
      if (++reads === 1) await writeFile(config, `${definitions}\n# changed\n`);
      return bytes;
    });
    expect(await source.read()).toEqual({ state: "unavailable" });
    expect((await source.read()).state).toBe("ready");

    reads = 0;
    const userChanged = fileOutcomeSource(host.configEnv, async (path) => {
      const bytes = await readFile(path);
      if (++reads === 1) await host.write(`${userConfig}\n# changed\n`);
      return bytes;
    });
    expect(await userChanged.read()).toEqual({ state: "unavailable" });
    expect((await userChanged.read()).state).toBe("ready");
  } finally {
    await host.remove();
  }
});
