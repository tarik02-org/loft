import { expect, it } from "vite-plus/test";

import { BrowserId } from "../src/Browser.ts";
import { blockedPage, withBlocked } from "../src/client/blocking.ts";

const at = { browserId: BrowserId.make("one"), host: "wiki.example.com", port: 443 };

it("knows what stands in the way of a page itself, until it goes again", () => {
  const first = withBlocked([], { ...at, why: "It is asleep" });
  const all = withBlocked(withBlocked(first, { ...at, host: "cdn.example.com", why: "No answer" }), {
    ...at,
    why: "It is away",
  });
  expect(all.map(({ host, why }) => [host, why])).toEqual([
    ["cdn.example.com", "No answer"],
    ["wiki.example.com", "It is away"],
  ]);
  expect(blockedPage("https://wiki.example.com/a", all)?.why).toBe("It is away");
  expect(
    ["http://wiki.example.com/", "https://example.com/", "about:blank"].map((url) => blockedPage(url, all)),
  ).toEqual([undefined, undefined, undefined]);
  expect(blockedPage("https://wiki.example.com/", withBlocked(all, { ...at, why: null }))).toBeUndefined();
});
