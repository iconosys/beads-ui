import { readFile } from "node:fs/promises";
import { join } from "node:path";

type LockEntry = { version?: string; optional?: boolean; link?: boolean };
type Lock = { packages?: Record<string, LockEntry> };

async function readLock(path: string): Promise<Lock | undefined> {
  const text = await readFile(path, "utf8").catch(() => undefined);
  return text === undefined ? undefined : (JSON.parse(text) as Lock);
}

function packageName(key: string): string {
  return key.slice(key.lastIndexOf("node_modules/") + "node_modules/".length);
}

export async function dependencyDrift(repoDir: string): Promise<string[]> {
  const wanted = await readLock(join(repoDir, "package-lock.json"));
  if (wanted?.packages === undefined) return [];
  const have = await readLock(join(repoDir, "node_modules", ".package-lock.json"));
  if (have?.packages === undefined) return ["node_modules (no install recorded)"];
  const drift: string[] = [];
  for (const [key, entry] of Object.entries(wanted.packages)) {
    if (!key.includes("node_modules/") || entry.optional === true || entry.link === true) continue;
    const got = have.packages[key]?.version;
    if (got === entry.version) continue;
    const name = packageName(key);
    drift.push(
      got === undefined
        ? `${name} ${entry.version} (not installed)`
        : `${name} ${entry.version} (installed ${got})`,
    );
  }
  return drift;
}
