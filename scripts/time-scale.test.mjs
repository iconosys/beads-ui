import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { budget, MAX_MEASURED_SCALE, TIME_SCALE_VAR, timeScale } from "./time-scale.mjs";

const CORES = 16;
const unset = { env: {}, cores: CORES };

describe("the shared test time scale", () => {
  test("should keep every budget as written when the host has no more runnable tasks than cores", () => {
    for (const load of [0, 4, 16]) {
      assert.equal(timeScale({ ...unset, load }), 1);
      assert.equal(budget(20_000, { ...unset, load }), 20_000);
    }
  });

  test("should multiply a budget by the measured load per core when the host is starved", () => {
    assert.equal(timeScale({ ...unset, load: 48 }), 3);
    assert.equal(budget(20_000, { ...unset, load: 48 }), 60_000);
    assert.equal(budget(30_000, { ...unset, load: 56 }), 105_000);
  });

  test("should stop growing at the measured cap when the load is far past it", () => {
    assert.equal(timeScale({ ...unset, load: CORES * 100 }), MAX_MEASURED_SCALE);
  });

  test("should take the set scale over the measured one, 1 included", () => {
    assert.equal(
      budget(20_000, { env: { [TIME_SCALE_VAR]: "1" }, load: 48, cores: CORES }),
      20_000,
    );
    assert.equal(
      budget(20_000, { env: { [TIME_SCALE_VAR]: "2.5" }, load: 0, cores: CORES }),
      50_000,
    );
  });

  test("should refuse a set scale that is not a positive number", () => {
    for (const raw of ["0", "-1", "soon", "Infinity"]) {
      assert.throws(
        () => timeScale({ env: { [TIME_SCALE_VAR]: raw } }),
        new RegExp(`${TIME_SCALE_VAR}=${raw}: expected a positive number`),
      );
    }
  });

  test("should read the host's own load when none is given", () => {
    const scale = timeScale({ env: {} });
    assert.ok(scale >= 1 && scale <= MAX_MEASURED_SCALE, String(scale));
  });
});
