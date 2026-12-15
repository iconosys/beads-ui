import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { BIN, hostConfig } from "./auth-env.ts";

const exec = promisify(execFile);
const OLD = "a".repeat(40);
const NEW = "b".repeat(40);
const CANDIDATE = `import { createServer } from "node:http";
const server = createServer((request, response) => {
  response.writeHead(Number(process.env.CANDIDATE_STATUS), {
    "x-beads-ui-build": process.env.REMOTE,
  });
  response.end();
});
server.listen(0, "127.0.0.1", () => {
  process.send("http://127.0.0.1:" + server.address().port + "/");
});
`;

let root: string;
let repo: string;
let listener: Server;
let port: number;
let head: string;
let calls: string;

async function fake(name: string, script: string): Promise<void> {
  await writeFile(join(root, "bin", name), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
}

async function main(args: string[], overrides: Record<string, string> = {}) {
  try {
    const { stdout, stderr } = await exec(
      process.execPath,
      [BIN, ...args, "--port", String(port)],
      {
        cwd: repo,
        env: {
          HOME: root,
          PATH: `${join(root, "bin")}:/usr/bin:/bin`,
          XDG_CONFIG_HOME: join(root, "config"),
          XDG_STATE_HOME: join(root, "state"),
          TMPDIR: join(root, "scratch"),
          CALLS: calls,
          HEAD_FILE: head,
          OLD,
          REMOTE: NEW,
          PORT: String(port),
          BRANCH: "main",
          DIRTY: "",
          LOCK_DIFF: "",
          CANDIDATE_STATUS: "200",
          CANDIDATE_BIN: join(root, "candidate.mjs"),
          FUNNEL: "false",
          LISTENER: "127.0.0.1",
          ...overrides,
        },
        timeout: 15_000,
      },
    );
    return { code: 0, stdout, stderr };
  } catch (error) {
    const result = error as { code: number; stdout: string; stderr: string };
    return { code: result.code, stdout: result.stdout, stderr: result.stderr };
  }
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "beads-ui-deployment-test-"));
  calls = join(root, "calls");
  head = join(root, "head");
  repo = join(root, "main");
  for (const path of ["bin", "config/beads-ui", "scratch", "main"]) {
    await mkdir(join(root, path), { recursive: true });
  }
  await writeFile(head, OLD);
  await writeFile(calls, "");
  await writeFile(join(root, "candidate.mjs"), CANDIDATE);
  await writeFile(
    join(root, "config", "beads-ui", "beads-ui.toml"),
    hostConfig({
      extra: "[web]\nservice_probe_timeout_seconds = 1\nservice_probe_interval_seconds = 0.1\n",
    }),
  );
  await fake(
    "git",
    `echo "git $*" >> "$CALLS"
case "$*" in
  'rev-parse --verify HEAD') /bin/cat "$HEAD_FILE" ;;
  'rev-parse --verify FETCH_HEAD'|'rev-parse --verify refs/remotes/origin/main') echo "$REMOTE" ;;
  'branch --show-current') echo "$BRANCH" ;;
  'rev-parse --show-toplevel') echo "$HOME/main" ;;
  'rev-parse --show-prefix'|'fetch origin main') ;;
  'status --porcelain=v1 --untracked-files=all') echo "$DIRTY" ;;
  merge-base*) echo "$OLD" ;;
  diff*) echo "$LOCK_DIFF" ;;
  'worktree add --detach '*) mkdir -p "$4/apps/web/bin" && cp "$CANDIDATE_BIN" "$4/apps/web/bin/beads-ui-web.mjs" ;;
  'worktree remove '*) mv "$3" "$HOME/finished-candidate" ;;
  'merge --ff-only '*) printf '%s' "$3" > "$HEAD_FILE" ;;
  *) exit 3 ;;
esac`,
  );
  await fake("npm", 'echo "npm $* in $PWD" >> "$CALLS"');
  await fake(
    "systemctl",
    `echo "systemctl $*" >> "$CALLS"
case "$2" in
  is-active) echo active ;;
  restart) touch "$HOME/restarted" ;;
  *) exit 3 ;;
esac`,
  );
  await fake("ss", 'echo "LISTEN 0 511 $LISTENER:$PORT 0.0.0.0:*"');
  await fake(
    "tailscale",
    `echo "tailscale $*" >> "$CALLS"
mount='node.example.ts.net:443'
if [ "$2 $3" != 'status --json' ]; then exit 3; fi
printf '{"Web":{"%s":{"Handlers":{"/beads":{"Proxy":"http://127.0.0.1:%s"}}}},"AllowFunnel":{"%s":%s}}\\n' "$mount" "$PORT" "$mount" "$FUNNEL"`,
  );
  listener = createServer(async (request, response) => {
    const restarted = await readFile(join(root, "restarted"), "utf8").then(
      () => true,
      () => false,
    );
    response.writeHead(request.url === "/healthz" ? 200 : 404, {
      "x-beads-ui-build": restarted ? await readFile(head, "utf8") : OLD,
    });
    response.end('{"status":"ok"}');
  });
  await new Promise<void>((resolve) => listener.listen(0, "127.0.0.1", resolve));
  port = (listener.address() as AddressInfo).port;
});

afterEach(async () => {
  await new Promise<void>((resolve) => listener.close(() => resolve()));
  await rm(root, { recursive: true });
});

const log = () => readFile(join(root, "state", "beads-ui", "web", "update.log"), "utf8");

const withoutServe = () =>
  writeFile(
    join(root, "config", "beads-ui", "beads-ui.toml"),
    hostConfig({ extra: "[web]\ntailscale_serve = false\n" }),
  );

describe("beads-ui-web deployment", () => {
  it("should validate, fast-forward, reinstall and restart when behind with a lockfile change", async () => {
    const result = await main(["update"], { LOCK_DIFF: "package-lock.json" });
    expect(result.code, result.stdout + result.stderr).toBe(0);
    const recorded = await readFile(calls, "utf8");
    expect(recorded).toMatch(
      /git fetch origin main[\s\S]*git worktree add --detach [^\n]+\nnpm ci in [^\n]+\ngit worktree remove [^\n]+\n[\s\S]*git merge --ff-only [^\n]+\n[\s\S]*npm ci in [^\n]+\nsystemctl --user restart beads.service/,
    );
    expect(await readFile(head, "utf8")).toBe(NEW);
    expect(await log()).toMatch(new RegExp(`^\\S+Z old=${OLD} new=${NEW} outcome=updated\\n$`));
    expect(result.stdout).toContain("PASS served build equals HEAD");
    expect(result.stdout).toContain(await log());
  });

  it("should skip npm ci in the main checkout when the lockfile matches", async () => {
    expect((await main(["update"])).code).toBe(0);
    expect(await readFile(calls, "utf8")).not.toContain(`npm ci in ${repo}\n`);
  });

  it("should report the current revision without building or restarting", async () => {
    const result = await main(["update"], { REMOTE: OLD });
    expect(result.code).toBe(0);
    expect(result.stdout).toBe(await log());
    expect(result.stdout).toContain(`old=${OLD} new=${OLD} outcome=current\n`);
    expect(await readFile(calls, "utf8")).not.toMatch(/worktree|git merge --|npm|systemctl/);
  });

  it("should refuse a dirty main checkout and preserve its head", async () => {
    const result = await main(["update"], { DIRTY: " M file.ts" });
    expect(result.code).toBe(1);
    expect(result.stdout).toContain("outcome=failed: main checkout is dirty");
    expect(await readFile(calls, "utf8")).not.toMatch(/worktree|git merge --|systemctl/);
    expect(await readFile(head, "utf8")).toBe(OLD);
  });

  it("should refuse a checkout on a different branch", async () => {
    const result = await main(["update"], { BRANCH: "feature" });
    expect(result.code).toBe(1);
    expect(result.stdout).toContain("outcome=failed: checkout is not on main");
    expect(await readFile(calls, "utf8")).not.toMatch(/worktree|git merge --|systemctl/);
  });

  it("should remove the candidate and preserve the checkout and service when candidate health fails", async () => {
    const result = await main(["update"], { CANDIDATE_STATUS: "503" });
    expect(result.code).toBe(1);
    expect(result.stdout).toContain(
      `old=${OLD} new=${OLD} outcome=failed: candidate failed /healthz`,
    );
    const recorded = await readFile(calls, "utf8");
    expect(recorded).toContain("git worktree remove ");
    expect(recorded).not.toMatch(/git merge --|systemctl/);
    expect(await readFile(head, "utf8")).toBe(OLD);
    expect(await log()).toBe(result.stdout);
  });

  it("should fail doctor when the beads mount is publicly exposed", async () => {
    const result = await main(["doctor"], { FUNNEL: "true" });
    expect(result.code).toBe(1);
    expect(result.stdout).toContain("FAIL Tailscale Serve /beads tailnet only");
    expect(result.stdout).toContain(
      "FAIL Tailscale Funnel /beads off: Funnel is enabled for beads",
    );
    expect(await readFile(calls, "utf8")).toContain("tailscale funnel status --json");
  });

  it("should fail doctor when the listener binds beyond loopback or the served build is stale", async () => {
    await writeFile(head, NEW);
    const result = await main(["doctor"], { LISTENER: "0.0.0.0" });
    expect(result.code).toBe(1);
    expect(result.stdout).toContain("FAIL listener loopback only");
    expect(result.stdout).toContain(`FAIL served build equals HEAD: HEAD ${NEW}, served ${OLD}`);
  });

  it("should keep checking when the Tailscale binary is unavailable", async () => {
    await rename(join(root, "bin", "tailscale"), join(root, "disabled-tailscale"));
    const result = await main(["doctor"], { PATH: join(root, "bin") });
    expect(result.code).toBe(1);
    expect(result.stdout).toContain("PASS served build equals HEAD");
    expect(result.stdout).toContain(
      "FAIL Tailscale Serve /beads tailnet only: tailscale serve failed (ENOENT)",
    );
  });

  it("should skip the Tailscale checks on a host configured without Serve and no tailscale binary", async () => {
    await withoutServe();
    await rename(join(root, "bin", "tailscale"), join(root, "disabled-tailscale"));
    const result = await main(["doctor"], { PATH: join(root, "bin") });
    expect(result.code).toBe(0);
    expect(result.stdout).toContain(
      "SKIP Tailscale Serve /beads tailnet only: [web] tailscale_serve = false\n",
    );
    expect(result.stdout).toContain(
      "SKIP Tailscale Funnel /beads off: [web] tailscale_serve = false and no tailscale binary\n",
    );
  });

  it("should still fail a public Funnel on a host configured without Serve", async () => {
    await withoutServe();
    const result = await main(["doctor"], { FUNNEL: "true" });
    expect(result.code).toBe(1);
    expect(result.stdout).toContain("SKIP Tailscale Serve /beads tailnet only");
    expect(result.stdout).toContain(
      "FAIL Tailscale Funnel /beads off: Funnel is enabled for beads",
    );
  });

  it("should name a missing listener rather than call it non-loopback", async () => {
    await fake("ss", "true");
    const result = await main(["doctor"]);
    expect(result.code).toBe(1);
    expect(result.stdout).toContain(`FAIL listener loopback only: no listener on port ${port}`);
  });
});
