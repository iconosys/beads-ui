import { readdir } from "node:fs/promises";
import { expect, it } from "vitest";
import { hostEnv, runCli } from "./auth-env.ts";

it("refuses the retired service installer without writing a unit", async () => {
  const host = await hostEnv();
  try {
    const reply = await runCli(host, host.configHome, ["install-service", "--enable"]);
    expect(reply.code).toBe(2);
    expect(reply.stderr).toContain("deploy the tailnet-app-kit host binding");
    expect(await readdir(host.configHome)).toEqual(["beads-ui"]);
  } finally {
    await host.remove();
  }
});
