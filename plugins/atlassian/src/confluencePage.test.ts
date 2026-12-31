import { expect, it } from "@effect/vitest";

import { addressOfPage, idOfPage, pageAt, pageOfId } from "./confluencePage.ts";

const SITE = "https://acme.atlassian.net";

it.each([
  ["/wiki/spaces/TIDE/pages/123456/Release+notes", "Release notes"],
  ["/wiki/spaces/TIDE/pages/123456/R%C3%A9sum%C3%A9?focusedCommentId=7#top", "Résumé"],
  ["/wiki/spaces/~7120/pages/123456", undefined],
  ["/wiki/spaces/TIDE/pages/edit-v2/123456", undefined],
  ["/wiki/pages/viewpage.action?pageId=123456", undefined],
])("knows the page of %s", (path, title) => {
  expect(pageAt(`${SITE}${path}`)).toEqual({ site: SITE, id: "123456", title });
});

it.each([
  "https://acme.atlassian.net/browse/ABC-12",
  "https://acme.atlassian.net/wiki/spaces/TIDE/overview",
  "https://acme.atlassian.net/wiki/spaces/TIDE/blog/2026/01/02/123456/News",
  "http://acme.atlassian.net/wiki/spaces/TIDE/pages/123456",
  "no address",
])("takes %s for none", (address) => {
  expect(pageAt(address)).toBeUndefined();
});

it("speaks of a page by its site and its number", () => {
  const page = { site: SITE, id: "123456", title: undefined };
  expect(pageOfId(idOfPage(page))).toEqual(page);
  expect(pageAt(addressOfPage(page))).toEqual(page);
  expect(pageOfId("acme.atlassian.net/../1")).toBeUndefined();
});
