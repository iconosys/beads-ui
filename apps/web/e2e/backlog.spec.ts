import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { TEST_BD_CALL_TIMEOUT_SECONDS } from "../test/auth-env.ts";
import { budget } from "./budget.ts";
import { expect, test, unbudgeted, written } from "./fixtures.ts";

const BOARD_READ_BD_CALLS = 3;
const BOARD_READ_MS = BOARD_READ_BD_CALLS * TEST_BD_CALL_TIMEOUT_SECONDS * 1000;

async function openBacklog(page: Page, url: string) {
  const read = page.waitForResponse(
    (response) =>
      response.request().method() === "GET" &&
      new URL(response.url()).pathname.endsWith("/api/board"),
    { timeout: budget(BOARD_READ_MS) },
  );
  await page.goto(`${url}backlog`);
  expect((await unbudgeted(() => read)).status()).toBe(200);
}

test.describe("the Backlog", () => {
  test("should list open issues by priority, then rank, then age", async ({ app, page }) => {
    const oldP2 = "e2e-older";
    const newP2 = "e2e-newer";
    const ages = [
      { id: oldP2, title: "Older P2", created_at: "2020-01-01T00:00:00Z" },
      { id: newP2, title: "Newer P2", created_at: "2020-01-02T00:00:00Z" },
    ];
    await writeFile(
      join(app.store.dir, "backlog-ages.jsonl"),
      ages
        .map((issue) =>
          JSON.stringify({ ...issue, issue_type: "task", priority: 2, status: "open" }),
        )
        .join("\n"),
      { flag: "wx" },
    );
    await app.store.bd("import", "backlog-ages.jsonl");
    const p1 = await app.store.create("Plain P1", { priority: 1 });
    const rankedP2 = await app.store.create("Ranked P2", { rank: "a0" });
    await app.store.create("Working", { status: "in_progress" });

    await openBacklog(page, app.url);

    const rows = page.locator("tr[data-row-id]");
    await expect(rows).toHaveCount(4);
    expect(
      await rows.evaluateAll((all) => all.map((row) => row.getAttribute("data-row-id"))),
    ).toEqual([p1, rankedP2, oldP2, newP2]);
  });

  test("should write a row's priority and status with guarded writes", async ({
    unopened: app,
    page,
  }) => {
    const id = await app.store.create("Edit in place", { priority: 3 });
    await openBacklog(page, app.url);

    const priorityWrite = written(page, id, "priority");
    await page.getByLabel(`Priority of ${id}`).selectOption("0");
    expect((await priorityWrite).status()).toBe(200);
    expect((await app.store.show(id)).priority).toBe(0);

    const statusWrite = written(page, id, "status");
    await page.getByLabel(`Status of ${id}`).selectOption("in_progress");
    expect((await statusWrite).status()).toBe(200);
    expect((await app.store.show(id)).status).toBe("in_progress");
    await expect(page.locator(`tr[data-row-id="${id}"]`)).toHaveCount(0);
  });

  test("should show a conflict toast and keep the store's value when the status changed elsewhere", async ({
    app,
    page,
  }) => {
    const id = await app.store.create("Raced row", { priority: 3 });
    await openBacklog(page, app.url);
    await expect(page.locator(`tr[data-row-id="${id}"]`)).toBeVisible();
    await app.store.bd("update", id, "--status", "blocked");

    const write = written(page, id, "priority");
    await page.getByLabel(`Priority of ${id}`).selectOption("0");
    expect((await write).status()).toBe(409);

    await expect(page.locator(".bu-toast[data-kind='conflict']")).toBeVisible();
    expect((await app.store.show(id)).priority).toBe(3);
  });
});
