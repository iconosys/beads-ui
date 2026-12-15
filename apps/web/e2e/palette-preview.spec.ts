import { join } from "node:path";
import type { Page } from "@playwright/test";
import { expect, test, unbudgeted } from "./fixtures.ts";
import { navLink, showViews } from "./harness/journeys.ts";

const schemes = ["light", "dark"] as const;

const paletteChoice = (page: Page, name: string) =>
  page.getByRole("menuitemradio", { name, exact: true });

async function openAppearance(page: Page) {
  await page.getByRole("banner").getByRole("button", { name: "Account" }).click();
  await page.getByRole("menuitem", { name: "Appearance", exact: true }).press("Enter");
}

test("should keep the current palette by default and remember a chosen preview across pages", async ({
  page,
  unopened: app,
}) => {
  await app.store.create("Appearance sample");
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(app.url);
  const root = page.locator("html");
  await expect(page.getByRole("link", { name: "Appearance sample" })).toBeVisible();
  await expect(root).not.toHaveAttribute("data-palette");
  if (process.env.BEADS_UI_PALETTE_CAPTURES !== undefined) {
    for (const colorScheme of schemes) {
      await page.emulateMedia({ colorScheme });
      showContrast("current", colorScheme, await measureContrast(page));
    }
  }
  await openAppearance(page);
  await expect(paletteChoice(page, "Current")).toHaveAttribute("aria-checked", "true");
  await paletteChoice(page, "Linen").press("Enter");
  await expect(root).toHaveAttribute("data-palette", "linen");
  await showViews(page);
  await navLink("Review")(page).click();
  await expect(page).toHaveURL(/\/review$/);
  await expect(root).toHaveAttribute("data-palette", "linen");
  await page.reload();
  await expect(root).toHaveAttribute("data-palette", "linen");
  await page.goto(app.url);
  await expect(page.getByRole("link", { name: "Appearance sample" })).toBeVisible();
  await page.setViewportSize({ width: 320, height: 820 });
  await openAppearance(page);
  await expect(paletteChoice(page, "Linen")).toHaveAttribute("aria-checked", "true");
  await paletteChoice(page, "Current").press("Enter");
  await expect(root).not.toHaveAttribute("data-palette");
  await page.reload();
  await expect(root).not.toHaveAttribute("data-palette");
});

previewTest(
  "should render Harbor with readable colors on Board and Review in light and dark",
  "Harbor",
  "harbor",
);
previewTest(
  "should render Linen with readable colors on Board and Review in light and dark",
  "Linen",
  "linen",
);

function previewTest(title: string, name: string, id: string) {
  test(title, async ({ fth, isMobile, page }) => {
    test.skip(isMobile, "The same theme tokens apply on both layouts");
    await page.setViewportSize({ width: 1680, height: 960 });
    const app = await unbudgeted(() => fth.boot());
    await unbudgeted(() => fth.seed("typical"));
    await page.goto(app.url.href);
    await page.getByRole("button", { name: "Toggle Sidebar" }).click();
    await openAppearance(page);
    await paletteChoice(page, name).click();
    await expect(page.locator("html")).toHaveAttribute("data-palette", id);
    const capture = process.env.BEADS_UI_PALETTE_CAPTURES;

    for (const colorScheme of schemes) {
      await page.emulateMedia({ colorScheme });
      await page.goto(app.url.href);
      await expect(page.getByRole("link", { name: /Write the release notes/ })).toBeVisible();
      const colors = await measureContrast(page);
      for (const { pair, ratio, minimum } of colors) {
        expect(ratio, `${id} ${colorScheme} ${pair}`).toBeGreaterThanOrEqual(minimum);
      }
      if (capture !== undefined) {
        showContrast(id, colorScheme, colors);
        await page.screenshot({
          path: join(capture, `${id}-${colorScheme}-board.png`),
          animations: "disabled",
        });
      }

      await page.goto(new URL("review", app.url).href);
      const decision = page.getByRole("radiogroup", { name: /How an answer is recorded/ });
      await expect(decision).toBeVisible();
      await expect(
        decision.getByRole("radio", { name: /recommended/, checked: true }),
      ).toBeVisible();
      await expect(
        page
          .getByRole("region", { name: "Answer", exact: true })
          .getByText(/Recommended:/)
          .first(),
      ).toBeVisible();
      await page.getByText("Full context", { exact: true }).click();
      await expect(page.getByText("The options follow.", { exact: true })).toBeVisible();
      if (capture !== undefined) {
        await page.screenshot({
          path: join(capture, `${id}-${colorScheme}-review.png`),
          animations: "disabled",
        });
      }
    }
  });
}

function showContrast(
  palette: string,
  scheme: string,
  colors: Awaited<ReturnType<typeof measureContrast>>,
) {
  const lowest = (threshold: number) =>
    Math.min(...colors.filter(({ minimum }) => minimum === threshold).map(({ ratio }) => ratio));
  console.log(
    `${palette} ${scheme}: text ${lowest(4.5).toFixed(2)}, focus ${lowest(3).toFixed(2)}`,
  );
}

function measureContrast(page: Page) {
  return page.evaluate(() => {
    const context = document.createElement("canvas").getContext("2d");
    if (context === null) throw new Error("Cannot measure color contrast");
    const sample = document.createElement("span");
    document.body.append(sample);
    const linear = (byte: number) => {
      const channel = byte / 255;
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    };
    const luminance = (token: string) => {
      sample.style.color = `var(--bu-${token})`;
      context.fillStyle = getComputedStyle(sample).color;
      context.fillRect(0, 0, 1, 1);
      const rgba = context.getImageData(0, 0, 1, 1).data;
      return (
        0.2126 * linear(rgba[0] ?? 0) +
        0.7152 * linear(rgba[1] ?? 0) +
        0.0722 * linear(rgba[2] ?? 0)
      );
    };
    const text = [
      "text-default",
      "text-dim",
      "control",
      "accent",
      "success",
      "warning",
      "error",
      "conflict",
      "priority-p0",
      "priority-p1",
      "priority-p2",
      "priority-p3",
      "priority-p4",
      "status-active",
      "status-wip",
      "status-frozen",
      "status-done",
    ];
    const surfaces = ["page", "surface-card", "surface-header", "surface-hover"];
    const results = surfaces.flatMap((surface) => {
      const background = luminance(surface);
      return [...text, "surface-focus"].map((token) => {
        const foreground = luminance(token);
        return {
          pair: `${token} on ${surface}`,
          ratio:
            (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05),
          minimum: token === "surface-focus" ? 3 : 4.5,
        };
      });
    });
    sample.remove();
    return results;
  });
}
