import { allHere, openApp } from "./app.ts";
import { haveDrags, pickUp } from "./dragEvents.ts";
import { coding } from "./runningPlugin.ts";

import { offerOf } from "@loft/client/commands/offers";
import { ServiceId } from "@loft/domain/Connection";
import { CredentialRef } from "@loft/domain/Credential";
import { mentionsIn, renderMention } from "@loft/domain/Mention";
import { ThreadId } from "@loft/domain/Thread";
import { CodingRpcs } from "@loft/plugin-coding/CodingRpcs";
import { LinkId } from "@loft/plugin-coding/Link";
import type { Link } from "@loft/plugin-coding/Link";
import { AccountId, ForgeKind } from "@loft/plugin-coding/contract/Forge";
import type { IssueItem, ItemRef, PullItem, ShownForge } from "@loft/plugin-coding/contract/Forge";
import { flushSync } from "react-dom";
import { beforeAll, expect, it } from "vite-plus/test";

// Rows of the list of pull requests and issues beside a thread, dragged into its message.

const HOST = "https://forge.example";
const accountOf = (login: string) => ({
  id: AccountId.make(login),
  kind: ForgeKind.make("fake"),
  address: HOST,
  credential: CredentialRef.make(`loft/${login}`),
  name: login,
  person: { login, name: null, avatarUrl: `${HOST}/${login}.png`, isBot: false },
  opens: [],
  problem: null,
});
const [ann, bot] = [accountOf("ann"), accountOf("bot")];
const itemOf = (kind: ItemRef["kind"], number: number, title: string) => ({
  ref: { accountId: ann.id, repository: "acme/app", kind, number },
  url: `${HOST}/acme/app/${kind}/${number}`,
  title,
  author: ann.person,
  labels: [{ name: "bug", color: null }],
  createdAt: 0,
  updatedAt: 0,
  state: "open" as const,
});
const pullOf = (number: number, title: string): PullItem => ({
  ...itemOf("pull", number, title),
  head: "work",
  base: "main",
});
const PULLS = [pullOf(12, "Fix login"), pullOf(38, "Winter prices")];
const ISSUES: ReadonlyArray<IssueItem> = [itemOf("issue", 7, "High tide")];

/** That the thread is about one of them, which another account sees too. */
const link: Link = {
  id: LinkId.make("link"),
  threadId: ThreadId.make("tides"),
  ref: { accountId: bot.id, repository: "Acme/App", kind: "pull", number: 38 },
  by: "agent",
  isWatched: false,
  problem: null,
  glance: null,
};
const forge: ShownForge = {
  kind: ann.kind,
  name: "Fake",
  logo: "",
  address: HOST,
  pull: { name: "pull request", short: "PR", sign: "!" },
  pages: [],
  service: ServiceId.make("fake"),
  can: ["code", "issues"],
  issuesIn: "repository",
};

haveDrags();
let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  app = await openApp(["tides"], (server) => {
    server.answer("plugins.watch", () => [[coding]]);
    server.answerFor("coding", CodingRpcs, {
      hosts: () => [[forge]],
      accounts: () => ({ accounts: [ann, bot], sites: [] }),
      links: () => [link],
      opened: () => undefined,
      spoken: () => [],
      speakers: () => [],
      checkouts: () => [],
      repositories: () => [{ address: HOST, repository: "acme/app", accountId: ann.id, accounts: [], problem: null }],
      trackers: () => [],
      pulls: () => PULLS,
      issues: () => ISSUES,
    });
  });
  await app.open("tides");
  await app.until("the command", () => offerOf("coding/list", false) !== undefined);
  offerOf("coding/list", false)?.run();
});

const find = (title: string) => allHere("main li[data-anchor] > button").find((row) => row.textContent.includes(title));
const rowOf = async (title: string): Promise<HTMLElement> => {
  await app.until(`the row ${title}`, () => find(title) !== undefined);
  return find(title) ?? document.body;
};
const field = () => allHere("main [data-takes-tabs] [contenteditable=true]")[0] ?? null;
const written = () => field()?.textContent ?? "";
const show = (kind: string) => {
  flushSync(() => {
    allHere("main button, main [role=radio]")
      .find(({ textContent }) => textContent === kind)
      ?.click();
  });
};
const tabs = () => app.tabs().filter((title) => title.includes("Fix login") || title.includes("12"));

it("puts a pull request or an issue into the message, as the thread knows it if it does", async () => {
  for (const title of ["Fix login", "Winter prices"]) {
    pickUp(await rowOf(title))?.letGo(field());
    await app.until(`${title} in the message`, () => written().includes(title));
  }
  show("Issues");
  pickUp(await rowOf("High tide"))?.letGo(field());
  await app.until("the issue in the message", () => written().includes("High tide"));
  show("Pull requests");
  await rowOf("Fix login");
  app.key("Enter", { on: field() });
  await app.until("the message", () => app.server.asked("threads.send").length === 1);
  const [sent] = app.server.asked("threads.send");
  expect(
    mentionsIn(sent?.message.text ?? "")
      .map(renderMention)
      .toSorted(),
  ).toEqual([
    "[@!12 Fix login](loft:coding/pull/ann/acme/app/12)",
    "[@!38 Winter prices](loft:coding/pull/bot/Acme/App/38)",
    "[@#7 High tide](loft:coding/issue/ann/acme/app/7)",
  ]);
});

it("is its address where nobody knows of mentions, also if it is taken by the picture of its author", async () => {
  const row = await rowOf("Fix login");
  const drag = pickUp(row.querySelector("img") ?? row);
  drag?.letGo(null);
  expect(drag).toMatchObject({ text: `${HOST}/acme/app/pull/12`, address: "" });
});

it("is not dragged with a finger, and still opens by a press", async () => {
  const row = await rowOf("Fix login");
  expect(pickUp(row, "touch")).toBeUndefined();
  expect(tabs()).toEqual([]);
  flushSync(() => {
    row.click();
  });
  await app.until("its tab", () => tabs().length === 1);
});
