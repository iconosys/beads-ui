import type { Locator, Page } from "@playwright/test";
import type { BoardPayload } from "../client/api.ts";
import { card, expect, test, written } from "./fixtures.ts";

const names = ["open", "in_progress", "blocked", "deferred", "closed"];
const longStatus = "waiting_for_an_external_dependency_to_be_completed";
const longTitle = `A single long title ${"unbroken".repeat(22)}`;
const longOwner = "long-owner-name-".repeat(5);
const repositories = [
  "first-repository-with-a-long-name",
  "second-repository-with-a-long-name",
] as const;
const lanes = (page: Page) => page.getByRole("main").locator("section[data-status]");
const scrollport = (page: Page) => page.getByRole("region", { name: "Board columns" });

async function seedBoard(page: Page, count = 5, withCards = false) {
  const asOf = "2026-11-01T12:00:00Z";
  const body: BoardPayload = {
    asOf,
    chosen: null,
    store: "every open store",
    repositories: [...repositories],
    reads: repositories.map((repository) => ({ repository, ok: true, count: Number(withCards) })),
    statuses: [...names, longStatus].slice(0, count).map((name, i) => ({
      name,
      category: i === 0 ? "active" : i === 1 ? "wip" : i === 2 || i === 3 ? "frozen" : "done",
      builtin: i < names.length,
    })),
    issues: withCards
      ? repositories.map((repository) => ({
          id: "test-1",
          title: longTitle,
          assignee: longOwner,
          repository,
          type: "task",
          priority: 2,
          status: "open",
          labels: [],
          dependencies: [],
          metadata: {},
          createdAt: asOf,
          updatedAt: asOf,
        }))
      : [],
    rank: false,
    closeReasonClasses: ["done"],
    softWipLimit: {},
    refreshSeconds: 600,
    problems: [],
    health: [],
  };
  await page.route("**/api/board?*", (route) => route.fulfill({ json: body }));
}

function geometry(columns: Locator) {
  return columns.evaluateAll((nodes) => {
    const parent = nodes[0]?.parentElement;
    if (parent === null || parent === undefined) throw new Error("No board columns");
    const frame = parent.getBoundingClientRect();
    const boxes = nodes.map((node) => node.getBoundingClientRect());
    return {
      widths: boxes.map((box) => box.width),
      tops: boxes.map((box) => box.top),
      gaps: boxes.flatMap((box, index) => {
        const previous = boxes[index - 1];
        return previous === undefined ? [] : [box.left - previous.right];
      }),
      inside: boxes.every((box) => box.left >= frame.left - 1 && box.right <= frame.right + 1),
      overflow: parent.scrollWidth - parent.clientWidth,
      pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  });
}

for (const view of ["Board", "Sprint Board"] as const) {
  const path = view === "Board" ? "" : "sprints";

  test(`should fit five equal ${view} columns with 12px gaps at 1440px`, async ({
    page,
    unopened: app,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await seedBoard(page);
    await page.goto(new URL(path, app.url).href);
    await expect(lanes(page)).toHaveCount(5);

    const layout = await geometry(lanes(page));
    expect(layout.inside).toBe(true);
    expect(layout.overflow).toBeLessThanOrEqual(1);
    expect(layout.pageOverflow).toBeLessThanOrEqual(1);
    expect(new Set(layout.tops).size).toBe(1);
    expect(Math.max(...layout.widths) - Math.min(...layout.widths)).toBeLessThanOrEqual(1);
    for (const gap of layout.gaps) expect(gap).toBeCloseTo(12, 0);
  });

  test(`should move a ${view} card without dragging in the 320px stack`, async ({
    page,
    unopened: app,
    isMobile,
  }) => {
    const id = await app.store.create("Move in the compact board");
    await page.setViewportSize({ width: 320, height: 820 });
    await page.goto(new URL(path, app.url).href);
    const move = card(page, id).getByRole("button", { name: `Move to, ${id}` });
    await expect(move).toBeVisible();
    const layout = await geometry(lanes(page));
    expect(layout.inside).toBe(true);
    expect(layout.overflow).toBeLessThanOrEqual(1);
    expect(layout.pageOverflow).toBeLessThanOrEqual(1);
    expect(layout.tops).toEqual([...new Set(layout.tops)].sort((a, b) => a - b));

    if (isMobile) await move.tap();
    else await move.press("Enter");
    const destination = page.getByRole("menuitem", { name: "in_progress", exact: true });
    const write = written(page, id, "status");
    if (isMobile) await destination.tap();
    else await destination.press("Enter");
    expect((await write).status()).toBe(200);
    expect((await app.store.show(id)).status).toBe("in_progress");
  });
}

test("should shrink tracks to 13rem, then scroll the board within the page", async ({
  fth,
  page,
  unopened: _app,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedBoard(page);
  await fth.journeyContext(page, "responsive-board", test.step).go("board");
  await expect(lanes(page)).toHaveCount(5);
  const roomy = await geometry(lanes(page));
  await page.setViewportSize({ width: 1380, height: 900 });
  const tighter = await geometry(lanes(page));
  expect(Math.min(...tighter.widths)).toBeLessThan(Math.min(...roomy.widths));
  expect(Math.min(...tighter.widths)).toBeGreaterThanOrEqual(208);
  expect(tighter.overflow).toBeLessThanOrEqual(1);

  await page.setViewportSize({ width: 720, height: 900 });
  const narrow = await geometry(lanes(page));
  expect(narrow.widths).toEqual([208, 208, 208, 208, 208]);
  expect(new Set(narrow.tops).size).toBe(1);
  expect(narrow.overflow).toBeGreaterThan(0);
  expect(narrow.pageOverflow).toBeLessThanOrEqual(1);
  await scrollport(page).focus();
  await scrollport(page).press("ArrowRight");
  await expect
    .poll(() => scrollport(page).evaluate((element) => element.scrollLeft))
    .toBeGreaterThan(0);
  await lanes(page).last().scrollIntoViewIfNeeded();
  await expect(lanes(page).last()).toBeInViewport({ ratio: 0.99 });
});

test("should keep long card fields readable and keep focus when the column shrinks", async ({
  fth,
  page,
  unopened: _app,
  isMobile,
}) => {
  await page.setViewportSize({ width: isMobile ? 720 : 1650, height: 900 });
  await seedBoard(page, 5, true);
  await fth.journeyContext(page, "responsive-board", test.step).go("board");
  const title = page.getByRole("link", { name: longTitle, exact: true }).first();
  const issue = title.locator("..");
  const priority = issue.getByRole("combobox", { name: "Priority of test-1" });
  await expect(title).toBeVisible();
  const details = issue.getByRole("button", { name: "Card details and actions" });
  if (!isMobile) {
    await expect(priority).toBeVisible();
    await priority.focus();
    await page.setViewportSize({ width: 960, height: 900 });
    await expect(priority).toBeFocused();
    await expect(details).toBeVisible();
    await expect(details).toHaveAttribute("aria-expanded", "true");
    await details.focus();
    await expect(details).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(details).toHaveAttribute("aria-expanded", "false");
  }
  await expect(priority).toBeHidden();
  await expect(issue.getByText("P2", { exact: true }).filter({ visible: true })).toBeVisible();
  await expect(issue.getByRole("button", { name: "Move to, test-1" })).toBeVisible();
  if (isMobile) await details.tap();
  else await details.press("Enter");
  await expect(issue.getByRole("button", { name: new RegExp(longOwner) })).toBeVisible();
  await expect(issue.getByText(repositories[0], { exact: true })).toBeVisible();

  const reveal = issue.getByRole("button", { name: "Show full title" });
  if (isMobile) await reveal.tap();
  else await reveal.press("Enter");
  await expect(title).toHaveText(longTitle);
  expect(
    await title.evaluate((element) => element.scrollHeight - element.clientHeight),
  ).toBeLessThanOrEqual(1);
  await expect(page.getByRole("link", { name: longTitle, exact: true })).toHaveCount(2);
  const links = await page
    .getByRole("link", { name: longTitle, exact: true })
    .evaluateAll((elements) => elements.map((element) => element.getAttribute("href")));
  expect(new Set(links).size).toBe(2);
});

test("should keep additional status lanes in order and handle zero statuses", async ({
  page,
  unopened: app,
}) => {
  await page.setViewportSize({ width: 720, height: 900 });
  await seedBoard(page, 6);
  await page.goto(app.url);
  await expect(lanes(page)).toHaveCount(6);
  expect(
    await lanes(page).evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-status"))),
  ).toEqual([...names, longStatus]);
  await expect(
    lanes(page)
      .last()
      .getByRole("heading", { name: `${longStatus} 0` }),
  ).toBeVisible();

  await seedBoard(page, 0);
  await page.reload();
  await expect(page.getByRole("status").filter({ hasText: "No board statuses" })).toBeVisible();
  await expect(lanes(page)).toHaveCount(0);
});
