#!/usr/bin/env node
import { execFile, spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { homedir, hostname, tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const REPO = fileURLToPath(new URL("..", import.meta.url));
const OUT = join(REPO, "docs", "recording");
const PLUGIN = join(REPO, "plugins", "beads-ui");
const WEB_BIN = join(REPO, "apps", "web", "bin", "beads-ui-web.mjs");
const SESSION = "demo-session";
const COLS = 150;
const ROWS = 42;
const CELL_W = 8.43;
const CELL_H = 16;
const PAD = 10;
const ESC = String.fromCharCode(27);
const BEL = String.fromCharCode(7);
const PASSED_THROUGH = [
  "CLAUDE_CODE_USE_BEDROCK",
  "CLAUDE_CODE_USE_VERTEX",
  "AWS_REGION",
  "CLOUD_ML_REGION",
  "ANTHROPIC_VERTEX_PROJECT_ID",
];

const run = promisify(execFile);
const pause = (ms) => new Promise((done) => setTimeout(done, ms));

process.env.PLAYWRIGHT_BROWSERS_PATH ??= "0";
const { chromium } = createRequire(join(REPO, "apps", "web", "e2e", "package.json"))(
  "playwright-core",
);

function baseEnv(root) {
  return {
    PATH: process.env.PATH ?? "",
    LANG: "C.UTF-8",
    HOME: join(root, "home"),
    BD_ACTOR: SESSION,
    BD_NON_INTERACTIVE: "1",
    GIT_AUTHOR_NAME: "demo",
    GIT_AUTHOR_EMAIL: "demo@example.com",
    GIT_COMMITTER_NAME: "demo",
    GIT_COMMITTER_EMAIL: "demo@example.com",
  };
}

function day(offset) {
  return new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
}

async function makeStore(root) {
  const dir = join(root, "demo");
  await mkdir(dir, { recursive: true });
  await mkdir(join(root, "home"), { recursive: true });
  const env = baseEnv(root);
  const bd = async (...args) => (await run("bd", args, { cwd: dir, env })).stdout;
  await run("git", ["init", "-q", "-b", "main", "."], { cwd: dir, env });
  await bd("init", "--non-interactive", "--skip-hooks", "-p", "demo");
  const create = async (title, priority, type, owned = true) => {
    const args = ["create", title, "-p", String(priority), "-t", type, "--json"];
    if (owned) args.push("--assignee", SESSION);
    return JSON.parse(await bd(...args)).id;
  };
  const theme = await create("Add a dark theme to the settings page", 1, "feature");
  const picker = await create("Fix the date picker on narrow screens", 1, "bug");
  const notes = await create("Write the release notes for 1.4", 2, "task");
  const resizer = await create("Upgrade the image resizer library", 2, "chore");
  const cache = await create("Cache the search results page", 2, "feature");
  const rename = await create("Rename the export button", 3, "task");
  await create("Document the import format", 3, "task", false);
  await create("Add keyboard shortcuts to the editor", 2, "feature", false);
  const sprint = JSON.parse(
    await bd("create", "Sprint s1", "-t", "milestone", "--due", day(7), "--json"),
  ).id;
  await bd("update", sprint, `--metadata=${JSON.stringify({ "sprint.starts_at": day(-3) })}`);
  await bd("update", theme, "--status", "in_progress", "--add-label", "sprint:s1");
  await bd("update", picker, "--status", "in_progress", "--add-label", "sprint:s1");
  await bd("update", resizer, "--status", "blocked");
  await bd(
    "comments",
    "add",
    resizer,
    "Waiting on the upstream release that fixes the memory leak.",
  );
  await bd("close", rename);
  return { dir, notes, cache };
}

function cells(text) {
  const rows = [];
  let style = {};
  let row = [];
  let i = 0;
  const apply = (codes) => {
    for (let k = 0; k < codes.length; k++) {
      const c = codes[k];
      if (c === 0) style = {};
      else if (c === 1) style = { ...style, bold: true };
      else if (c === 2) style = { ...style, dim: true };
      else if (c === 3) style = { ...style, italic: true };
      else if (c === 4) style = { ...style, underline: true };
      else if (c === 7) style = { ...style, inverse: true };
      else if (c === 22) style = { ...style, bold: false, dim: false };
      else if (c === 23) style = { ...style, italic: false };
      else if (c === 24) style = { ...style, underline: false };
      else if (c === 27) style = { ...style, inverse: false };
      else if (c >= 30 && c <= 37) style = { ...style, fg: color(c - 30) };
      else if (c >= 90 && c <= 97) style = { ...style, fg: color(c - 82) };
      else if (c >= 40 && c <= 47) style = { ...style, bg: color(c - 40) };
      else if (c >= 100 && c <= 107) style = { ...style, bg: color(c - 92) };
      else if (c === 39) style = { ...style, fg: undefined };
      else if (c === 49) style = { ...style, bg: undefined };
      else if (c === 38 || c === 48) {
        const key = c === 38 ? "fg" : "bg";
        if (codes[k + 1] === 5) {
          style = { ...style, [key]: color(codes[k + 2]) };
          k += 2;
        } else if (codes[k + 1] === 2) {
          style = { ...style, [key]: `rgb(${codes[k + 2]},${codes[k + 3]},${codes[k + 4]})` };
          k += 4;
        }
      }
    }
  };
  const chars = [...text];
  while (i < chars.length) {
    const ch = chars[i];
    if (ch === "\n") {
      rows.push(row);
      row = [];
      i++;
    } else if (ch === ESC && chars[i + 1] === "[") {
      let j = i + 2;
      while (j < chars.length && !/[A-Za-z]/.test(chars[j])) j++;
      if (chars[j] === "m") {
        const body = chars.slice(i + 2, j).join("");
        apply(body === "" ? [0] : body.split(/[;:]/).map(Number));
      }
      i = j + 1;
    } else if (ch === ESC && chars[i + 1] === "]") {
      let j = i + 2;
      while (j < chars.length && chars[j] !== BEL && !(chars[j] === ESC && chars[j + 1] === "\\"))
        j++;
      i = chars[j] === BEL ? j + 1 : j + 2;
    } else {
      row.push({ ch, ...style });
      i++;
    }
  }
  if (row.length > 0) rows.push(row);
  return rows.slice(0, ROWS).map((r) => {
    const padded = r.slice(0, COLS);
    while (padded.length < COLS) padded.push({ ch: " " });
    return padded;
  });
}

const BASE = [
  "#1c1c1c",
  "#cd3131",
  "#0dbc79",
  "#e5e510",
  "#2472c8",
  "#bc3fbc",
  "#11a8cd",
  "#e5e5e5",
  "#666666",
  "#f14c4c",
  "#23d18b",
  "#f5f543",
  "#3b8eea",
  "#d670d6",
  "#29b8db",
  "#ffffff",
];

function color(n) {
  if (n < 16) return BASE[n];
  if (n < 232) {
    const steps = [0, 95, 135, 175, 215, 255];
    const i = n - 16;
    return `rgb(${steps[Math.floor(i / 36)]},${steps[Math.floor(i / 6) % 6]},${steps[i % 6]})`;
  }
  const g = 8 + (n - 232) * 10;
  return `rgb(${g},${g},${g})`;
}

const lineOf = (row) => row.map((c) => c.ch).join("");

function maskWelcome(rows, root) {
  const lines = rows.map(lineOf);
  const top = lines.slice(0, 16);
  let last = top.findLastIndex((line) => line.includes("permission-modes"));
  if (last < 0) last = top.findLastIndex((line) => line.includes(root));
  for (let r = 0; r <= last; r++) {
    const edge = lines[r].indexOf("│");
    const end = edge < 0 ? COLS : edge;
    for (let c = 0; c < end; c++) rows[r][c] = { ch: " " };
  }
  return rows;
}

function exposed(text, root) {
  const words = [root, homedir(), hostname(), userInfo().username].filter((w) => w.length > 2);
  return words.find((word) => text.includes(word));
}

function draw({ rows, cell, pad, fg, bg }) {
  const canvas = document.querySelector("canvas");
  const ctx = canvas.getContext("2d");
  ctx.globalAlpha = 1;
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.textBaseline = "top";
  rows.forEach((row, r) => {
    row.forEach((c, k) => {
      const x = pad + k * cell.w;
      const y = pad + r * cell.h;
      let front = c.fg ?? fg;
      let back = c.bg;
      if (c.inverse) [front, back] = [c.bg ?? bg, c.fg ?? fg];
      ctx.globalAlpha = 1;
      if (back) {
        ctx.fillStyle = back;
        ctx.fillRect(x, y, cell.w + 0.5, cell.h);
      }
      if (c.ch === " ") return;
      ctx.globalAlpha = c.dim ? 0.6 : 1;
      ctx.fillStyle = front;
      const font = `${c.italic ? "italic " : ""}${c.bold ? "bold " : ""}${cell.font}`;
      if (ctx.font !== font) ctx.font = font;
      ctx.fillText(c.ch, x, y + 1);
      if (c.underline) ctx.fillRect(x, y + cell.h - 2, cell.w, 1);
    });
  });
  return canvas.toDataURL("image/png");
}

async function terminal(root, browser) {
  const home = join(root, "home");
  const dir = join(root, "demo");
  const sock = join(root, "tmux.sock");
  await mkdir(join(home, ".claude"), { recursive: true });
  await writeFile(
    join(home, ".claude.json"),
    JSON.stringify({
      hasCompletedOnboarding: true,
      theme: "dark",
      projects: { [dir]: { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true } },
    }),
  );
  await writeFile(join(home, ".claude", "settings.json"), JSON.stringify({ tui: "fullscreen" }));
  const passed = PASSED_THROUGH.filter((name) => process.env[name]).map(
    (name) => `${name}=${process.env[name]}`,
  );
  const env = Object.entries({
    ...baseEnv(root),
    TERM: "xterm-256color",
    CLAUDE_CODE_TASK_LIST_ID: SESSION,
    DISABLE_TELEMETRY: "1",
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
  }).map(([k, v]) => `${k}=${v}`);
  const tmux = (...args) => run("tmux", ["-S", sock, ...args]);
  const size = ["-x", String(COLS), "-y", String(ROWS)];
  const command = ["env", "-i", ...env, ...passed, "claude", "--plugin-dir", PLUGIN];
  await tmux("-f", "/dev/null", "new-session", "-d", "-s", "demo", ...size, "-c", dir, ...command);
  await tmux("set-option", "-t", "demo", "status", "off");
  const capture = async () => (await tmux("capture-pane", "-e", "-p", "-t", "demo")).stdout;
  const frames = [];
  let sampling = false;
  let sampler;
  const screen = async () => cells(await capture());
  const plain = (row) => lineOf(row).replace(/\s/g, " ");
  const dump = async () => `; the screen:\n${(await screen()).map(plain).join("\n")}`;
  const shows = (text) => (rows) => rows.some((row) => plain(row).includes(text));
  const paneSide = (row) => row.slice(row.findIndex((c) => c.ch === "│") + 1);
  const focused = (text) => (rows) =>
    rows
      .map((row) => (row.some((c) => c.ch === "│") ? paneSide(row) : []))
      .some((side) => plain(side).includes(text) && side.some((c) => c.inverse));
  const waitFor = async (test, what, ms = 30_000) => {
    const start = Date.now();
    while (!test(await screen())) {
      if (Date.now() - start > ms)
        throw new Error(`the screen never showed ${what}${await dump()}`);
      await pause(250);
    }
  };
  try {
    await waitFor(shows("done last"), "the band's counts", 180_000);
    sampling = true;
    sampler = (async () => {
      while (sampling) {
        const text = await capture();
        if (frames.at(-1)?.text !== text) frames.push({ at: Date.now(), text });
        await pause(150);
      }
    })();
    const keys = async (hold, ...names) => {
      await tmux("send-keys", "-t", "demo", ...names);
      await pause(hold);
    };
    const type = async (text, hold) => {
      for (const ch of text) {
        await tmux("send-keys", "-t", "demo", "-l", ch);
        await pause(45);
      }
      await pause(hold);
    };
    const until = async (key, test, what, max = 16) => {
      for (let k = 0; k < max && !test(await screen()); k++) {
        const before = await capture();
        await keys(0, key);
        const pressed = Date.now();
        while ((await capture()) === before && Date.now() - pressed < 2000) await pause(100);
        await pause(250);
      }
      if (!test(await screen())) throw new Error(`${key} never reached ${what}${await dump()}`);
    };
    const prompt = (rows) => lineOf(rows.findLast((row) => lineOf(row).startsWith("❯")) ?? []);
    const comment = "Unblocked: the upstream release has shipped.";
    await pause(2500);
    await keys(700, "C-x", "Tab");
    await keys(0, "b");
    await waitFor(shows("[◉ P2"), "the blocked task's row");
    await pause(2500);
    await keys(3000, "e");
    await keys(0, "v");
    await waitFor(shows("[Tasks]  [Board]"), "the band's overview");
    await pause(4000);
    await keys(1500, "s");
    await keys(800, "Escape");
    await type("/bu", 500);
    const typedLine = prompt(await screen())
      .replace(/\s+/g, " ")
      .trim();
    if (typedLine !== "❯ /bu") throw new Error(`the prompt reads ${JSON.stringify(typedLine)}`);
    await keys(0, "Enter");
    await waitFor(shows("tasks: 2 in progress, 1 blocked"), "the pane's Tasks view");
    await pause(3000);
    await keys(400, "n");
    await keys(400, "Tab");
    await until("Down", focused("Upgrade the image resizer library"), "the blocked task");
    await pause(600);
    await keys(0, "m");
    await waitFor(shows("Status: blocked ▴"), "the open status list");
    await pause(1500);
    const inProgress = (rows) => focused(" in progress")(rows) || focused(" in_progress")(rows);
    await until("Up", inProgress, "in progress", 4);
    await pause(700);
    await keys(0, "Enter");
    await waitFor(shows("Status: in_progress"), "the new status");
    await waitFor(shows("0 blocked"), "the band's new counts");
    await pause(3000);
    await until("Tab", focused("Comment:"), "the Comment field");
    await pause(500);
    await type(comment, 400);
    const typed = await screen();
    if (!shows(`Comment: ${comment}`)(typed) || prompt(typed).includes("Unblocked")) {
      throw new Error("the comment is not in the pane's Comment field");
    }
    await keys(0, "Enter");
    await waitFor(shows("Comments (2)"), "the written comment", 60_000);
    await pause(3000);
    await keys(400, "Tab");
    await keys(0, "1");
    await waitFor(shows("in_progress 3"), "the Board");
    await pause(4500);
    await keys(3000, "Escape");
  } finally {
    sampling = false;
    await sampler;
    await tmux("kill-server").catch(() => undefined);
  }
  return renderTerminal(root, browser, frames);
}

async function renderTerminal(root, browser, frames) {
  const dir = join(root, "frames");
  await mkdir(dir, { recursive: true });
  const width = Math.ceil(COLS * CELL_W + 2 * PAD + 1) & ~1;
  const height = (ROWS * CELL_H + 2 * PAD) & ~1;
  const page = await browser.newPage();
  await page.setContent(`<canvas width="${width}" height="${height}"></canvas>`);
  const cell = { w: CELL_W, h: CELL_H, font: `14px "DejaVu Sans Mono", monospace` };
  const list = [];
  for (let n = 0; n < frames.length; n++) {
    const rows = maskWelcome(cells(frames[n].text), root);
    const leak = exposed(rows.map(lineOf).join("\n"), root);
    if (leak !== undefined) throw new Error(`terminal frame ${n} shows a private value`);
    const file = join(dir, `${String(n).padStart(4, "0")}.png`);
    const url = await page.evaluate(draw, { rows, cell, pad: PAD, fg: "#d4d4d4", bg: "#1c1c1c" });
    await writeFile(file, Buffer.from(url.slice(url.indexOf(",") + 1), "base64"));
    if (n % 25 === 0) console.log(`terminal frame ${n + 1} of ${frames.length}`);
    const next = frames[n + 1]?.at ?? frames[n].at + 1000;
    list.push(`file '${file}'`, `duration ${((next - frames[n].at) / 1000).toFixed(3)}`);
  }
  list.push(list.at(-2));
  await page.close();
  const listFile = join(dir, "list.txt");
  await writeFile(listFile, `${list.join("\n")}\n`);
  const out = join(OUT, "beads-ui-terminal.webm");
  await encode(["-f", "concat", "-safe", "0", "-i", listFile], out, 10);
  return out;
}

async function encode(input, out, fps) {
  await run("ffmpeg", [
    "-y",
    "-loglevel",
    "error",
    ...input,
    "-vf",
    `fps=${fps},format=yuv420p`,
    "-c:v",
    "libvpx-vp9",
    "-b:v",
    "0",
    "-crf",
    "42",
    "-deadline",
    "good",
    "-cpu-used",
    "4",
    "-row-mt",
    "1",
    "-an",
    out,
  ]);
}

function freePort() {
  return new Promise((done, fail) => {
    const server = createServer();
    server.once("error", fail);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => done(port));
    });
  });
}

async function serveWeb(root, dir) {
  const config = join(root, "web", "config");
  const port = await freePort();
  await mkdir(join(config, "beads-ui"), { recursive: true });
  await mkdir(join(root, "web", "home"), { recursive: true });
  const toml = [
    "[hosts]",
    'allow_repos = ["demo"]',
    "",
    "[auth]",
    'hosts = ["127.0.0.1", "localhost"]',
    `origins = ["http://127.0.0.1:${port}"]`,
    'dispatch_identities = ["owner@example.com"]',
    'receiver_token = "state:receiver-tokens.json"',
    'mcp_token = "state:mcp-token"',
    'configured_user = "demo-user"',
    'signing_key = "state:dispatch-signing-key"',
    `signing_key_id = "demo-${day(0).replaceAll("-", "")}"`,
    'trusted_keys = "state:trusted-dispatch-keys.json"',
    "",
  ].join("\n");
  await writeFile(join(config, "beads-ui", "beads-ui.toml"), toml);
  const child = spawn(process.execPath, [WEB_BIN, "--port", String(port)], {
    cwd: dir,
    env: {
      ...baseEnv(root),
      HOME: join(root, "web", "home"),
      XDG_CONFIG_HOME: config,
      XDG_STATE_HOME: join(root, "web", "state"),
    },
    stdio: ["ignore", "pipe", "pipe"],
    detached: true,
  });
  let output = "";
  const url = await new Promise((done, fail) => {
    const late = setTimeout(
      () => fail(new Error(`the web server did not start: ${output}`)),
      180_000,
    );
    const read = (chunk) => {
      output += chunk;
      const found = /at (http:\/\/127\.0\.0\.1:\d+\/)/.exec(output);
      if (found) {
        clearTimeout(late);
        done(found[1]);
      }
    };
    child.stdout.on("data", read);
    child.stderr.on("data", read);
    child.once("exit", (code) => fail(new Error(`the web server exited ${code}: ${output}`)));
  });
  const stop = () =>
    new Promise((done) => {
      if (child.exitCode !== null || child.signalCode !== null) return done();
      child.once("exit", () => done());
      process.kill(-child.pid, "SIGTERM");
    });
  return { url, stop };
}

const CURSOR = `addEventListener("DOMContentLoaded", () => {
  const dot = document.createElement("div");
  dot.style.cssText = "position:fixed;z-index:2147483647;pointer-events:none;width:14px;height:14px;margin:-7px 0 0 -7px;border-radius:50%;background:rgba(255,200,0,.75);box-shadow:0 0 0 2px rgba(0,0,0,.5);left:-20px;top:-20px";
  document.body.appendChild(dot);
  addEventListener("mousemove", (e) => { dot.style.left = e.clientX + "px"; dot.style.top = e.clientY + "px"; }, true);
  addEventListener("dragover", (e) => { dot.style.left = e.clientX + "px"; dot.style.top = e.clientY + "px"; }, true);
});`;

async function web(root, browser, store) {
  const server = await serveWeb(root, store.dir);
  const videos = join(root, "video");
  const size = { width: 1280, height: 800 };
  let video;
  let start;
  try {
    const context = await browser.newContext({
      viewport: size,
      recordVideo: { dir: videos, size },
    });
    const opened = Date.now();
    await context.addInitScript(CURSOR);
    const page = await context.newPage();
    const center = async (locator) => {
      await locator.scrollIntoViewIfNeeded();
      const box = await locator.boundingBox();
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    const point = async (locator, hold = 350) => {
      const { x, y } = await center(locator);
      await page.mouse.move(x, y, { steps: 18 });
      await pause(hold);
      return { x, y };
    };
    const click = async (locator, hold) => {
      const { x, y } = await point(locator);
      await page.mouse.click(x, y);
      await pause(hold);
    };
    const card = (id) => page.locator(`li.bu-card[data-card-id="${id}"]`);
    const column = (status) => page.locator(`section.bu-column[data-status="${status}"]`);
    const views = page.getByRole("navigation", { name: "Views" });
    await page.goto(server.url);
    await card(store.notes).waitFor();
    start = (Date.now() - opened) / 1000;
    await page.mouse.move(640, 400);
    await pause(2500);
    await point(card(store.notes));
    const moved = page.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        new URL(r.url()).pathname.endsWith(`/${store.notes}/status`),
    );
    await card(store.notes).dragTo(column("in_progress"), { steps: 30 });
    if ((await moved).status() !== 200) throw new Error("the Board's move was not written");
    const loaded = async (hold) => {
      await pause(300);
      await page.getByText("Reading the store").waitFor({ state: "hidden", timeout: 120_000 });
      await pause(hold);
    };
    const open = async (name, hold) => {
      await click(views.getByRole("link", { name, exact: true }), 0);
      await loaded(hold);
    };
    await pause(2500);
    await open("Sprints", 2000);
    await click(card(store.cache).getByRole("button", { name: `Move to, ${store.cache}` }), 1200);
    await click(page.getByRole("menuitem", { name: "Sprint s1" }), 0);
    await card(store.cache).waitFor({ state: "detached", timeout: 60_000 });
    await pause(2000);
    const picker = page.getByRole("navigation", { name: "Sprints" });
    await click(picker.locator('[data-sprint="sprint:s1"]'), 0);
    await card(store.cache).waitFor({ timeout: 60_000 });
    await loaded(3000);
    await open("Roadmap", 3500);
    await open("Analytics", 4500);
    const leak = exposed(await page.content(), root);
    if (leak !== undefined) throw new Error("the web app shows a private value");
    video = page.video();
    await context.close();
  } finally {
    await server.stop();
  }
  const out = join(OUT, "beads-ui-web.webm");
  await encode(["-ss", Math.max(0, start - 0.2).toFixed(2), "-i", await video.path()], out, 15);
  return out;
}

async function stopRefresher(root) {
  const lease = join(root, "home", ".local", "state", "beads-ui", "lease.json");
  const pid = JSON.parse(await readFile(lease, "utf8").catch(() => "{}")).pid;
  if (typeof pid !== "number") return;
  const cmdline = await readFile(`/proc/${pid}/cmdline`, "utf8").catch(() => "");
  if (cmdline.includes("refresher.mjs") && cmdline.includes(root)) process.kill(pid, "SIGTERM");
}

async function main() {
  const root = await mkdtemp(join(tmpdir(), "beads-ui-demo-"));
  await mkdir(OUT, { recursive: true });
  const browser = await chromium.launch();
  try {
    const store = await makeStore(root);
    try {
      console.log(await terminal(root, browser));
    } finally {
      await stopRefresher(root);
    }
    console.log(await web(root, browser, store));
  } finally {
    await browser.close();
    await rm(root, { recursive: true, force: true });
  }
}

await main();
