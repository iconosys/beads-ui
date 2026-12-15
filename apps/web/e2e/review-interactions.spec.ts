import type { Page } from "@playwright/test";
import type { ReviewPayload } from "../client/api.ts";
import { budget } from "./budget.ts";
import { expect, test } from "./fixtures.ts";

const now = "2026-11-09T10:00:00Z";
const tasks: ReviewPayload["tasks"] = Array.from({ length: 2169 }, (_, index) => ({
  repo: "sample-project",
  issue: {
    id: `work-${index}`,
    title:
      ["Review the release plan", "Prepare the test matrix", "Triage the queue"][index] ??
      `Task ${index}`,
    priority: index === 1 ? 0 : 2,
    status: index === 1 || index === 2 ? "blocked" : "in_progress",
    type: "task",
    labels: [],
    dependencies: [],
    description: index === 1 ? "Waiting for a browser lab slot." : "",
    notes: "",
    metadata: { value: index === 2 ? 20 : 3 },
    createdAt: now,
    updatedAt: now,
  },
}));
const decisions = ["Choose the staging window", "Define a launch checklist"] as const;
const heldBlocker = "Resolve test lab access";
const held: Extract<ReviewPayload["held"], { state: "ok" }> = {
  state: "ok",
  rows: [...decisions, heldBlocker].map((title, index) => {
    const joined = title === heldBlocker ? undefined : tasks[index];
    return {
      item: {
        path: `/held/sample/${index}.md`,
        relpath: `${index}.md`,
        store: "sample-project",
        kind: title === heldBlocker ? "blocker" : "decision",
        status: "open",
        session: "worker@host",
        machine: "host",
        task: joined?.issue.id ?? "none",
        title,
        ask: "Settle the release plan.",
        createdAt: now,
        selection: "current",
      },
      repository: "sample-project",
      ...(joined === undefined ? {} : { joined }),
    };
  }),
};

async function openReview(page: Page, url: string) {
  let release = () => {};
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/review", async (route) => {
    await waiting;
    const body: ReviewPayload = {
      held,
      tasks,
      asOf: now,
      options: { state: "unset" },
      goals: [],
      failures: [],
      problems: [],
      health: [],
    };
    await route.fulfill({ json: body });
  });
  await page.route("**/api/review/body?**", (route) =>
    route.fulfill({ json: { body: "## Recommendation\n\nBook the morning slot." } }),
  );
  await page.route("**/api/issues/work-1?**", (route) =>
    route.fulfill({
      json: {
        issue: tasks[1]?.issue,
        repository: "sample-project",
        comments: [
          {
            id: "comment-1",
            issueId: "work-1",
            text: "The lab has confirmed next Tuesday.",
            author: "worker",
            createdAt: now,
          },
        ],
      },
    }),
  );
  await page.goto(new URL("review", url).href);
  return release;
}

async function showQueue(page: Page) {
  const back = page.getByRole("button", { name: /Back to the list/ });
  if (await back.isVisible()) await back.click();
}

test("should announce the first load and paginate a live-sized queue", async ({ page, app }) => {
  const release = await openReview(page, app.url);
  try {
    await expect(
      page.getByRole("status").filter({ hasText: "Reading the review queue" }),
    ).toBeVisible({
      timeout: budget(4_000),
    });
  } finally {
    release();
  }
  await expect(page.getByRole("heading", { name: decisions[1] })).toBeVisible();
  await showQueue(page);
  const prompts = page.getByRole("region", { name: "Prompt", exact: true });
  await expect(prompts.getByRole("heading")).toHaveText("Prompt (2167)");
  await expect(prompts.getByRole("listitem")).toHaveCount(15);
  const more = prompts.getByRole("button", { name: "Next page" });
  const original = await prompts.getByRole("listitem").first().innerText();
  await more.click();
  await expect(prompts.getByRole("listitem")).toHaveCount(15);
  await expect(prompts.getByRole("listitem").first()).not.toHaveText(original);
});

test("should sort and filter by priority, impact, and blocked state", async ({ page, app }) => {
  (await openReview(page, app.url))();
  await expect(page.getByRole("heading", { name: decisions[1] })).toBeVisible();
  await showQueue(page);
  const unblock = page.getByRole("region", { name: "Unblock", exact: true });
  await expect(unblock.getByRole("listitem").first()).toContainText("Prepare the test matrix");
  await page.getByLabel("Sort review queue").selectOption("impact");
  await expect(unblock.getByRole("listitem").first()).toContainText("Triage the queue");
  await page
    .getByRole("combobox", { name: "Impact (Beads value)", exact: true })
    .selectOption("20");
  await expect(unblock.getByRole("listitem")).toHaveCount(1);
  await page.getByRole("button", { name: "Clear filters" }).click();
  await page.getByRole("combobox", { name: "Priority", exact: true }).selectOption("0");
  await expect(unblock.getByRole("listitem")).toHaveCount(1);
  await expect(unblock.getByRole("listitem")).toContainText("Prepare the test matrix");
  await page.getByRole("button", { name: "Clear filters" }).click();
  const answers = page.getByRole("region", { name: "Answer", exact: true });
  await expect(answers.getByRole("listitem").nth(1)).toContainText(decisions[0]);
  await page.getByLabel("Sort review queue").selectOption("blocked");
  await expect(answers.getByRole("listitem").nth(1)).toContainText(heldBlocker);
  await page.getByLabel("Blocked state").selectOption("blocked");
  await expect(
    page.getByRole("region", { name: "Prompt", exact: true }).getByRole("listitem"),
  ).toHaveCount(0);
  await expect(answers.getByRole("listitem")).toHaveCount(2);
  await expect(answers).toContainText(heldBlocker);
  await expect(page).toHaveURL(/[?&]blocked-state=blocked/);
  await page.reload();
  await expect(page.getByRole("heading", { name: decisions[1] })).toBeVisible();
  await showQueue(page);
  await expect(page.getByLabel("Blocked state")).toHaveValue("blocked");
  await expect(answers.getByRole("listitem")).toHaveCount(2);
});

test("should reorder decisions and blockers and retain their manual order", async ({
  page,
  app,
}) => {
  (await openReview(page, app.url))();
  await expect(page.getByRole("heading", { name: decisions[1] })).toBeVisible();
  await showQueue(page);
  for (const [section, title] of [
    ["Answer", decisions[0]],
    ["Unblock", "Triage the queue"],
  ] as const) {
    const rows = page.getByRole("region", { name: section, exact: true }).getByRole("listitem");
    await rows
      .filter({ hasText: title })
      .getByRole("button", { name: /Move .* up/ })
      .click();
    await expect(rows.first()).toContainText(title);
  }
  const heldRows = page.getByRole("region", { name: "Answer", exact: true }).getByRole("listitem");
  await heldRows
    .filter({ hasText: heldBlocker })
    .getByRole("button", { name: /Move .* up/ })
    .press("Enter");
  await expect(heldRows.nth(1)).toContainText(heldBlocker);
  await page.reload();
  await expect(page.getByRole("heading", { name: decisions[0] })).toBeVisible();
  await showQueue(page);
  await expect(
    page.getByRole("region", { name: "Unblock", exact: true }).getByRole("listitem").first(),
  ).toContainText("Triage the queue");
});

test("should use the keyboard to browse items and disclose held and Beads details", async ({
  page,
  app,
}) => {
  (await openReview(page, app.url))();
  await expect(page.getByRole("heading", { name: decisions[1] })).toBeVisible();
  await showQueue(page);
  const first = page.getByRole("button", { name: new RegExp(decisions[1]) }).first();
  const second = page.getByRole("button", { name: new RegExp(decisions[0]) }).first();
  await first.focus();
  await page.keyboard.press("ArrowDown");
  await expect(second).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(first).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: decisions[1], exact: true })).toBeFocused();
  const details = page.getByText("Full context", { exact: true });
  await expect(page.getByText("Waiting for a browser lab slot.")).toBeHidden();
  await details.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Waiting for a browser lab slot.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Recommendation", exact: true })).toBeVisible();
  await expect(page.getByText("The lab has confirmed next Tuesday.")).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Waiting for a browser lab slot.")).toBeHidden();
});
