import { fileURLToPath } from "node:url";
import { checkIcons } from "@tailnet-app-kit/core/icons";
import { clauses } from "@tailnet-app-kit/core/vitest-reporter";
import { expect, it } from "vitest";

it("regenerates the committed icon set byte for byte", clauses("WA-11"), async () => {
  expect(await checkIcons(fileURLToPath(new URL("../icons/", import.meta.url)))).toEqual([]);
});
