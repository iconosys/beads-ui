import { createHash } from "node:crypto";
import { appendFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "./fixtures.ts";

test("an outcome opens only its labelled work in Review", async ({ unopened, page }, info) => {
  const labelled = await unopened.store.create("Wake delivery work", { status: "in_progress" });
  const unrelated = await unopened.store.create("Other work", { status: "in_progress" });
  await unopened.store.bd("label", "add", labelled, "outcome:wake-on-every-host");

  const directory = join(unopened.configHome, "beads-ui");
  const definitions = Array.from({ length: 5 }, (_, index) => {
    const id = index === 0 ? "wake-on-every-host" : `outcome-${index + 1}`;
    return `[[outcome]]\nrank = ${index + 1}\nid = "${id}"\nname = "Outcome ${index + 1}"\nowner = "worker"\ndue = "2027-01-15"\nmeasure = "wake"\ntarget = "target"\n`;
  }).join("\n");
  const fingerprint = createHash("sha256").update(definitions).digest("hex");
  const now = new Date();
  const slot = Math.floor(now.getTime() / 900_000) * 900;
  await writeFile(join(directory, "outcomes.toml"), definitions);
  await writeFile(
    join(directory, "readings.jsonl"),
    `${JSON.stringify({ outcome: "wake-on-every-host", host: "host-a", measure: "wake", target: "target", at: now.toISOString(), status: "unmeasured", met: null, value: { offline_event_chain: "pass" }, config_fingerprint: fingerprint, slot_key: `wake-on-every-host/host-a/${fingerprint}/${slot}` })}\n`,
  );
  await appendFile(
    join(directory, "beads-ui.toml"),
    '\n[steering]\noutcomes_config = "outcomes.toml"\noutcomes_readings = "readings.jsonl"\noutcomes_host = "host-a"\n',
  );

  await page.goto(unopened.url);
  const outcomes = page.getByRole("region", { name: "Fleet outcomes" });
  await expect(outcomes.getByText("Offline wake test: pass", { exact: true })).toBeVisible();
  await expect(outcomes.getByText("Outcome unverified")).toBeVisible();
  await outcomes.screenshot({ path: info.outputPath("outcomes-board.png") });
  await outcomes
    .getByRole("link", { name: "Review work labelled for this outcome" })
    .first()
    .click();
  await expect(
    page.getByRole("heading", { name: "Wake delivery work", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Other work")).toHaveCount(0);
  await expect(page.getByText("Unlabelled work is not included.")).toBeVisible();
  await page.screenshot({ path: info.outputPath("outcomes-review.png"), fullPage: true });
  expect(labelled).not.toBe(unrelated);
});
