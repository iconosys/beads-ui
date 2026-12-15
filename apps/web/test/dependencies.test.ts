import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { dependencyDrift } from "../server/dependencies.ts";

let root: string;

type Entry = { version?: string; optional?: boolean; link?: boolean; dev?: boolean };

async function lock(packages: Record<string, Entry>): Promise<void> {
  await writeFile(
    join(root, "package-lock.json"),
    JSON.stringify({ lockfileVersion: 3, packages: { "": { name: "x" }, ...packages } }),
  );
}

async function installed(packages: Record<string, Entry>): Promise<void> {
  await mkdir(join(root, "node_modules"), { recursive: true });
  await writeFile(
    join(root, "node_modules", ".package-lock.json"),
    JSON.stringify({ lockfileVersion: 3, packages }),
  );
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "deps-drift-"));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("dependencyDrift", () => {
  it("given an install that matches the lockfile, when checked, then nothing drifts", async () => {
    const packages = {
      "node_modules/vite": { version: "8.1.0" },
      "node_modules/vite/node_modules/esbuild": { version: "0.25.0", dev: true },
      "node_modules/web-ui": { link: true },
    };
    await lock(packages);
    await installed(packages);
    expect(await dependencyDrift(root)).toEqual([]);
  });

  it("given a package the lockfile added after the install, when checked, then it is named as missing", async () => {
    await lock({
      "node_modules/vite": { version: "8.1.0" },
      "node_modules/@tailwindcss/vite": { version: "4.3.5" },
    });
    await installed({ "node_modules/vite": { version: "8.1.0" } });
    expect(await dependencyDrift(root)).toEqual(["@tailwindcss/vite 4.3.5 (not installed)"]);
  });

  it("given a package the lockfile moved to a new version, when checked, then both versions are named", async () => {
    await lock({ "node_modules/vite": { version: "8.1.1" } });
    await installed({ "node_modules/vite": { version: "8.1.0" } });
    expect(await dependencyDrift(root)).toEqual(["vite 8.1.1 (installed 8.1.0)"]);
  });

  it("given an optional package this platform skipped, when checked, then it does not drift", async () => {
    await lock({
      "node_modules/vite": { version: "8.1.0" },
      "node_modules/@esbuild/darwin-arm64": { version: "0.25.0", optional: true },
    });
    await installed({ "node_modules/vite": { version: "8.1.0" } });
    expect(await dependencyDrift(root)).toEqual([]);
  });

  it("given a checkout with no install at all, when checked, then the missing install is named", async () => {
    await lock({ "node_modules/vite": { version: "8.1.0" } });
    expect(await dependencyDrift(root)).toEqual(["node_modules (no install recorded)"]);
  });

  it("given a checkout with no lockfile, when checked, then there is nothing to compare and nothing drifts", async () => {
    expect(await dependencyDrift(root)).toEqual([]);
  });
});
