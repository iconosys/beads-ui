import { spawn } from "node:child_process";
import { once } from "node:events";
import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { ADMIN_USAGE, issueReceiverToken } from "./admin-cli.ts";
import { type ConfigEnv, DEFAULT_PORT, readWebConfig } from "./config.ts";
import { memberBasePath } from "./declaration.ts";
import { dependencyDrift } from "./dependencies.ts";
import { DEPLOYMENT_USAGE, deploymentMain, gitHead } from "./deployment.ts";
import { StartRefused, startServer, webHost } from "./server.ts";

const APP_DIR = join(dirname(fileURLToPath(import.meta.url)), "..");
const REPO_DIR = join(APP_DIR, "..", "..");
export const CLIENT_DIR = join(APP_DIR, "dist", "client");
const VITE_CLI = join(
  dirname(createRequire(import.meta.url).resolve("vite/package.json")),
  "bin",
  "vite.js",
);

/** What the client bundle is built from; a newer file than the bundle rebuilds it at start. */
const CLIENT_SOURCES = [
  join(APP_DIR, "client"),
  join(APP_DIR, "src"),
  join(APP_DIR, "vite.config.ts"),
  join(APP_DIR, "server", "declaration.ts"),
  join(APP_DIR, "webapp.toml"),
  join(APP_DIR, "icons"),
  join(REPO_DIR, "packages", "web-ui", "src"),
  join(REPO_DIR, "plugins", "beads-ui", "core", "src"),
];

const USAGE = `usage: beads-ui-web [--port <n>] [--open]
${ADMIN_USAGE}
${DEPLOYMENT_USAGE}

Serves the beads-ui web app on http://127.0.0.1:<port>/ (default ${DEFAULT_PORT}, or
[web] port in beads-ui.toml) for every Beads store on this host whose repository
is on [hosts] allow_repos: the host's store inventory and the current directory's.
The [auth] and [hosts] tables of your own
beads-ui.toml must be set (the web app design, Configuration).
  --port <n>  the port; 0 picks a free one
  --open      open the Board in this host's browser`;

async function newestMtime(path: string): Promise<number> {
  const info = await stat(path).catch(() => undefined);
  if (info === undefined) return 0;
  if (!info.isDirectory()) return info.mtimeMs;
  let newest = info.mtimeMs;
  for (const entry of await readdir(path, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const file = await stat(join(entry.parentPath, entry.name)).catch(() => undefined);
    if (file !== undefined && file.mtimeMs > newest) newest = file.mtimeMs;
  }
  return newest;
}

/** Builds the client when it is missing or older than its sources, so one command serves it. */
async function ensureClient(buildId: string | undefined): Promise<void> {
  const built = await newestMtime(join(CLIENT_DIR, "index.html"));
  const sources = Math.max(...(await Promise.all(CLIENT_SOURCES.map(newestMtime))));
  const stamp = join(APP_DIR, "dist", "client-build");
  const previous = await readFile(stamp, "utf8").catch(() => undefined);
  if (built !== 0 && built >= sources && (buildId === undefined || previous === buildId)) return;
  process.stderr.write("beads-ui web: building the client...\n");
  const child = spawn(
    process.execPath,
    [VITE_CLI, "build", "--config", join(APP_DIR, "vite.config.ts"), "--logLevel", "warn"],
    { cwd: APP_DIR, stdio: ["ignore", 2, 2] },
  );
  const [code, signal] = await once(child, "exit");
  if (code !== 0) throw new Error(`the client build exited with ${signal ?? code}`);
  await writeFile(stamp, buildId ?? "");
}

function openBrowser(url: string): void {
  const command = process.platform === "darwin" ? "open" : "xdg-open";
  const child = spawn(command, [url], { detached: true, stdio: "ignore" });
  child.on("error", () => process.stderr.write(`beads-ui web: could not run ${command}\n`));
  child.unref();
}

function parsePort(text: string | undefined): number | undefined {
  if (text === undefined) return undefined;
  const port = Number(text);
  if (!/^\d+$/.test(text) || port > 65_535) {
    throw new StartRefused(`--port takes a whole number from 0 to 65535, not ${text}`);
  }
  return port;
}

export async function main(argv: readonly string[]): Promise<number> {
  const configEnv: ConfigEnv = {
    xdgConfigHome: process.env.XDG_CONFIG_HOME,
    xdgStateHome: process.env.XDG_STATE_HOME,
    home: process.env.HOME,
  };
  const command = argv[0];
  if (command === "issue-receiver-token") return issueReceiverToken(argv.slice(1), configEnv);
  if (command === "install-service") {
    process.stderr.write(
      "beads-ui web: install-service is retired; deploy the tailnet-app-kit host binding\n",
    );
    return 2;
  }
  if (command === "update" || command === "doctor") {
    return deploymentMain(command, argv.slice(1), configEnv, process.cwd(), REPO_DIR);
  }
  let values: { port?: string | undefined; open?: boolean | undefined; help?: boolean | undefined };
  try {
    ({ values } = parseArgs({
      args: [...argv],
      options: {
        port: { type: "string" },
        open: { type: "boolean" },
        help: { type: "boolean", short: "h" },
      },
    }));
  } catch (error) {
    process.stderr.write(`${(error as Error).message}\n${USAGE}\n`);
    return 2;
  }
  if (values.help === true) {
    process.stdout.write(`${USAGE}\n`);
    return 0;
  }
  const repoRoot = process.cwd();
  try {
    const config = await readWebConfig(repoRoot, configEnv);
    webHost(config.host);
    for (const problem of config.problems) process.stderr.write(`beads-ui.toml: ${problem}\n`);
    const port =
      parsePort(values.port ?? process.env.TAILNET_APP_PORT) ?? config.port ?? DEFAULT_PORT;
    const drift = await dependencyDrift(REPO_DIR);
    if (drift.length > 0) {
      const shown =
        drift.slice(0, 5).join(", ") + (drift.length > 5 ? `, +${drift.length - 5} more` : "");
      throw new StartRefused(
        `node_modules does not match package-lock.json (${shown}): run npm ci in ${REPO_DIR}, then start again`,
      );
    }
    const candidate = process.send !== undefined && process.env.BEADS_UI_WEB_CANDIDATE === "1";
    if (candidate && (port !== 0 || !configEnv.xdgStateHome)) {
      throw new StartRefused(
        "candidate startup requires a free port and an isolated state directory",
      );
    }
    const revision = await gitHead(REPO_DIR).catch(() => undefined);
    await ensureClient(revision);
    const running = await startServer({
      repoRoot,
      port,
      clientDir: CLIENT_DIR,
      configEnv,
      candidate,
      ...(revision === undefined ? {} : { build: revision }),
    });
    const stores = running.stores.length === 0 ? "no store open" : running.stores.join(", ");
    const basePath = process.env.TAILNET_APP_PORT ? memberBasePath : (config.basePath ?? "/");
    const at = new URL(basePath.slice(1), running.url).href;
    process.stdout.write(`beads-ui web: ${stores} at ${at}\n`);
    if (running.storeClosed !== undefined) {
      process.stderr.write(`beads-ui web: ${running.storeClosed}\n`);
    }
    for (const notice of running.dispatchNotices) {
      process.stderr.write(`beads-ui web: ${notice}\n`);
    }
    for (const problem of running.dispatchProblems) {
      process.stderr.write(`beads-ui web: ${problem}\n`);
    }
    if (values.open === true) {
      openBrowser(at);
    }
    const stop = () => {
      running.close().finally(() => process.exit(0));
    };
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
    if (candidate) {
      process.once("disconnect", stop);
      process.send?.(running.url);
    }
    return -1;
  } catch (error) {
    if (error instanceof StartRefused) {
      process.stderr.write(`beads-ui web: ${error.message}\n`);
      return 1;
    }
    throw error;
  }
}
