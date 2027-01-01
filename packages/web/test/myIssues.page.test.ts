import { allHere, openApp } from "./app.ts";
import { coding } from "./runningPlugin.ts";

import { ServiceId } from "@loft/domain/Connection";
import { CredentialRef } from "@loft/domain/Credential";
import { ThreadId } from "@loft/domain/Thread";
import { ZoneId } from "@loft/domain/Zone";
import type { Zone } from "@loft/domain/Zone";
import { onlyIn } from "@loft/domain/Zones";
import { CodingRpcs } from "@loft/plugin-coding/CodingRpcs";
import type { OfAccount } from "@loft/plugin-coding/CodingRpcs";
import { LinkId } from "@loft/plugin-coding/Link";
import { AccountId, ForgeKind } from "@loft/plugin-coding/contract/Forge";
import type { Account, MyIssue } from "@loft/plugin-coding/contract/Forge";
import { beforeAll, expect, it } from "vite-plus/test";

// The page with all open issues, on a wide window: what is on it, and how a thread about one is begun.

const zoneOf = (name: string): Zone => ({ id: ZoneId.make(name), name, isUsual: name === "personal", settings: {} });
const [HOME, WORK] = [zoneOf("personal"), zoneOf("work")];
const accountOf = (login: string, kind: string): Account => ({
  id: AccountId.make(login),
  kind: ForgeKind.make(kind),
  address: `https://${kind}.example`,
  credential: CredentialRef.make(`loft/${login}`),
  name: login,
  person: { login, name: null, avatarUrl: null, isBot: false },
  opens: [],
  problem: null,
});
const [ann, eve] = [accountOf("ann", "forge"), accountOf("eve", "tracker")];
const issue = (accountId: AccountId, repository: string, number: number, more: Partial<MyIssue> = {}): MyIssue => ({
  ref: { accountId, repository, kind: "issue", number },
  url: "",
  title: `Task ${number}`,
  author: null,
  labels: [],
  createdAt: 0,
  updatedAt: number,
  state: "open",
  why: "assigned",
  ...more,
});
const said = (accountId: AccountId, items: ReadonlyArray<MyIssue>): OfAccount<MyIssue> => ({
  accountId,
  items,
  isRead: true,
  isCurrent: true,
  isCut: false,
  isPartial: accountId === ann.id,
  problem: null,
});
const hostOf = ({ kind, address }: Account, issuesIn: "repository" | "project") => ({
  kind,
  name: kind,
  logo: "",
  address,
  issuesIn,
  pages: [],
  service: ServiceId.make(kind),
  can: ["issues" as const],
});

let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  app = await openApp(["tides", "charts"], (server) => {
    server.answer("zones.list", () => [HOME, WORK]);
    server.answer("credentials.list", () => ({
      stores: [],
      credentials: [
        { ref: ann.credential, kind: "secret", description: "", zones: onlyIn(HOME.id) },
        { ref: eve.credential, kind: "secret", description: "", zones: onlyIn(WORK.id) },
      ],
    }));
    server.answer("plugins.watch", () => [[coding]]);
    server.answerFor("coding", CodingRpcs, {
      hosts: () => [[hostOf(ann, "repository"), hostOf(eve, "project")]],
      accounts: () => ({ accounts: [ann, eve], sites: [] }),
      links: () => [
        {
          id: LinkId.make("link"),
          threadId: ThreadId.make("charts"),
          ref: { accountId: ann.id, repository: "acme/app", kind: "issue" as const, number: 3 },
          by: "agent" as const,
          isWatched: false,
          glance: null,
          problem: null,
        },
      ],
      mine: () => ({ accounts: [] }),
      lookAtMine: () => undefined,
      myIssues: () => ({
        accounts: [
          said(ann.id, [
            issue(ann.id, "acme/app", 1, { why: "own" }),
            issue(ann.id, "acme/app", 3),
            issue(ann.id, "acme/app", 2, { why: "own", hasOpenPull: true }),
          ]),
          said(eve.id, [issue(eve.id, "ABC", 7, { status: { name: "In review", stage: "doing" }, priority: "High" })]),
        ],
      }),
      lookAtMyIssues: () => undefined,
    });
  });
  window.history.pushState(null, "", "/tabs/coding/issues");
  await app.until("the list", () => listed().length > 0);
});

const main = () => document.querySelector("main");
/** The numbers of what is in a section, and the words of the first line below its title. */
const listed = () =>
  [...document.querySelectorAll("main section")].map((section) =>
    [section.getAttribute("aria-label") ?? ""].concat(
      [...section.querySelectorAll("[data-anchor]")].map((row) => row.getAttribute("data-anchor") ?? ""),
    ),
  );

it("has those of the person first, from repositories and projects, and says what a host left out", () => {
  expect(listed()).toEqual([
    ["Assigned to you or needs triage", "ABC 7", "acme/app 3"],
    ["In progress", "acme/app 2"],
    ["Backlog", "acme/app 1"],
  ]);
  const text = main()?.textContent ?? "";
  for (const words of ["ABC-7", "In review · High", "acme/app#1 · not assigned", "All repositories and projects"]) {
    expect(text).toContain(words);
  }
  expect(text).toContain("ann on forge.example: some may be missing");
  const threads = [...document.querySelectorAll("main [aria-label^='Thread:']")];
  expect(threads.map((one) => one.closest("[data-anchor]")?.getAttribute("data-anchor"))).toEqual(["acme/app 3"]);
});

it("begins a thread with the issue in the message, in a zone that has the account", async () => {
  await app.press("New thread: Task 7");
  await app.until("the start page", () => allHere("[data-start] [contenteditable=true]").length > 0);
  await app.until("the issue in the message", () => app.written().includes("ABC-7 Task 7"));
  expect(window.location.pathname).toBe("/");
  await app.until("its zone", () => document.querySelector("[data-start]")?.textContent.includes("work") === true);
});
