import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Browser, BrowserContext, Page } from "@playwright/test";
import { type RepoStore, repoStore, type StoreHost, storeHost } from "../test/host-stores.ts";
import { budget } from "./budget.ts";
import { expect, type Served, serve, test } from "./fixtures.ts";

const FAKE_HELD = fileURLToPath(new URL("../test/fixtures/fake-held.mjs", import.meta.url));
const BASE_UI_ANIMATIONS_OFF = "BASE_UI_ANIMATIONS_DISABLED";
const STORE_VIEWS = ["Board", "Backlog", "Sprints", "Queue", "Roadmap", "Analytics", "Sessions"];
const AGGREGATE_VIEWS = ["Board", "Backlog", "Sprints", "Queue"];

let host: StoreHost;
let alpha: RepoStore;
let root: Served;
let mounted: Served;
let heldDir: string;

function heldItem(name: string, store: string) {
  return {
    path: `/held/docs/held/${name}.md`,
    relpath: `docs/held/${name}.md`,
    store,
    kind: "decision",
    status: "open",
    selection: "current",
    session: `holder-${name}`,
    machine: `host-${name}`,
    task: "none",
    title: `Decide ${name}`,
    ask: `Pick for ${name}`,
    created_at: "2026-11-09T10:00:00Z",
  };
}

test.beforeAll(async () => {
  test.setTimeout(budget(240_000));
  host = await storeHost();
  const [first, beta, gamma] = await Promise.all([
    repoStore(join(host.root, "alpha"), { prefix: "dup" }),
    repoStore(join(host.root, "beta"), { prefix: "dup" }),
    repoStore(join(host.root, "gamma"), { prefix: "gam" }),
  ]);
  if (first === undefined || beta === undefined || gamma === undefined) throw new Error("stores");
  alpha = first;
  await Promise.all([
    alpha.create("Alpha's copy", { id: "dup-1", status: "in_progress" }),
    beta.create("Beta's copy", { id: "dup-1", status: "in_progress" }),
    gamma.create("Gamma task"),
  ]);
  await Promise.all([
    alpha.bd("update", "dup-1", "--assignee", "worker"),
    beta.bd("update", "dup-1", "--assignee", "worker"),
  ]);
  await host.inventory([
    { prefix: "dup", dir: beta.dir },
    { prefix: "gam", dir: gamma.dir },
  ]);
  heldDir = join(host.root, "held");
  await mkdir(join(heldDir, "bodies"), { recursive: true });
  const here = heldItem("here", alpha.dir);
  await writeFile(
    join(heldDir, "review.json"),
    JSON.stringify({
      schema: 1,
      fingerprint: "f1",
      host: "host-a",
      pair: ["host-a", "host-b"],
      scope: "pair",
      read_at: "2026-11-09T12:00:00Z",
      stores: { [alpha.dir]: { path: `${alpha.dir}/docs/held`, status: "ok", error: null } },
      items: [here, heldItem("paired", "beta"), heldItem("denied", "gamma")],
    }),
  );
  await writeFile(
    join(heldDir, "options.json"),
    JSON.stringify({
      version: 1,
      items: [{ item: here.path, kind: "decision", decisions: [], error: null }],
    }),
  );
  await writeFile(join(heldDir, "bodies", "here.md"), "## Context\n\nThe held body.\n");
  const review = `[review]\ncommand = ${JSON.stringify([process.execPath, FAKE_HELD, heldDir])}\n`;
  const options = { allowRepos: ["alpha", "beta"], env: { HOME: host.home } };
  root = await serve(alpha.dir, join(host.root, "config-root"), { ...options, extra: review });
  mounted = await serve(alpha.dir, join(host.root, "config-mounted"), {
    ...options,
    extra: `${review}\n[web]\nbase_path = "/beads"\n`,
  });
});

test.afterAll(async () => {
  await root?.stop();
  await mounted?.stop();
  await host?.remove();
});

const MOUNTS = [
  { base: "/", url: () => root.url },
  { base: "/beads/", url: () => new URL("/beads/", mounted.url).href },
];

async function context(
  browser: Browser,
  size: { width: number; height: number; touch?: boolean },
): Promise<BrowserContext> {
  const created = await browser.newContext({
    viewport: { width: size.width, height: size.height },
    hasTouch: size.touch === true,
    isMobile: size.touch === true,
  });
  await created.addInitScript((flag) => {
    Object.assign(globalThis, { [flag]: true });
  }, BASE_UI_ANIMATIONS_OFF);
  return created;
}

const inventory = (page: Page) => page.getByRole("main", { name: "Projects" });
const storeRegion = (page: Page, name: string) =>
  inventory(page).getByRole("region", { name, exact: true });
const projectsRead = (page: Page) =>
  page.waitForResponse((response) => new URL(response.url()).pathname.endsWith("/api/projects"), {
    timeout: budget(60_000),
  });

async function expectFits(page: Page, width: number, how: string) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, `${how}: the page has no horizontal overflow`).toBeLessThanOrEqual(1);
  const links = inventory(page).getByRole("link");
  const count = await links.count();
  for (let index = 0; index < count; index += 1) {
    const box = await links.nth(index).boundingBox();
    expect(box, `${how}: link ${index} is laid out`).not.toBeNull();
    if (box === null) continue;
    expect(box.x, `${how}: link ${index} starts inside the page`).toBeGreaterThanOrEqual(-1);
    expect(box.x + box.width, `${how}: link ${index} ends inside the page`).toBeLessThanOrEqual(
      width + 1,
    );
  }
}

async function expectDestinations(page: Page, base: string) {
  await expect(storeRegion(page, "All stores").getByRole("link")).toHaveText(AGGREGATE_VIEWS);
  for (const store of ["alpha", "beta"]) {
    await expect(storeRegion(page, store).getByRole("link")).toHaveText(STORE_VIEWS);
  }
  await expect(storeRegion(page, "gamma")).toHaveCount(0);
  await expect(storeRegion(page, "beta").getByRole("link", { name: "Board" })).toHaveAttribute(
    "href",
    `${base}?store=beta`,
  );
  await expect(inventory(page).getByRole("link", { name: "Review", exact: true })).toHaveAttribute(
    "href",
    `${base}review`,
  );
}

test.describe("the Projects inventory", () => {
  test.skip(({ isMobile }) => isMobile, "each test sets its own device");

  test("lists only current authorized stores and their correct destinations", async ({
    browser,
  }) => {
    const target = await context(browser, { width: 1280, height: 800 });
    const settings = join(host.root, "config-root", "beads-ui", "beads-ui.toml");
    const original = await readFile(settings, "utf8");
    try {
      const page = await target.newPage();
      const read = projectsRead(page);
      await page.goto(`${root.url}projects`);
      await read;
      await expectDestinations(page, "/");
      await expect(inventory(page)).not.toContainText("gamma");
      await expect(inventory(page)).not.toContainText("Gamma task");

      await storeRegion(page, "beta").getByRole("link", { name: "Board" }).click();
      await expect(page).toHaveURL(`${root.url}?store=beta`);
      await expect(page.getByRole("link", { name: "Beta's copy" })).toBeVisible();
      await expect(page.getByRole("link", { name: "Alpha's copy" })).toHaveCount(0);

      await page.goBack();
      await storeRegion(page, "alpha").getByRole("link", { name: "Queue" }).click();
      await expect(page).toHaveURL(`${root.url}queue?store=alpha&repo=alpha`);
      await expect(page.getByRole("link", { name: "Alpha's copy" })).toBeVisible();
      await expect(page.getByRole("link", { name: "Beta's copy" })).toHaveCount(0);

      await writeFile(
        settings,
        original.replace(/allow_repos = \[[^\]]*\]/, 'allow_repos = ["alpha"]'),
      );
      const reread = projectsRead(page);
      await page.goto(`${root.url}projects`);
      await reread;
      await expect(storeRegion(page, "alpha")).toBeVisible();
      await expect(storeRegion(page, "beta")).toHaveCount(0);
      await expect(inventory(page).getByRole("link", { name: "Decide paired" })).toHaveCount(0);
    } finally {
      await writeFile(settings, original);
      await target.close();
    }
  });

  test("offers pair review and distinguishes session fallback", async ({ browser }) => {
    const target = await context(browser, { width: 1280, height: 800 });
    try {
      const page = await target.newPage();
      const read = projectsRead(page);
      await page.goto(`${root.url}projects`);
      await read;
      const review = inventory(page).getByRole("region", { name: "Review" });
      const paired = review.getByRole("listitem").filter({ hasText: "Decide paired" });
      await expect(paired).toContainText("beta");
      await expect(paired).toContainText("host-paired");
      await expect(paired).toContainText("holder-paired");
      await expect(review.getByRole("link", { name: "Decide denied" })).toHaveCount(0);
      await expect(
        inventory(page)
          .getByRole("list", { name: "Sources" })
          .getByRole("listitem")
          .filter({ hasText: "Work queue sessions" }),
      ).toContainText("Not configured");

      const sessions = inventory(page).getByRole("region", { name: "Sessions" });
      const workers = sessions.getByRole("listitem").filter({ hasText: "worker" });
      await expect(workers).toHaveCount(2);
      for (const store of ["alpha", "beta"]) {
        await expect(workers.filter({ hasText: store })).toContainText(
          "Beads assignee: liveness unavailable",
        );
      }

      await review.getByRole("link", { name: "Decide here" }).click();
      await expect(page).toHaveURL(/\/held\?path=/);
      await expect(page.getByRole("heading", { name: "Decide here", level: 1 })).toBeVisible();
      await page.goBack();
      await review.getByRole("link", { name: "Decide paired" }).click();
      await expect(page).toHaveURL(`${root.url}review`);
      await expect(page.getByRole("heading", { name: "Review", level: 1 })).toBeFocused();
    } finally {
      await target.close();
    }
  });

  test("keeps projects reachable under both mounts and at 320", async ({ browser }) => {
    test.setTimeout(budget(180_000));
    for (const mount of MOUNTS) {
      const touch = await context(browser, { width: 320, height: 800, touch: true });
      try {
        const page = await touch.newPage();
        await page.goto(mount.url());
        await page.getByRole("banner").getByRole("button", { name: "Toggle Sidebar" }).tap();
        const drawer = page.getByRole("dialog", { name: "Navigation" });
        const read = projectsRead(page);
        await drawer.getByRole("link", { name: "Projects", exact: true }).tap();
        await read;
        await expect(page).toHaveURL(`${new URL(mount.url()).origin}${mount.base}projects`);
        await expect(page.getByRole("heading", { name: "Projects", level: 1 })).toBeFocused();
        await expectDestinations(page, mount.base);
        await expectFits(page, 320, `touch at 320 under ${mount.base}`);
      } finally {
        await touch.close();
      }

      const keys = await context(browser, { width: 320, height: 800 });
      try {
        const page = await keys.newPage();
        await page.goto(mount.url());
        await page.getByRole("banner").getByRole("button", { name: "Toggle Sidebar" }).focus();
        await page.keyboard.press("Enter");
        const link = page
          .getByRole("dialog", { name: "Navigation" })
          .getByRole("link", { name: "Projects", exact: true });
        await link.focus();
        const read = projectsRead(page);
        await page.keyboard.press("Enter");
        await read;
        await expect(page.getByRole("heading", { name: "Projects", level: 1 })).toBeFocused();
        await expectDestinations(page, mount.base);

        const deep = await keys.newPage();
        const deepRead = projectsRead(deep);
        await deep.goto(`${mount.url()}projects`);
        await deepRead;
        await expectDestinations(deep, mount.base);
        const filter = inventory(deep).getByRole("searchbox", { name: "Filter projects" });
        await filter.fill("beta");
        await expect(storeRegion(deep, "beta")).toBeVisible();
        await expect(storeRegion(deep, "alpha")).toHaveCount(0);
        await expectFits(deep, 320, `a filtered deep link at 320 under ${mount.base}`);
        await filter.fill("");
        await expectFits(deep, 320, `a deep link at 320 under ${mount.base}`);
      } finally {
        await keys.close();
      }
    }

    const wide = await context(browser, { width: 1440, height: 900 });
    try {
      const page = await wide.newPage();
      const read = projectsRead(page);
      await page.goto(`${root.url}projects`);
      await read;
      await expect(page.getByRole("button", { name: "Pin sidebar" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      await expectDestinations(page, "/");
      await expectFits(page, 1440, "pinned at 1440");
    } finally {
      await wide.close();
    }
  });
});
