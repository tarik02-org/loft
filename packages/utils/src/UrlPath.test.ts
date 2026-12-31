import { expect, it } from "vite-plus/test";

import * as UrlPath from "./UrlPath.ts";

it.each([
  ["a plain value", UrlPath.make`/threads/${"t-1"}/items/${42}`, "/threads/t-1/items/42"],
  ["one that would leave its place", UrlPath.make`/files/${"../a?b#c%d"}`, "/files/..%2Fa%3Fb%23c%25d"],
  ["a path", UrlPath.make`/files/${UrlPath.segments("my docs/a&b.txt")}`, "/files/my%20docs/a%26b.txt"],
  [
    "the address of a server",
    UrlPath.make`${UrlPath.raw("https://x.dev:8/api")}/${"a/b"}`,
    "https://x.dev:8/api/a%2Fb",
  ],
  ["half a character", UrlPath.make`/files/${"a\uD83D"}`, "/files/a%EF%BF%BD"],
  ["nothing", UrlPath.make`/health`, "/health"],
  ["dots that are no step", UrlPath.make`/files/${"..."}/${".env"}/${"a..b"}`, "/files/.../.env/a..b"],
  ["dots with more in their segment", UrlPath.make`/files/${".."}.json`, "/files/...json"],
  ["dots in a query", UrlPath.make`/search?q=${".."}&in=${UrlPath.segments("a/../b")}`, "/search?q=..&in=a/../b"],
  ["dots of a server's address", UrlPath.make`${UrlPath.raw("https://x.dev/a/../b")}/${"c"}`, "https://x.dev/a/../b/c"],
])("puts in %s", (_what, made, address) => {
  expect(made).toBe(address);
});

it.each<[string, () => string]>([
  ["a step up", () => UrlPath.make`/sessions/${".."}/files`],
  ["a step to the same place", () => UrlPath.make`/sessions/${"."}/files`],
  ["one at the end", () => UrlPath.make`/files/${".."}`],
  ["one before a query", () => UrlPath.make`/files/${".."}?at=${1}`],
  ["one within a path", () => UrlPath.make`/files/${UrlPath.segments("a/../b")}`],
  ["one of two values", () => UrlPath.make`/files/${"."}${"."}/x`],
  ["one after a server's address", () => UrlPath.make`${UrlPath.raw("https://x.dev")}/${".."}`],
])("refuses %s", (_what, make) => {
  expect(make).toThrow("another place");
});

it.each([
  ["acme/app", true],
  ["v1.2", true],
  [".github", true],
  ["a/...", true],
  ["", true],
  ["..", false],
  [".", false],
  ["a/../b", false],
  ["acme/..", false],
  ["./app", false],
])("says of %s whether an address can hold it", (path, can) => {
  expect(UrlPath.canHold(path)).toBe(can);
});
