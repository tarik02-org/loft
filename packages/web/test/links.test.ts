import { expect, it } from "vite-plus/test";

import { hasLinkMenu, linkEntries } from "@loft/ui/linkEntries";
import { ownPath, threadOfPath } from "../src/components/links/ownPage.ts";

const LOFT = "https://loft.example.com";
const THREAD = "00000000-0000-4000-8000-000000000001";

it("knows the pages of this Loft, and leaves the rest of its host to the browser", () => {
  for (const [address, path] of [
    [`${LOFT}/threads/${THREAD}`, `/threads/${THREAD}`],
    [`${LOFT}/threads/${THREAD}?at=42%2Ftext`, `/threads/${THREAD}?at=42%2Ftext`],
    [`${LOFT}/projects/${THREAD}?projectSettings=${THREAD}`, `/projects/${THREAD}?projectSettings=${THREAD}`],
    [`${LOFT}/projects`, "/projects"],
    [`${LOFT}/?settings=models`, "/?settings=models"],
    [LOFT, "/"],
    [`${LOFT}/api/files/1`, undefined],
    [`${LOFT}/robots.txt`, undefined],
    [`http://loft.example.com/threads/${THREAD}`, undefined],
    [`https://loft.example.com.evil.dev/threads/${THREAD}`, undefined],
    ["mailto:ann@example.com", undefined],
  ] as const) {
    expect([address, ownPath(address, LOFT)]).toEqual([address, path]);
  }
  expect(threadOfPath(`/threads/${THREAD}?at=1`)).toBe(THREAD);
  expect(threadOfPath("/projects")).toBeUndefined();
});

it("offers what can be done with a link", () => {
  const done: string[] = [];
  const press = (label: string, isOpenedHere: boolean) => {
    const entries = linkEntries({
      open: isOpenedHere ? () => void done.push("open") : undefined,
      openInBrowser: () => void done.push("browser"),
      copy: () => void done.push("copy"),
    }).filter((entry) => typeof entry === "object");
    for (const entry of entries) {
      if (entry.label === label && "onSelect" in entry) {
        entry.onSelect();
      }
    }
    return entries.map((entry) => entry.label);
  };
  expect(press("Open", true)).toEqual(["Open", "Open in browser", "Copy link address"]);
  expect(press("Copy link address", false)).toEqual(["Open in browser", "Copy link address"]);
  press("Open in browser", false);
  expect(done).toEqual(["open", "copy", "browser"]);
});

it("has its menu on links that lead out, and on those that open here", () => {
  expect(hasLinkMenu("https://example.com/a", false, LOFT)).toBe(true);
  expect(hasLinkMenu(`${LOFT}/threads/${THREAD}`, true, LOFT)).toBe(true);
  // Rows of the sidebar, and files, have menus of their own.
  expect(hasLinkMenu(`${LOFT}/threads/${THREAD}`, false, LOFT)).toBe(false);
  expect(hasLinkMenu(`${LOFT}/api/files/1`, false, LOFT)).toBe(false);
  expect(hasLinkMenu("mailto:ann@example.com", false, LOFT)).toBe(false);
});
