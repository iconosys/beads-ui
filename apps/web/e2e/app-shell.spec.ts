import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import type { Browser, BrowserContext, Locator, Page } from "@playwright/test";
import { repoStore, type StoreHost, storeHost } from "../test/host-stores.ts";
import { budget } from "./budget.ts";
import { expect, type Served, serve, test } from "./fixtures.ts";

interface Size {
  width: number;
  height: number;
}

const WIDE: readonly Size[] = [
  { width: 1470, height: 956 },
  { width: 1280, height: 800 },
];
const NARROW: readonly (Size & { touch?: boolean })[] = [
  { width: 735, height: 800 },
  { width: 390, height: 844, touch: true },
  { width: 320, height: 800 },
];
const COARSE_WIDE = { width: 1280, height: 800, touch: true };

const BASE_UI_ANIMATIONS_OFF = "BASE_UI_ANIMATIONS_DISABLED";
const REPOSITORY = "shell-store";
const OTHER_REPOSITORY = "other-store";
const SHARED_TITLE = "Shared title card";
const COOKIE = "sidebar_state";
const OPEN_WIDTH = 200;
const RAIL_WIDTH = 64;

let host: StoreHost;
let root: Served;
let mounted: Served;
let issueId: string;
let otherOnlyId: string;

test.beforeAll(async () => {
  test.setTimeout(budget(240_000));
  host = await storeHost();
  const store = await repoStore(join(host.root, REPOSITORY), { prefix: "shell" });
  const other = await repoStore(join(host.root, OTHER_REPOSITORY), { prefix: "other" });
  issueId = await store.create("A card on the board");
  await store.create(SHARED_TITLE);
  await other.create(SHARED_TITLE);
  otherOnlyId = await other.create("Only in the other store");
  await host.inventory([{ prefix: "other", dir: other.dir }]);
  const options = { allowRepos: [REPOSITORY, OTHER_REPOSITORY], env: { HOME: host.home } };
  root = await serve(store.dir, join(host.root, "config-root"), options);
  mounted = await serve(store.dir, join(host.root, "config-mounted"), {
    ...options,
    extra: '[web]\nbase_path = "/beads"\n',
  });
});

test.afterAll(async () => {
  await root?.stop();
  await mounted?.stop();
  await host?.remove();
});

const rootUrl = () => root.url;
const mountedUrl = () => new URL("/beads/", mounted.url).href;

async function context(
  browser: Browser,
  size: Size & { touch?: boolean },
  init?: () => void,
): Promise<BrowserContext> {
  const created = await browser.newContext({
    viewport: { width: size.width, height: size.height },
    hasTouch: size.touch === true,
    isMobile: size.touch === true,
  });
  await created.addInitScript((flag) => {
    Object.assign(globalThis, { [flag]: true });
  }, BASE_UI_ANIMATIONS_OFF);
  if (init !== undefined) await created.addInitScript(init);
  return created;
}

async function open(target: BrowserContext, url = rootUrl()): Promise<Page> {
  const page = await target.newPage();
  await page.goto(url);
  await expect(board(page)).toBeVisible();
  return page;
}

const board = (page: Page) => page.getByRole("region", { name: "Board columns" });
const views = (page: Page) => page.getByRole("navigation", { name: "Views" });
const toggle = (page: Page) =>
  page.getByRole("banner").getByRole("button", { name: "Toggle Sidebar" });
const pin = (page: Page) => page.getByRole("button", { name: "Pin sidebar" });
const viewLink = (page: Page, name: string) => views(page).getByRole("link", { name, exact: true });

async function boxOf(locator: Locator) {
  const box = await locator.boundingBox();
  if (box === null) throw new Error("no box");
  return box;
}

const navWidth = async (page: Page) => (await boxOf(views(page))).width;

async function expectPanel(page: Page, state: "open" | "rail", message?: string) {
  await expect
    .poll(() => navWidth(page), { message: message ?? `the sidebar is ${state}` })
    [state === "open" ? "toBeGreaterThan" : "toBeLessThan"](
      state === "open" ? OPEN_WIDTH : RAIL_WIDTH,
    );
}

async function geometry(page: Page) {
  const box = await boxOf(board(page));
  const scroll = await board(page).evaluate((element) => ({
    left: element.scrollLeft,
    top: element.scrollTop,
    page: window.scrollY,
  }));
  return { x: box.x, y: box.y, width: box.width, height: box.height, ...scroll };
}

async function toRail(page: Page) {
  if ((await pin(page).count()) === 0 || !(await pin(page).isVisible())) {
    await toggle(page).click();
  }
  if ((await pin(page).getAttribute("aria-pressed")) === "true") await pin(page).click();
  await page.mouse.move(900, 500);
  await expectPanel(page, "rail");
}

async function pinValue(target: BrowserContext, path: string) {
  return (await target.cookies()).filter(
    (cookie) => cookie.name === COOKIE && cookie.path === path,
  );
}

async function focusInside(dialog: Locator) {
  return dialog.evaluate((element) => element.contains(document.activeElement));
}

test.describe("the sidebar at wide widths with a fine pointer", () => {
  test.skip(({ isMobile }) => isMobile, "each test sets its own device");

  for (const size of WIDE) {
    test(`exposes named rail items with matching tooltips at ${size.width}`, async ({
      browser,
    }) => {
      const target = await context(browser, size);
      try {
        const page = await open(target);
        await toRail(page);
        for (const name of ["Board", "Backlog", "Review"]) {
          await expect(viewLink(page, name)).toHaveAccessibleName(name);
        }
        await toggle(page).focus();
        const backlog = viewLink(page, "Backlog");
        for (let step = 0; step < 20; step += 1) {
          await page.keyboard.press("Shift+Tab");
          if (await backlog.evaluate((element) => element === document.activeElement)) break;
        }
        await expect(viewLink(page, "Backlog")).toBeFocused();
        await expect(page.getByRole("tooltip")).toHaveText("Backlog");
        await expectPanel(page, "rail", "keyboard focus on the rail leaves it collapsed");
        await expect(pin(page), "expanded-only controls leave the rail's tab order").toBeHidden();
      } finally {
        await target.close();
      }
    });

    test(`previews without changing board geometry at ${size.width}`, async ({ browser }) => {
      const target = await context(browser, size);
      try {
        const page = await open(target);
        await toRail(page);
        const before = await geometry(page);
        await viewLink(page, "Backlog").hover();
        await expectPanel(page, "open", "hovering the rail previews the panel");
        await expect(toggle(page)).toHaveAttribute("aria-expanded", "true");
        expect(await geometry(page), "the preview overlays the board").toEqual(before);
        await page.mouse.move(900, 500);
        await expectPanel(page, "rail", "leaving the sidebar collapses the preview");
        expect(await geometry(page)).toEqual(before);
        await expect(toggle(page)).toHaveAttribute("aria-expanded", "false");
      } finally {
        await target.close();
      }
    });

    test(`dismisses hover with Escape and waits for re-entry at ${size.width}`, async ({
      browser,
    }) => {
      const target = await context(browser, size);
      try {
        const page = await open(target);
        await toRail(page);
        const link = await boxOf(viewLink(page, "Backlog"));
        await page.mouse.move(link.x + 10, link.y + link.height / 2);
        await expectPanel(page, "open");
        await page.keyboard.press("Escape");
        await expectPanel(page, "rail", "Escape closes the preview");
        await page.mouse.move(link.x + 16, link.y + link.height / 2 + 4, { steps: 4 });
        await page.waitForTimeout(300);
        await expectPanel(page, "rail", "moving inside the rail does not reopen it");
        await page.mouse.move(900, 500);
        await page.mouse.move(link.x + 10, link.y + link.height / 2, { steps: 4 });
        await expectPanel(page, "open", "re-entering the rail opens it again");
      } finally {
        await target.close();
      }
    });

    test(`keeps focus or pointer inside a preview at ${size.width}`, async ({ browser }) => {
      const target = await context(browser, size);
      try {
        const page = await open(target);
        await toRail(page);
        const link = await boxOf(viewLink(page, "Backlog"));
        const y = link.y + link.height / 2;
        await page.mouse.move(link.x + 10, y);
        await expectPanel(page, "open");
        await page.mouse.move(link.x + 200, y, { steps: 8 });
        await page.waitForTimeout(300);
        await expectPanel(page, "open", "travelling from rail to panel keeps the preview");

        await viewLink(page, "Backlog").focus();
        await page.keyboard.press("Tab");
        await expect(viewLink(page, "Sprints")).toBeFocused();
        await page.mouse.move(900, 500);
        await page.waitForTimeout(300);
        await expectPanel(page, "open", "focus inside keeps the preview after the pointer leaves");

        await page.keyboard.press("Escape");
        await expectPanel(page, "rail");
        await expect(toggle(page), "Escape returns focus to the toggle").toBeFocused();

        await toggle(page).click();
        await expectPanel(page, "open", "the toggle opens the panel explicitly");
        await expect(toggle(page)).toHaveAttribute("aria-expanded", "true");
        const controls = await toggle(page).getAttribute("aria-controls");
        expect(controls).toBeTruthy();
        await viewLink(page, "Roadmap").focus();
        for (let step = 0; step < 20; step += 1) {
          await page.keyboard.press("Tab");
          if (!(await views(page).evaluate((nav) => nav.contains(document.activeElement)))) break;
        }
        await expectPanel(page, "rail", "the panel yields once focus leaves it");
      } finally {
        await target.close();
      }
    });
  }

  test("scopes pin persistence and restores it after drawer mode", async ({ browser }) => {
    const target = await context(browser, WIDE[1] as Size);
    try {
      const page = await open(target);
      await expect(pin(page)).toHaveAttribute("aria-pressed", "true");
      const pinned = await boxOf(board(page));
      expect(pinned.x, "the pin reserves the panel's width").toBeGreaterThanOrEqual(250);

      await pin(page).click();
      await expect(pin(page)).toHaveAttribute("aria-pressed", "false");
      await page.mouse.move(900, 500);
      await expectPanel(page, "rail");
      await expect
        .poll(async () => (await boxOf(board(page))).x, { message: "unpinning releases the space" })
        .toBeLessThan(60);
      expect(await pinValue(target, "/")).toHaveLength(1);
      const stored = (await pinValue(target, "/"))[0]?.value;

      await viewLink(page, "Board").hover();
      await expectPanel(page, "open");
      await page.mouse.move(900, 500);
      await expectPanel(page, "rail");
      expect((await pinValue(target, "/"))[0]?.value, "a preview leaves the pin alone").toBe(
        stored,
      );

      await page.reload();
      await expect(board(page)).toBeVisible();
      await page.mouse.move(900, 500);
      await expectPanel(page, "rail", "the unpinned preference survives a reload");

      const beads = await open(target, mountedUrl());
      await expectPanel(beads, "open", "the /beads mount ignores the root mount's preference");
      await expect(pin(beads)).toHaveAttribute("aria-pressed", "true");
      await pin(beads).click();
      await pin(beads).click();
      expect(await pinValue(target, "/beads/"), "the /beads mount scopes its cookie").toHaveLength(
        1,
      );
      await beads.close();

      await toggle(page).click();
      await pin(page).click();
      await expect(pin(page)).toHaveAttribute("aria-pressed", "true");
      await page.setViewportSize({ width: 735, height: 800 });
      await expect(views(page), "the drawer replaces the rail").toHaveCount(0);
      await expect
        .poll(async () => (await boxOf(board(page))).x, { message: "the drawer takes no width" })
        .toBeLessThan(30);
      await page.setViewportSize({ width: 1280, height: 800 });
      await expect(pin(page)).toHaveAttribute("aria-pressed", "true");
      await expect
        .poll(async () => (await boxOf(board(page))).x, { message: "the pin returns" })
        .toBeGreaterThanOrEqual(250);
    } finally {
      await target.close();
    }
  });

  test("preserves bold in the composer", async ({ browser }) => {
    const target = await context(browser, WIDE[1] as Size);
    try {
      const page = await target.newPage();
      await page.goto(
        new URL(`issues/${encodeURIComponent(issueId)}?store=${REPOSITORY}`, rootUrl()).href,
      );
      await page.getByRole("button", { name: "Write a prompt" }).click();
      const editor = page.getByRole("textbox", { name: "Prompt text" });
      await editor.click();
      const before = await navWidth(page);
      await page.keyboard.type("bold words");
      await page.keyboard.press("ControlOrMeta+a");
      await page.keyboard.press("ControlOrMeta+b");
      await expect
        .poll(() => editor.evaluate((element) => element.innerHTML), {
          message: "Ctrl/Cmd+B applies bold in the composer",
        })
        .toContain("<strong");
      expect(await navWidth(page), "the sidebar keeps its state").toBe(before);
    } finally {
      await target.close();
    }
  });

  test("works when preference storage is unavailable", async ({ browser }) => {
    const target = await context(browser, WIDE[1] as Size, () => {
      Object.defineProperty(Document.prototype, "cookie", {
        configurable: true,
        get() {
          throw new DOMException("cookies are blocked", "SecurityError");
        },
        set() {
          throw new DOMException("cookies are blocked", "SecurityError");
        },
      });
    });
    try {
      const errors: string[] = [];
      const page = await target.newPage();
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(rootUrl());
      await expect(board(page)).toBeVisible();
      await expect(pin(page)).toHaveAttribute("aria-pressed", "true");
      await pin(page).click();
      await expect(pin(page)).toHaveAttribute("aria-pressed", "false");
      await page.mouse.move(900, 500);
      await expectPanel(page, "rail", "unpinning works without storage");
      await toggle(page).click();
      await pin(page).click();
      await page.mouse.move(900, 500);
      await expectPanel(page, "open", "pinning works without storage");
      expect(errors).toEqual([]);
    } finally {
      await target.close();
    }
  });
});

test.describe("the navigation drawer", () => {
  test.skip(({ isMobile }) => isMobile, "each test sets its own device");

  for (const size of [...NARROW, COARSE_WIDE]) {
    const name = `${size.width}${size.touch === true ? " with a coarse pointer" : ""}`;
    test(`traps focus in the Sheet and returns it on dismissal at ${name}`, async ({ browser }) => {
      const target = await context(browser, size);
      try {
        const page = await open(target);
        await expect(views(page), "no rail takes board width").toHaveCount(0);
        expect((await boxOf(board(page))).x).toBeLessThan(30);
        await expect(toggle(page)).toHaveAttribute("aria-expanded", "false");

        await toggle(page).click();
        const drawer = page.getByRole("dialog", { name: "Navigation" });
        await expect(drawer).toBeVisible();
        await expect(
          page.getByRole("button", { name: "Toggle Sidebar", includeHidden: true }),
          "the toggle, hidden behind the modal, reports the drawer open",
        ).toHaveAttribute("aria-expanded", "true");
        expect((await boxOf(drawer)).width).toBeLessThanOrEqual(Math.min(256, size.width) + 1);
        for (let step = 0; step < 14; step += 1) {
          await page.keyboard.press("Tab");
          await expect
            .poll(() => focusInside(drawer), {
              timeout: budget(2_000),
              message: `Tab ${step + 1} stays in the drawer`,
            })
            .toBe(true);
        }
        for (let step = 0; step < 14; step += 1) {
          await page.keyboard.press("Shift+Tab");
          await expect
            .poll(() => focusInside(drawer), {
              timeout: budget(2_000),
              message: `Shift+Tab ${step + 1} stays in the drawer`,
            })
            .toBe(true);
        }
        await page.keyboard.press("Escape");
        await expect(drawer).toBeHidden();
        await expect(toggle(page), "Escape returns focus to the toggle").toBeFocused();

        await toggle(page).click();
        await drawer.getByRole("button", { name: "Close" }).click();
        await expect(drawer).toBeHidden();
        await expect(toggle(page), "Close returns focus to the toggle").toBeFocused();

        await toggle(page).click();
        await drawer.getByRole("combobox", { name: "Store" }).selectOption(REPOSITORY);
        await expect(page).toHaveURL(new RegExp(`/\\?store=${REPOSITORY}$`));
        await drawer.getByRole("link", { name: "Roadmap", exact: true }).click();
        await expect(drawer).toBeHidden();
        await expect(page).toHaveURL(new RegExp(`/roadmap\\?store=${REPOSITORY}$`));
        await expect(
          page.getByRole("heading", { level: 1, name: /Roadmap/ }),
          "navigating focuses the destination heading",
        ).toBeFocused();
      } finally {
        await target.close();
      }
    });
  }
});

const DESTINATIONS = [
  "Backlog",
  "Sprints",
  "Roadmap",
  "Analytics",
  "Review",
  "Queue",
  "Sessions",
  "Board",
] as const;

const destination = (page: Page, name: string) =>
  page.getByRole("heading", { level: 1, name, exact: true });

async function expectDestination(page: Page, name: string, how: string) {
  await expect(destination(page, name), `${how} to ${name} focuses its heading`).toBeFocused();
  await expect(page.getByRole("main", { name, exact: true }), `main is named ${name}`).toHaveCount(
    1,
  );
}

test.describe("destination headings", () => {
  test.skip(({ isMobile }) => isMobile, "each test sets its own device");

  for (const size of [...NARROW, COARSE_WIDE]) {
    const name = `${size.width}${size.touch === true ? " with a coarse pointer" : ""}`;
    test(`moves focus to the destination heading after drawer navigation at ${name}`, async ({
      browser,
    }) => {
      const target = await context(browser, size);
      try {
        const page = await open(target);
        const drawer = page.getByRole("dialog", { name: "Navigation" });
        for (const view of DESTINATIONS) {
          await toggle(page).click();
          await drawer.getByRole("link", { name: view, exact: true }).click();
          await expect(drawer).toBeHidden();
          await expectDestination(page, view, "drawer navigation");
        }
      } finally {
        await target.close();
      }
    });
  }

  for (const size of WIDE) {
    test(`moves focus to the destination heading after sidebar navigation at ${size.width}`, async ({
      browser,
    }) => {
      const target = await context(browser, size);
      try {
        const page = await open(target);
        for (const view of DESTINATIONS) {
          await viewLink(page, view).click();
          await expectDestination(page, view, "a pinned sidebar link");
        }
        await viewLink(page, "Queue").focus();
        await page.keyboard.press("Enter");
        await expectDestination(page, "Queue", "a keyboard-activated link");

        await toRail(page);
        await toggle(page).click();
        await expectPanel(page, "open");
        await viewLink(page, "Analytics").click();
        await expectDestination(page, "Analytics", "an explicitly opened panel");
        await expectPanel(page, "rail", "the explicit panel yields to the destination");
      } finally {
        await target.close();
      }
    });
  }

  test("keeps the detail title as the heading of an issue", async ({ browser }) => {
    const target = await context(browser, WIDE[1] as Size);
    try {
      const page = await target.newPage();
      await page.goto(
        new URL(`issues/${encodeURIComponent(issueId)}?store=${REPOSITORY}`, rootUrl()).href,
      );
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("A card on the board");
    } finally {
      await target.close();
    }
  });
});

async function settled(overlay: Locator) {
  await expect(overlay).toBeVisible();
  await expect
    .poll(() => overlay.evaluate((element) => getComputedStyle(element).opacity), {
      message: "the overlay has finished fading in",
    })
    .toBe("1");
}

const SCREEN_READER_MATRIX: readonly (Size & { touch?: boolean })[] = [...WIDE, ...NARROW];

test.describe("the shell for assistive technology", () => {
  test.skip(({ isMobile }) => isMobile, "each test sets its own device");

  test("names every shell landmark and control for assistive technology", async ({ browser }) => {
    test.setTimeout(budget(240_000));
    for (const size of SCREEN_READER_MATRIX) {
      const at = `at ${size.width}`;
      const target = await context(browser, size);
      try {
        const page = await open(target);
        await loaded(page);
        await expect(page.getByRole("banner"), `one banner ${at}`).toHaveCount(1);
        await expect(page.getByRole("main"), `one main ${at}`).toHaveCount(1);
        await expect(
          page.getByRole("main"),
          `main names its destination ${at}`,
        ).toHaveAccessibleName("Board");

        const opener = toggle(page);
        await expect(opener, `the toggle reports its state ${at}`).toHaveAttribute(
          "aria-expanded",
          /^(true|false)$/,
        );
        const controlled = await opener.getAttribute("aria-controls");
        expect(controlled, `the toggle names what it controls ${at}`).toBeTruthy();

        const wide = size.width >= 1024;
        if (wide) {
          await expect(views(page), `the sidebar is a named navigation ${at}`).toBeVisible();
          await expect(pin(page), `the pin reports its state ${at}`).toHaveAttribute(
            "aria-pressed",
            "true",
          );
          expect(
            await page.evaluate((id) => document.getElementById(id ?? "") !== null, controlled),
            `the toggle controls the sidebar ${at}`,
          ).toBe(true);
        } else {
          await opener.click();
          const drawer = page.getByRole("dialog", { name: "Navigation" });
          await expect(drawer).toBeVisible();
          await expect(drawer, `the drawer is modal ${at}`).toHaveAttribute("aria-modal", "true");
          await expect(drawer.getByRole("navigation", { name: "Views" })).toBeVisible();
          expect(
            await drawer.evaluate((element, id) => element.id === id, controlled),
            `the toggle controls the drawer ${at}`,
          ).toBe(true);
          await page.keyboard.press("Escape");
          await expect(drawer).toBeHidden();
          await expect(opener).toBeFocused();
        }

        const bar = page.getByRole("banner");
        await expect(bar.getByRole("button", { name: /^Search/ })).toHaveAttribute(
          "aria-keyshortcuts",
          /Control\+K/,
        );
        const account = bar.getByRole("button", { name: "Account", exact: true });
        await expect(account, `Account opens a menu ${at}`).toHaveAttribute(
          "aria-haspopup",
          "menu",
        );
        await account.click();
        await expect(account).toHaveAttribute("aria-expanded", "true");
        const accountMenu = page.getByRole("menu", { name: "Account" });
        await expect(accountMenu.getByRole("menuitem", { name: "Appearance" })).toHaveAttribute(
          "aria-haspopup",
          "menu",
        );
        await expect(accountMenu.getByRole("menuitem", { name: "Help" })).toHaveAttribute(
          "aria-haspopup",
          "menu",
        );
        await page.keyboard.press("Escape");
        await expect(accountMenu).toBeHidden();
        await expect(account, `closing Account returns focus ${at}`).toBeFocused();

        const more = bar.getByRole("button", { name: "More", exact: true });
        if (await more.isVisible()) {
          await expect(more).toHaveAttribute("aria-haspopup", "menu");
          await more.click();
          const moreMenu = page.getByRole("menu", { name: "More" });
          await expect(moreMenu.getByRole("menuitem", { name: "Refresh" })).toBeVisible();
          await page.keyboard.press("Escape");
          await expect(moreMenu).toBeHidden();
          await expect(more, `closing More returns focus ${at}`).toBeFocused();
        } else {
          await expect(bar.getByRole("button", { name: "Refresh", exact: true })).toBeVisible();
        }
      } finally {
        await target.close();
      }
    }
  });

  for (const size of [
    { width: 1440, height: 900 },
    { width: 390, height: 844, touch: true },
  ]) {
    test(`passes an axe scan of the shell at ${size.width}`, async ({ browser }) => {
      const target = await context(browser, size);
      try {
        const page = await open(target);
        await loaded(page);
        const scan = async (state: string, skip: string[] = []) => {
          const result = await new AxeBuilder({ page })
            .disableRules(skip)
            .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"])
            .analyze();
          expect(
            result.violations.map((violation) => ({
              id: violation.id,
              targets: violation.nodes.map((node) => node.target.join(" ")),
            })),
            `axe finds nothing ${state} at ${size.width}`,
          ).toEqual([]);
        };
        await scan("with the shell at rest");
        if (size.width < 1024) {
          await toggle(page).click();
          await settled(page.getByRole("dialog", { name: "Navigation" }));
          await scan("with the drawer open");
        } else {
          await page.getByRole("banner").getByRole("button", { name: "Account" }).click();
          await settled(page.getByRole("menu", { name: "Account" }));
          await scan("with the Account menu open", ["region"]);
        }
      } finally {
        await target.close();
      }
    });
  }
});

const MOUNTS = [
  { base: "/", url: rootUrl },
  { base: "/beads/", url: mountedUrl },
];
const MATRIX: readonly (Size & { touch?: boolean })[] = [...WIDE, ...NARROW];
const FORCED_WIDTH = 200;

const palette = (page: Page) => page.getByRole("dialog", { name: "Command palette" });
const searchButton = (page: Page) =>
  page.getByRole("banner").getByRole("button", { name: /^Search/ });

async function loaded(page: Page) {
  await expect(page.getByRole("link", { name: "A card on the board" })).toBeVisible();
}

test.describe("navigation and search", () => {
  test.skip(({ isMobile }) => isMobile, "each test sets its own device");

  test("keeps existing links, filters and shortcuts under both mount paths", async ({
    browser,
  }) => {
    test.setTimeout(budget(180_000));
    for (const mount of MOUNTS) {
      const target = await context(browser, WIDE[1] as Size);
      try {
        const page = await open(target, mount.url());
        const at = (path: string) => `${new URL(mount.url()).origin}${mount.base}${path}`;
        const nav = views(page);
        await expect(
          nav.getByRole("group", { name: "Project views" }).getByRole("link"),
        ).toHaveText(["Board", "Backlog", "Sprints", "Roadmap", "Analytics"]);
        await expect(
          nav.getByRole("group", { name: "Work coordination" }).getByRole("link"),
        ).toHaveText(["Review", "Queue", "Sessions"]);
        await expect(viewLink(page, "Board")).toHaveAttribute("aria-current", "page");
        await expect(
          page.getByRole("banner").getByRole("combobox", { name: "Store" }),
          "the store switcher leaves the top bar",
        ).toHaveCount(0);

        const store = nav.getByRole("combobox", { name: "Store" });
        await store.selectOption(OTHER_REPOSITORY);
        await expect(page).toHaveURL(at(`?store=${OTHER_REPOSITORY}`));
        await expect(viewLink(page, "Board")).toHaveAttribute("aria-current", "page");
        await expect(viewLink(page, "Backlog")).toHaveAttribute(
          "href",
          `${mount.base}backlog?store=${OTHER_REPOSITORY}`,
        );
        await viewLink(page, "Backlog").click();
        await expect(page).toHaveURL(at(`backlog?store=${OTHER_REPOSITORY}`));
        await expect(viewLink(page, "Backlog")).toHaveAttribute("aria-current", "page");
        await expect(viewLink(page, "Board")).not.toHaveAttribute("aria-current");

        const [opened] = await Promise.all([
          target.waitForEvent("page"),
          viewLink(page, "Queue").click({ modifiers: ["ControlOrMeta"] }),
        ]);
        await expect(opened).toHaveURL(at(`queue?store=${OTHER_REPOSITORY}`));
        await opened.close();
        await expect(page, "a modified click leaves this page where it is").toHaveURL(
          at(`backlog?store=${OTHER_REPOSITORY}`),
        );

        await page.goBack();
        await expect(page).toHaveURL(at(`?store=${OTHER_REPOSITORY}`));
        await expect(viewLink(page, "Board")).toHaveAttribute("aria-current", "page");
        await expect(store).toHaveValue(OTHER_REPOSITORY);
        await page.goForward();
        await expect(page).toHaveURL(at(`backlog?store=${OTHER_REPOSITORY}`));
        await expect(viewLink(page, "Backlog")).toHaveAttribute("aria-current", "page");

        await page.goto(at(`queue?store=${OTHER_REPOSITORY}&blocked=1`));
        await expect(viewLink(page, "Queue")).toHaveAttribute("aria-current", "page");
        await expect(page.getByRole("checkbox", { name: "Blocked only" })).toBeChecked();
        await expect(store).toHaveValue(OTHER_REPOSITORY);
        await store.selectOption("");
        await expect(page).toHaveURL(at("queue"));
        await expect(viewLink(page, "Queue")).toHaveAttribute("aria-current", "page");

        await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
        await page.keyboard.press("ControlOrMeta+k");
        await expect(palette(page)).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(palette(page)).toBeHidden();
        const before = await navWidth(page);
        await page.keyboard.press("ControlOrMeta+b");
        await expect
          .poll(() => navWidth(page), { message: "Ctrl/Cmd+B collapses" })
          .toBeLessThan(before);
        await page.keyboard.press("ControlOrMeta+b");
        await expect.poll(() => navWidth(page), { message: "Ctrl/Cmd+B expands" }).toBe(before);
      } finally {
        await target.close();
      }
    }
  });

  test("searches loaded issues and views across store scope", async ({ browser }) => {
    const target = await context(browser, WIDE[1] as Size);
    try {
      const page = await open(target);
      await loaded(page);
      const dialog = palette(page);
      const field = dialog.getByRole("combobox");
      const options = dialog.getByRole("option");
      await expect(searchButton(page)).toHaveAttribute("aria-keyshortcuts", /Control\+K/);
      await searchButton(page).click();
      await expect(dialog).toBeVisible();
      await expect(dialog.getByText(/all 2 stores/), "search states its scope").toBeVisible();

      await field.fill("shared title");
      await expect(options).toHaveCount(2);
      await expect(options.filter({ hasText: REPOSITORY })).toHaveCount(1);
      await expect(options.filter({ hasText: OTHER_REPOSITORY })).toHaveCount(1);

      await field.fill("backlog");
      await expect(dialog.getByRole("option", { name: /^Go to Backlog/ })).toBeVisible();

      await field.fill(OTHER_REPOSITORY);
      await expect(
        dialog.getByRole("option", { name: new RegExp(`^Switch to ${OTHER_REPOSITORY}`) }),
      ).toBeVisible();

      await field.fill("zz no such thing");
      await expect(options).toHaveCount(0);
      await expect(dialog.getByRole("status")).toHaveText(
        /No match for .*zz no such thing.* all 2 stores/,
      );
      await field.fill("only in the other");
      await expect(options).toHaveCount(1);
      await expect(options).toContainText(OTHER_REPOSITORY);
      await page.keyboard.press("Enter");
      await expect(dialog).toBeHidden();
      await expect(page).toHaveURL(
        new RegExp(`/issues/${otherOnlyId}\\?store=${OTHER_REPOSITORY}$`),
      );

      await page.goto(`${rootUrl()}?store=${REPOSITORY}`);
      await loaded(page);
      await searchButton(page).focus();
      await page.keyboard.press("s");
      await expect(dialog, "typing on Search opens it").toBeVisible();
      await expect(field).toHaveValue("s");
      await field.fill("shared title");
      await expect(options).toHaveCount(1);
      await expect(options).toContainText(REPOSITORY);
      await expect(dialog.getByText(new RegExp(`loaded from ${REPOSITORY}`))).toBeVisible();
      await field.fill("only in the other");
      await expect(options).toHaveCount(0);
      await expect(dialog.getByRole("status")).toContainText(REPOSITORY);
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();

      await page.keyboard.press("ControlOrMeta+k");
      await expect(dialog).toBeVisible();
      await expect(field, "Ctrl/Cmd+K opens an empty search").toHaveValue("");
    } finally {
      await target.close();
    }
  });

  test("exposes account and overflow actions as menuitems", async ({ browser }) => {
    test.setTimeout(budget(240_000));
    for (const size of MATRIX) {
      const target = await context(browser, size);
      try {
        const page = await open(target);
        await loaded(page);
        const bar = page.getByRole("banner");
        await bar.getByRole("button", { name: "Account" }).click();
        const account = page.getByRole("menu", { name: "Account" });
        await expect(account.getByText(/tailnet/), "Account states the access").toBeVisible();
        await expect(account.getByRole("menuitem", { name: "Appearance" })).toBeVisible();
        await account.getByRole("menuitem", { name: "Help" }).click();
        await expect(page.getByRole("menuitem", { name: "Usage guide" })).toHaveAttribute(
          "href",
          /^https:\/\//,
        );
        await page.getByRole("menuitem", { name: /^Search and commands/ }).click();
        await expect(palette(page), `Help opens search at ${size.width}`).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(palette(page)).toBeHidden();

        const refresh = bar.getByRole("button", { name: "Refresh" });
        const more = bar.getByRole("button", { name: "More" });
        await expect
          .poll(async () => (await refresh.isVisible()) || (await more.isVisible()))
          .toBe(true);
        const reread = page.waitForResponse((response) =>
          new URL(response.url()).pathname.endsWith("/api/board"),
        );
        if (await refresh.isVisible()) {
          await refresh.click();
        } else {
          await more.click();
          await page.getByRole("menuitem", { name: "Refresh" }).click();
        }
        expect((await reread).ok(), `Refresh re-reads at ${size.width}`).toBe(true);
      } finally {
        await target.close();
      }
    }

    const target = await context(browser, WIDE[1] as Size);
    try {
      const page = await open(target);
      await loaded(page);
      const bar = page.getByRole("banner");
      const refresh = bar.getByRole("button", { name: "Refresh" });
      const more = bar.getByRole("button", { name: "More" });
      await expect(more, "nothing overflows at 1280").toHaveCount(0);
      await refresh.focus();
      await page.setViewportSize({ width: FORCED_WIDTH, height: 800 });
      await expect(refresh, "Refresh leaves the bar when it no longer fits").toHaveCount(0);
      await expect(more, "focus moves to More with the action").toBeFocused();
      await more.click();
      await expect(page.getByRole("menuitem", { name: "Refresh" })).toBeVisible();
      await page.keyboard.press("Escape");
      await page.setViewportSize({ width: 1280, height: 800 });
      await expect(refresh, "Refresh returns inline once it fits").toBeVisible();
      await expect(more).toHaveCount(0);
    } finally {
      await target.close();
    }
  });
});
