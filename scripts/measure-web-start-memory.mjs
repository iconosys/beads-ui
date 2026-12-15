#!/usr/bin/env node
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..");
const SETTLE_MS = 5000;
const BOUND_MIB = 400;
const unit = `beads-ui-web-measure-${process.pid}`;
const state = mkdtempSync(join(tmpdir(), "beads-ui-measure-"));

rmSync(join(REPO, "apps", "web", "dist", "client-build"), { force: true });

const child = spawn(
  "systemd-run",
  [
    "--user",
    "--scope",
    "--quiet",
    "--collect",
    `--unit=${unit}`,
    "-p",
    "MemoryMax=2G",
    "-p",
    "MemorySwapMax=0",
    "--",
    process.execPath,
    join(REPO, "apps", "web", "bin", "beads-ui-web.mjs"),
    "--port",
    "0",
  ],
  { cwd: REPO, env: { ...process.env, XDG_STATE_HOME: state }, stdio: ["ignore", "pipe", "pipe"] },
);

function cgroupDir() {
  const show = spawnSync(
    "systemctl",
    ["--user", "show", "-p", "ControlGroup", "--value", `${unit}.scope`],
    {
      encoding: "utf8",
    },
  );
  return join("/sys/fs/cgroup", show.stdout.trim());
}

function readNumber(path) {
  return Number(readFileSync(path, "utf8").trim());
}

function serverPid(dir) {
  return readFileSync(join(dir, "cgroup.procs"), "utf8").trim().split("\n")[0];
}

function status(pid, field) {
  const line = readFileSync(`/proc/${pid}/status`, "utf8")
    .split("\n")
    .find((entry) => entry.startsWith(`${field}:`));
  return line === undefined ? NaN : Number(line.split(/\s+/)[1]) * 1024;
}

const mib = (bytes) => `${(bytes / 1048576).toFixed(1)} MiB`;

function stop() {
  spawnSync("systemctl", ["--user", "stop", `${unit}.scope`]);
  const left = spawnSync("systemctl", ["--user", "is-active", `${unit}.scope`], {
    encoding: "utf8",
  });
  rmSync(state, { recursive: true, force: true });
  return left.stdout.trim();
}

const url = await new Promise((resolve, reject) => {
  let out = "";
  child.stderr.on("data", (chunk) => process.stderr.write(chunk));
  child.stdout.on("data", (chunk) => {
    out += chunk;
    const found = / at (http:\/\/\S+)/.exec(out);
    if (found) resolve(found[1]);
  });
  child.on("exit", (code) => reject(new Error(`the server exited with ${code} before listening`)));
});

try {
  for (const path of ["", "api/board", "api/review"]) {
    const response = await fetch(new URL(path, url));
    await response.arrayBuffer();
    process.stderr.write(`GET /${path} -> ${response.status}\n`);
  }
  await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
  const dir = cgroupDir();
  const pid = serverPid(dir);
  const figures = {
    "scope memory.peak": readNumber(join(dir, "memory.peak")),
    "scope memory.current": readNumber(join(dir, "memory.current")),
    "server VmHWM": status(pid, "VmHWM"),
    "server VmRSS": status(pid, "VmRSS"),
  };
  for (const [name, bytes] of Object.entries(figures)) {
    process.stdout.write(`${name}: ${bytes} (${mib(bytes)})\n`);
  }
  const held = figures["server VmHWM"];
  const over = !(held < BOUND_MIB * 1048576);
  process.stdout.write(
    `server peak ${over ? "exceeds" : "is within"} the ${BOUND_MIB} MiB bound\n`,
  );
  if (over) process.exitCode = 1;
} finally {
  process.stdout.write(`scope after stop: ${stop()}\n`);
}
