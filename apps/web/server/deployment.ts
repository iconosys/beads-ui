import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { appendFile, mkdir, mkdtemp, rm, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs, promisify } from "node:util";
import {
  type ConfigEnv,
  DEFAULT_PORT,
  isLoopback,
  LOOPBACK,
  readWebConfig,
  serverStateDir,
  type WebConfig,
} from "./config.ts";
import { HEALTH_PATH } from "./portal.ts";
import { probe, UNIT_NAME } from "./service.ts";

export const DEPLOYMENT_USAGE = `       beads-ui-web update [--port <n>]
       beads-ui-web doctor [--port <n>]

  update                prove and serve the latest origin/main from a clean main checkout
  doctor                verify the systemd service, listener, build and tailnet exposure`;

const exec = promisify(execFile);
const WEB_BIN = "apps/web/bin/beads-ui-web.mjs";
const IO_TIMEOUT_MS = 30_000;
const INSTALL_TIMEOUT_MS = 180_000;
const MAX_HEALTH_SECONDS = 120;

async function command(
  cwd: string,
  file: string,
  args: string[],
  timeout = IO_TIMEOUT_MS,
): Promise<string> {
  try {
    return (
      await exec(file, args, {
        cwd,
        timeout,
        encoding: "utf8",
        env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
      })
    ).stdout.trim();
  } catch (error) {
    const { code, killed } = error as { code?: string | number; killed?: boolean };
    throw Object.assign(
      new Error(`${file} ${args[0]} failed (${killed ? "timeout" : (code ?? "unknown error")})`),
      { code },
    );
  }
}

const git = (cwd: string, ...args: string[]) => command(cwd, "git", args);
const validRevision = (value: string | null): value is string =>
  value !== null && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value);

async function gitRevision(cwd: string, ref: string): Promise<string> {
  const revision = await git(cwd, "rev-parse", "--verify", ref);
  if (!validRevision(revision)) throw new Error("Git did not return a commit revision");
  return revision;
}

export const gitHead = (cwd: string) => gitRevision(cwd, "HEAD");

function healthUrl(host: string, port: number): string {
  const address = isLoopback(host) ? host : LOOPBACK;
  return `http://${address.includes(":") ? `[${address}]` : address}:${port}${HEALTH_PATH}`;
}

type Status = Record<string, unknown>;

function record(value: unknown): Status {
  if (value === undefined || value === null) return {};
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new Error("unrecognized Tailscale status");
  }
  return value as Status;
}

function loopbackProxy(value: unknown, port: number): boolean {
  if (typeof value !== "string") return false;
  const url = URL.parse(value);
  return (
    url !== null &&
    ["http:", "https:"].includes(url.protocol) &&
    isLoopback(url.hostname.replace(/^\[|\]$/g, "")) &&
    Number(url.port || (url.protocol === "http:" ? 80 : 443)) === port
  );
}

function tailscaleRoutes(text: string, port: number) {
  const status = record(JSON.parse(text));
  const settings = [status, ...Object.values(record(status.Foreground)).map(record)];
  const funnelKeys = new Set(
    settings.flatMap((config) =>
      Object.entries(record(config.AllowFunnel))
        .filter(([, enabled]) => {
          if (typeof enabled !== "boolean") throw new Error("unrecognized Tailscale Funnel status");
          return enabled;
        })
        .map(([endpoint]) => endpoint),
    ),
  );
  const serve = [];
  const publicRoutes = [];
  for (const config of settings) {
    for (const [endpoint, web] of Object.entries(record(config.Web))) {
      for (const [path, handler] of Object.entries(record(record(web).Handlers))) {
        const beadsMount = path.replace(/\/$/, "") === "/beads";
        const beadsUpstream = loopbackProxy(record(handler).Proxy, port);
        if (beadsMount && beadsUpstream) serve.push(endpoint);
        if ((beadsMount || beadsUpstream) && funnelKeys.has(endpoint)) publicRoutes.push(endpoint);
      }
    }
    for (const [tcpPort, handler] of Object.entries(record(config.TCP))) {
      if (
        [...funnelKeys].some((endpoint) => endpoint.endsWith(`:${tcpPort}`)) &&
        loopbackProxy(`http://${record(handler).TCPForward}`, port)
      ) {
        publicRoutes.push(tcpPort);
      }
    }
  }
  return { serve, publicRoutes, funnelKeys };
}

type Skip = { skip: string };
const SKIP_SERVE: Skip = { skip: "[web] tailscale_serve = false" };
const SKIP_ABSENT: Skip = { skip: "[web] tailscale_serve = false and no tailscale binary" };

async function doctor(
  cwd: string,
  port: number,
  host: string,
  tailscaleServe: boolean,
  expected = gitHead(cwd),
  health = probe(healthUrl(host, port), 2, 0.2),
): Promise<number> {
  const checks: [string, () => Promise<string | boolean | Skip>][] = [
    [
      "service active",
      async () =>
        (await command(cwd, "systemctl", ["--user", "is-active", UNIT_NAME])) === "active",
    ],
    [
      "listener loopback only",
      async () => {
        await health.catch(() => undefined);
        const output = await command(cwd, "ss", ["-H", "-ltn", `sport = :${port}`]);
        if (output === "") return `no listener on port ${port}`;
        const listeners = output.split("\n").map((line) => line.split(/\s+/)[3]);
        return listeners.every((address) => {
          const hostname = address?.slice(0, address.lastIndexOf(":")).replace(/^\[|\]$/g, "");
          return hostname !== undefined && isLoopback(hostname);
        });
      },
    ],
    [
      "served build equals HEAD",
      async () => {
        const [revision, served] = await Promise.all([expected, health]);
        if (!served.ok) return `HEAD ${revision}, served unhealthy`;
        const actual = validRevision(served.build) ? served.build : "unknown";
        return actual === revision || `HEAD ${revision}, served ${actual}`;
      },
    ],
  ];
  const rows = await Promise.all(
    checks.map(async ([label, check]) => {
      try {
        return [label, await check()] as const;
      } catch (error) {
        return [label, (error as Error).message] as const;
      }
    }),
  );
  try {
    const [serve, funnel] = await Promise.all(
      ["serve", "funnel"].map(async (mode) =>
        tailscaleRoutes(await command(cwd, "tailscale", [mode, "status", "--json"]), port),
      ),
    );
    if (serve === undefined || funnel === undefined) throw new Error("missing Tailscale status");
    const publicMount =
      serve.publicRoutes.length > 0 ||
      funnel.publicRoutes.length > 0 ||
      serve.serve.some((endpoint) => funnel.funnelKeys.has(endpoint));
    rows.push(
      [
        "Tailscale Serve /beads tailnet only",
        tailscaleServe ? serve.serve.length > 0 && !publicMount : SKIP_SERVE,
      ],
      ["Tailscale Funnel /beads off", !publicMount || "Funnel is enabled for beads"],
    );
  } catch (error) {
    const absent = !tailscaleServe && (error as { code?: unknown }).code === "ENOENT";
    const message =
      error instanceof SyntaxError ? "invalid Tailscale status JSON" : (error as Error).message;
    rows.push(
      ["Tailscale Serve /beads tailnet only", absent ? SKIP_SERVE : message],
      ["Tailscale Funnel /beads off", absent ? SKIP_ABSENT : message],
    );
  }
  for (const [label, result] of rows) {
    const verdict = result === true ? "PASS" : typeof result === "object" ? "SKIP" : "FAIL";
    const detail =
      typeof result === "boolean" ? "" : `: ${typeof result === "object" ? result.skip : result}`;
    process.stdout.write(`${verdict} ${label}${detail}\n`);
  }
  return rows.every(([, result]) => result === true || typeof result === "object") ? 0 : 1;
}

async function proveCandidate(cwd: string, revision: string, config: WebConfig): Promise<void> {
  const scratch = await mkdtemp(join(tmpdir(), "beads-ui-web-update-"));
  const checkout = join(scratch, "candidate");
  const state = join(scratch, "state");
  try {
    await git(cwd, "worktree", "add", "--detach", checkout, revision);
    try {
      await command(checkout, "npm", ["ci"], INSTALL_TIMEOUT_MS);
      await mkdir(state);
      const child = spawn(process.execPath, [join(checkout, WEB_BIN), "--port", "0"], {
        cwd,
        env: {
          ...process.env,
          XDG_STATE_HOME: state,
          TAILNET_APP_STATE_DIR: join(state, "kit"),
          BEADS_UI_WEB_CANDIDATE: "1",
        },
        stdio: ["ignore", "ignore", "ignore", "ipc"],
      });
      const closed = new Promise<void>((resolve) => child.once("close", () => resolve()));
      const timeout = Math.min(config.serviceProbeTimeoutSeconds, MAX_HEALTH_SECONDS);
      try {
        const [address] = await Promise.race([
          once(child, "message", { signal: AbortSignal.timeout(timeout * 1000) }).catch((error) => {
            if (error.name === "AbortError") {
              throw new Error(`candidate did not listen within ${timeout} seconds`);
            }
            throw error;
          }),
          closed.then(() => {
            throw new Error("candidate exited before it listened");
          }),
        ]);
        const url = typeof address === "string" ? URL.parse(address) : null;
        if (
          url === null ||
          url.protocol !== "http:" ||
          url.port === "" ||
          !isLoopback(url.hostname.replace(/^\[|\]$/g, ""))
        ) {
          throw new Error("candidate did not report a free loopback port");
        }
        const health = await probe(
          new URL(HEALTH_PATH, url).href,
          timeout,
          config.serviceProbeIntervalSeconds,
        );
        if (!health.ok || health.build !== revision) {
          throw new Error("candidate failed /healthz or reported the wrong revision");
        }
      } finally {
        child.kill("SIGKILL");
        await closed;
      }
    } finally {
      await git(cwd, "worktree", "remove", checkout);
    }
  } finally {
    await rm(state, { recursive: true }).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
    });
    await rmdir(scratch).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOTEMPTY") throw error;
    });
  }
}

async function verifyMain(cwd: string, checkout: string): Promise<void> {
  if ((await git(cwd, "branch", "--show-current")) !== "main") {
    throw new Error("checkout is not on main");
  }
  if ((await git(cwd, "rev-parse", "--show-prefix")) !== "") {
    throw new Error("run update from the main checkout root");
  }
  if (
    (await git(cwd, "rev-parse", "--show-toplevel")) !==
    (await git(checkout, "rev-parse", "--show-toplevel"))
  ) {
    throw new Error("checkout does not contain the running updater");
  }
  if ((await git(cwd, "status", "--porcelain=v1", "--untracked-files=all")) !== "") {
    throw new Error("main checkout is dirty");
  }
}

async function update(
  cwd: string,
  checkout: string,
  env: ConfigEnv,
  port: number,
  config: WebConfig,
): Promise<number> {
  let old = "-";
  let next = "-";
  let outcome = "current";
  let code = 0;
  const state = serverStateDir(env);
  try {
    if (state === undefined)
      throw new Error("set XDG_STATE_HOME or HOME to record update evidence");
    old = await gitHead(cwd);
    next = old;
    await verifyMain(cwd, checkout);
    await mkdir(state, { recursive: true, mode: 0o700 });
    const lock = join(state, "update.lock");
    await mkdir(lock).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "EEXIST") throw new Error("another update holds the lock");
      throw error;
    });
    try {
      await git(cwd, "fetch", "origin", "main");
      const candidate = await gitRevision(cwd, "FETCH_HEAD");
      if ((await gitRevision(cwd, "refs/remotes/origin/main")) !== candidate) {
        throw new Error("FETCH_HEAD does not match origin/main");
      }
      const common = await git(cwd, "merge-base", old, candidate);
      if (candidate !== old && common === candidate) outcome = "local main is ahead";
      if (candidate !== old && common !== candidate) {
        if (common !== old) throw new Error("local main and origin/main have diverged");
        const files = await git(
          cwd,
          "diff",
          "--name-only",
          old,
          candidate,
          "--",
          "package-lock.json",
        );
        await proveCandidate(cwd, candidate, config);
        await verifyMain(cwd, checkout);
        if ((await gitHead(cwd)) !== old) throw new Error("main moved during candidate validation");
        await git(cwd, "merge", "--ff-only", candidate);
        next = await gitHead(cwd);
        if (next !== candidate) throw new Error("main did not reach the validated revision");
        if (files !== "") await command(cwd, "npm", ["ci"], INSTALL_TIMEOUT_MS);
        const current = await readWebConfig(cwd, env);
        await command(cwd, "systemctl", ["--user", "restart", UNIT_NAME], INSTALL_TIMEOUT_MS);
        const host = current.host ?? LOOPBACK;
        const health = probe(
          healthUrl(host, port),
          Math.min(current.serviceProbeTimeoutSeconds, MAX_HEALTH_SECONDS),
          current.serviceProbeIntervalSeconds,
        );
        const result = await doctor(
          cwd,
          port,
          host,
          current.tailscaleServe,
          Promise.resolve(next),
          health,
        );
        if (result !== 0) throw new Error("post-restart doctor failed");
        outcome = "updated";
      }
    } finally {
      await rmdir(lock);
    }
  } catch (error) {
    outcome = `failed: ${(error as Error).message}`;
    code = 1;
  }
  const line = `${new Date().toISOString()} old=${old} new=${next} outcome=${outcome}\n`;
  process.stdout.write(line);
  if (state !== undefined) {
    try {
      await mkdir(state, { recursive: true, mode: 0o700 });
      await appendFile(join(state, "update.log"), line, { mode: 0o600 });
    } catch {
      process.stderr.write("beads-ui web: could not append update.log\n");
      return 1;
    }
  }
  return code;
}

export async function deploymentMain(
  action: "update" | "doctor",
  argv: readonly string[],
  env: ConfigEnv,
  cwd: string,
  checkout: string,
): Promise<number> {
  let values: { port?: string | undefined };
  try {
    ({ values } = parseArgs({ args: [...argv], options: { port: { type: "string" } } }));
  } catch (error) {
    process.stderr.write(`${(error as Error).message}\n${DEPLOYMENT_USAGE}\n`);
    return 2;
  }
  const config = await readWebConfig(cwd, env);
  const port = values.port === undefined ? (config.port ?? DEFAULT_PORT) : Number(values.port);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    process.stderr.write("beads-ui web: --port must be a whole number from 1 to 65535\n");
    return 2;
  }
  return action === "update"
    ? update(cwd, checkout, env, port, config)
    : doctor(cwd, port, config.host ?? LOOPBACK, config.tailscaleServe);
}
