import { createHash } from "node:crypto";
import { appendFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "./fixtures.ts";

test("an outcome opens only its labelled work in Review", async ({
  unopened,
  page,
  isMobile,
}, info) => {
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
  await writeFile(
    join(directory, "signals.jsonl"),
    `${JSON.stringify({ reason: "wip-claim-error", subject: "task-example", owner: "worker", age: 60 })}\n`,
  );
  await appendFile(
    join(directory, "beads-ui.toml"),
    '\n[steering]\noutcomes_config = "outcomes.toml"\noutcomes_readings = "readings.jsonl"\noutcomes_host = "host-a"\noutcomes_signals = "signals.jsonl"\n',
  );

  await page.goto(unopened.url);
  const outcomes = page.getByRole("region", { name: "Fleet outcomes" });
  await expect(outcomes.getByText("Offline wake test: pass", { exact: true })).toBeVisible();
  await expect(outcomes.getByText("Outcome unverified")).toBeVisible();
  await expect(
    outcomes.getByText("wip-claim-error: task-example · worker · age at report 60s"),
  ).toBeVisible();
  await expect(page.getByText("Loading board", { exact: true })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("outcomes-board.png"), fullPage: true });
  await outcomes.getByText("Recent readings", { exact: true }).first().click();
  await outcomes.getByText("Measurement", { exact: true }).first().click();
  await expect(outcomes.getByText("wake", { exact: true }).first()).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: info.outputPath("outcomes-details.png"), fullPage: true });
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
  if (isMobile) await page.getByRole("button", { name: /Back to the list/ }).click();
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(page.getByRole("button", { name: /Other work/ })).toBeVisible();
  await page.screenshot({ path: info.outputPath("outcomes-cleared.png"), fullPage: true });
  await page.getByLabel("Outcome label").selectOption("wake-on-every-host");
  await expect(page.getByRole("button", { name: /Wake delivery work/ })).toBeVisible();
  await page.screenshot({ path: info.outputPath("outcomes-filter-selected.png"), fullPage: true });
  await page.goto(unopened.url);
  await page
    .getByRole("region", { name: "Fleet outcomes" })
    .getByRole("link", { name: "Review work labelled for this outcome" })
    .nth(1)
    .click();
  await expect(page.getByText("Unlabelled work is not included.")).toBeVisible();
  await expect(page.getByLabel("Outcome label")).toBeVisible();
  await expect(page.getByLabel("Outcome label")).toHaveValue("outcome-2");
  await expect(page.getByText("Reading the review queue…")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Wake delivery work", exact: true })).toHaveCount(
    0,
  );
  await expect(page.getByRole("button", { name: /Other work/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Wake delivery work/ })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("outcomes-empty-review.png"), fullPage: true });
  expect(labelled).not.toBe(unrelated);
});

test("outcome evidence states remain clear", async ({ unopened, page }, info) => {
  const now = new Date().toISOString();
  const items = [true, false, null].map((met, index) => ({
    id: `example-${index + 1}`,
    rank: index + 1,
    title: `Example outcome ${index + 1}`,
    owner: "Example worker",
    due_date: "2027-01-15",
    measure_command: "example measure",
    last_reading: index,
    latest_reading: {
      at: now,
      value: index,
      met,
      config_verified: index !== 2,
      slot_verified: true,
      current: true,
    },
  }));
  let snapshot: object = {
    state: "ready",
    outcomes: items,
    signals: { state: "ready", reports: [] },
    source_host: "example-host",
    config_fingerprint: "0123456789abcdef".repeat(4),
    checked_at: now,
  };
  await page.route("**/api/outcomes", (route) => route.fulfill({ json: snapshot }));
  await page.goto(unopened.url);
  await expect(page.getByText("Host target met", { exact: true })).toBeVisible();
  await expect(page.getByText("Host target not met", { exact: true })).toBeVisible();
  await expect(page.getByText("Configuration not verified", { exact: true })).toBeVisible();
  await expect(page.getByText("Loading board", { exact: true })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("outcomes-measured.png"), fullPage: true });
  snapshot = { ...snapshot, checked_at: new Date(Date.now() - 180_000).toISOString() };
  await page.reload();
  await expect(
    page.getByText("Outcome snapshot is stale or its clock is unverified."),
  ).toBeVisible();
  await expect(page.getByText("Loading board", { exact: true })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("outcomes-stale.png"), fullPage: true });
  snapshot = { state: "unavailable", signals: { state: "unavailable" } };
  await page.reload();
  await expect(page.getByText("Outcome data unavailable")).toBeVisible();
  await expect(
    page.getByText("Signal reports unavailable. Retry by refreshing the board."),
  ).toBeVisible();
  await expect(page.getByText("Loading board", { exact: true })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("outcomes-unavailable.png"), fullPage: true });
  snapshot = {
    state: "ready",
    outcomes: items,
    signals: { state: "ready", reports: [] },
    source_host: "example-host",
    config_fingerprint: "0123456789abcdef".repeat(4),
    checked_at: new Date().toISOString(),
  };
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(page.getByText("Host target met", { exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath("outcomes-recovered.png"), fullPage: true });
});
