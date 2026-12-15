import { expect, it } from "vitest";
import { refusal, storeQuery } from "../src/tools/result.ts";

it("should expose a server refusal as text when the server sends a message", () => {
  expect(
    refusal("beads_list", { status: 403, body: { error: { message: "store refused" } } }),
  ).toEqual({ content: [{ type: "text", text: "beads_list: store refused" }], isError: true });
});

it("should name the status when a server refusal has no message", () => {
  expect(refusal("beads_list", { status: 502, body: "Bad Gateway" })).toEqual({
    content: [{ type: "text", text: "beads_list: the web server answered 502" }],
    isError: true,
  });
});

it("should encode a store name as a single query value when it contains delimiters", () => {
  expect(storeQuery("owner/repo & preview")).toBe("?store=owner%2Frepo%20%26%20preview");
});
