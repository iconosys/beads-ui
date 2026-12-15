import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { card, column, expect, test } from "./fixtures.ts";

/** A page on another origin of 127.0.0.1 (same site, other port): what a hostile local page is. */
async function hostilePage(html: string): Promise<{ url: string; close(): Promise<void> }> {
  const server: Server = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(html);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/`,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

test("should open the Board and write from the same origin without a cookie", async ({
  page,
  served,
}) => {
  const id = await served.store.create("Available on the Board");
  const reply = await page.goto(served.url);
  expect(reply?.status()).toBe(200);
  await expect(card(page, id)).toBeVisible();
  const status = await page.evaluate(async (issue) => {
    const response = await fetch(`/api/issues/${issue}/priority`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-beads-ui": "1" },
      body: JSON.stringify({ priority: 0, shown: "open" }),
    });
    return response.status;
  }, id);
  expect(status).toBe(200);
  expect((await served.store.show(id)).priority).toBe(0);
  expect(await page.context().cookies()).toEqual([]);
});

test.describe("the event stream", () => {
  test("should open the event stream without cookies or URL credentials", async ({
    page,
    served,
  }) => {
    await page.goto(served.url);
    await expect(column(page, "open")).toBeVisible();
    const opened = await page.evaluate(
      () =>
        new Promise<string>((resolve) => {
          const events = new EventSource("/api/events");
          events.addEventListener("ready", () => {
            events.close();
            resolve(events.url);
          });
          events.onerror = () => resolve("error");
        }),
    );
    expect(new URL(opened).search).toBe("");
  });
});

test.describe("cross-site writes", () => {
  test("should refuse a form post and a fetch from another origin, and write nothing", async ({
    page,
    served,
  }) => {
    const id = await served.store.create("Not moved by a hostile page");
    await page.goto(served.url);
    await expect(column(page, "open")).toBeVisible();
    const target = `${served.url}api/issues/${id}/status`;
    const hostile = await hostilePage(`<!doctype html>
<form id="f" method="POST" action="${target}" enctype="text/plain">
  <input name='{"to":"closed","shown":"open","x":"' value='"}'>
</form>
<script>
  window.fetched = fetch(${JSON.stringify(target)}, {
    method: "POST",
    credentials: "include",
    headers: { "content-type": "application/json", "x-beads-ui": "1" },
    body: JSON.stringify({ to: "closed", shown: "open" }),
  }).then((r) => r.status, () => "blocked");
</script>`);
    try {
      await page.goto(hostile.url);
      expect(
        await page.evaluate(() => (window as unknown as { fetched: Promise<unknown> }).fetched),
      ).toBe("blocked");
      const posted = page.waitForResponse((response) => response.url() === target);
      await page.evaluate(() => (document.getElementById("f") as HTMLFormElement).submit());
      expect((await posted).status()).toBe(403);
      expect((await served.store.show(id)).status).toBe("open");
    } finally {
      await hostile.close();
    }
  });
});
