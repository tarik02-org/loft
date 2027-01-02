import { agent, allHere, openApp, user } from "./app.ts";
import { coding } from "./runningPlugin.ts";

import { ServiceId } from "@loft/domain/Connection";
import { CredentialRef } from "@loft/domain/Credential";
import { CodingRpcs } from "@loft/plugin-coding/CodingRpcs";
import { AccountId, ForgeKind } from "@loft/plugin-coding/contract/Forge";
import type { Pull } from "@loft/plugin-coding/contract/Forge";
import { beforeAll, expect, it } from "vite-plus/test";

// Pictures in the texts of a pull request that only its host has: Loft's server gets them.

const HOST = "https://forge.example";
const account = {
  id: AccountId.make("ann"),
  kind: ForgeKind.make("fake"),
  address: HOST,
  credential: CredentialRef.make("loft/forge"),
  name: "ann",
  person: { login: "ann", name: null, avatarUrl: null, isBot: false },
  opens: [],
  problem: null,
};
const PULL: Pull = {
  ref: { accountId: account.id, repository: "acme/app", kind: "pull", number: 12 },
  url: `${HOST}/acme/app/pull/12`,
  title: "Draw the map",
  author: null,
  labels: [],
  createdAt: 0,
  updatedAt: 0,
  state: "open",
  head: "map",
  base: "main",
  body: [
    `![The map](${HOST}/pictures/map.png)`,
    `<img width="200" alt="In HTML" src="${HOST}/pictures/html">`,
    `<img width="50%" alt="Half" src="${HOST}/pictures/half">`,
    `<img width="300" height="150" alt="Both" src="${HOST}/pictures/both">`,
    `[![Linked](${HOST}/pictures/linked.png)](https://elsewhere.example/)`,
    "![A badge](https://elsewhere.example/badge.svg)",
    `${HOST}/pictures/video-7`,
  ].join("\n\n"),
  commit: "c0ffee1",
  commits: 1,
  files: 1,
  added: 1,
  removed: 1,
  reviewed: null,
  reviewers: [],
  assignees: [],
  merging: "possible",
  methods: [],
  checks: [],
  entries: [
    { _tag: "Said", comment: { id: "1", author: null, at: 0, url: null, body: `<img src="${HOST}/pictures/said">` } },
  ],
};

let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  app = await openApp(["tides"], (server) => {
    server.answer("plugins.watch", () => [[coding]]);
    server.answerFor("coding", CodingRpcs, {
      hosts: () => [
        [
          {
            kind: account.kind,
            name: "Fake",
            logo: "",
            address: HOST,
            pages: [],
            pictures: { here: "^/pictures/", video: "^/pictures/video" },
            service: ServiceId.make("fake"),
            can: ["code" as const],
          },
        ],
      ],
      accounts: () => ({ accounts: [account], sites: [] }),
      links: () => [],
      speakers: () => [],
      opened: () => undefined,
      pull: () => PULL,
      files: () => [],
    });
  });
  app.say("tides", "idle", [user("What is open?"), agent("See [@the map](loft:coding/pull/ann/acme/app/12).")]);
  await app.open("tides");
  await app.press("the map");
  await app.until("the pictures", () => pictures().length >= 7);
});

const pictures = () => allHere("main .prose img[data-picture]");
const pictureOf = (alt: string) => pictures().find((one) => one.getAttribute("alt") === alt);
const large = () => allHere("main img[data-picture-whole]")[0];
const link = () => allHere("main .prose a").find(({ textContent }) => textContent === "In HTML");
/** What Loft is asked for: the account, and the address on the host. */
const askedFor = (shown: Element | undefined) => {
  const { pathname, searchParams } = new URL(shown?.getAttribute("src") ?? "", window.location.href);
  return [pathname, searchParams.get("account"), searchParams.get("repository"), searchParams.get("address")];
};
const ofHost = (name: string) => ["/api/plugins/coding/at/picture", "ann", "acme/app", `${HOST}/pictures/${name}`];

it("asks Loft for the pictures and videos of the host, also those in HTML, and leaves all others as they are", () => {
  expect(askedFor(pictureOf("The map"))).toEqual(ofHost("map.png"));
  expect(askedFor(pictureOf("In HTML"))).toEqual(ofHost("html"));
  expect(askedFor(pictures().find((one) => one.outerHTML.includes("said")))).toEqual(ofHost("said"));
  expect(askedFor(allHere("main .prose video")[0])).toEqual(ofHost("video-7"));
  expect(pictureOf("A badge")?.getAttribute("src")).toBe("https://elsewhere.example/badge.svg");
});

it("draws a picture in the size that somebody wrote for it, in HTML", () => {
  const styleOf = (alt: string) => pictureOf(alt)?.style;
  expect(styleOf("The map")?.width).toBe("");
  expect(styleOf("In HTML")?.width).toBe("200px");
  expect([styleOf("Both")?.width, styleOf("Both")?.aspectRatio]).toEqual(["300px", "300 / 150"]);
  // Of the text, and not of the button that it is in.
  expect([pictureOf("Half")?.closest("button")?.style.width, styleOf("Half")?.width]).toEqual(["50%", "100%"]);
});

it("opens one over the page with the others of its text, and then in a tab, but not one that is a link", async () => {
  expect(pictureOf("Linked")?.closest("button")).toBeNull();
  expect(pictureOf("Linked")?.closest("a")?.getAttribute("href")).toBe("https://elsewhere.example/");
  pictureOf("In HTML")?.closest("button")?.click();
  // The map, both sizes, the badge and the video too, but not the one that is a link, and not what somebody said below.
  await app.until("the viewer", () => allHere("[role=dialog] [aria-live]")[0]?.textContent.includes("2 of 6") === true);
  await app.press("Previous");
  await app.press("Open in a tab");
  await app.until("the picture by itself", () => large() !== undefined);
  expect(askedFor(large())).toEqual(ofHost("map.png"));
  expect(allHere("main [role=tab]").some(({ textContent }) => textContent.includes("map.png"))).toBe(true);
});

it("leads to the host where a picture can't be shown", async () => {
  pictureOf("In HTML")?.dispatchEvent(new Event("error"));
  await app.until("the link", () => link() !== undefined);
  expect(link()?.getAttribute("href")).toBe(`${HOST}/pictures/html`);
});
