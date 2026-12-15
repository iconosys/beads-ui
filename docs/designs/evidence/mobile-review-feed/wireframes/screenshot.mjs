import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const [pwDir, wfDir, outDir] = process.argv.slice(2).map((p) => path.resolve(p));
const { chromium } = createRequire(path.join(pwDir, 'package.json'))('playwright');
const screens = ['feed', 'decision', 'blocker', 'settings'];
const widths = [390, 1280];
const browser = await chromium.launch({ headless: true });
for (const width of widths) {
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  for (const name of screens) {
    await page.goto(pathToFileURL(path.join(wfDir, `${name}.html`)).href);
    await page.screenshot({ path: path.join(outDir, `${name}-${width}.png`), fullPage: true });
  }
  await page.close();
}
await browser.close();
