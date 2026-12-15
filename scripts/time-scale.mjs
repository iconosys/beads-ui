import { renameSync, writeFileSync } from "node:fs";
import { availableParallelism, loadavg } from "node:os";
import { join } from "node:path";

export const TIME_SCALE_VAR = "BEADS_UI_TIME_SCALE";
export const MAX_MEASURED_SCALE = 10;

/**
 * How much slower than an idle host this one runs: the one-minute load average over the core
 * count, at least 1 and at most MAX_MEASURED_SCALE. A host with no more runnable tasks than cores
 * measures 1; a host with three times as many measures 3.
 */
export function measuredScale(load = loadavg()[0], cores = availableParallelism()) {
  if (!(cores > 0) || !(load > 0)) return 1;
  return Math.min(MAX_MEASURED_SCALE, Math.max(1, load / cores));
}

/**
 * The factor every fixed wall-clock budget in the test suites is multiplied by, read at the call:
 * BEADS_UI_TIME_SCALE when set, else the scale measured now.
 */
export function timeScale({ env = process.env, load, cores } = {}) {
  const raw = env[TIME_SCALE_VAR];
  if (raw === undefined || raw === "") return measuredScale(load, cores);
  const scale = Number(raw);
  if (!Number.isFinite(scale) || scale <= 0) {
    throw new Error(`${TIME_SCALE_VAR}=${raw}: expected a positive number, such as 3`);
  }
  return scale;
}

/** `ms` times the time scale read now, in whole milliseconds. */
export function budget(ms, options) {
  return Math.round(ms * timeScale(options));
}

/**
 * The module a mod's tests read the time scale from, since a mod test has no process.env, no Node
 * API and no dynamic import. Written into the mod folder before anything runs or type-checks it.
 */
export const MOD_SCALE_FILE = "time-scale.generated.ts";

export function writeModScale(modDir, options) {
  const path = join(modDir, MOD_SCALE_FILE);
  const next = `${path}.${process.pid}.tmp`;
  writeFileSync(next, `export const TIME_SCALE = ${timeScale(options)};\n`);
  renameSync(next, path);
}
