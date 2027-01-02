import { openApp } from "./app.ts";
import { agent, user } from "./conversations.ts";
import { coding } from "./runningPlugin.ts";
import { Refused } from "./standInServer.ts";

import { ServiceId } from "@loft/domain/Connection";
import { CredentialRef } from "@loft/domain/Credential";
import { ThreadId } from "@loft/domain/Thread";
import { stays } from "@loft/domain/testing/waiting";
import { ZoneId } from "@loft/domain/Zone";
import type { Zone } from "@loft/domain/Zone";
import { onlyIn } from "@loft/domain/Zones";
import { CodingRpcs } from "@loft/plugin-coding/CodingRpcs";
import { LinkId } from "@loft/plugin-coding/Link";
import { AccountId, ForgeKind, ForgeProblem } from "@loft/plugin-coding/contract/Forge";
import type { PullItem, PullState } from "@loft/plugin-coding/contract/Forge";
import type { FoundItem } from "@loft/plugin-coding/contract/finding";
import type { TiptapEditorHTMLElement } from "@tiptap/core";
import * as Effect from "effect/Effect";
import { flushSync } from "react-dom";
import { beforeAll, beforeEach, expect, it } from "vite-plus/test";

// `#` in the message field: when it is a sign, what it offers from several repositories, and what a host is asked.

const HOST = "https://forge.example";
const zoneOf = (name: string): Zone => ({ id: ZoneId.make(name), name, isUsual: name === "personal", settings: {} });
const [HOME, WORK] = [zoneOf("personal"), zoneOf("work")];
const accountOf = (login: string) => ({
  id: AccountId.make(login),
  kind: ForgeKind.make("fake"),
  address: HOST,
  credential: CredentialRef.make(`loft/${login}`),
  name: login,
  person: { login, name: null, avatarUrl: null, isBot: false },
  opens: [],
  problem: null,
});
const [ann, bot] = [accountOf("ann"), accountOf("bot")];
const tracker = { ...accountOf("tracker"), kind: ForgeKind.make("tracker"), address: "https://tracker.example" };

const found = (repository: string, number: number, title: string, state: PullState = "open"): FoundItem => ({
  ref: { accountId: ann.id, repository, kind: "pull", number },
  url: "",
  title,
  author: null,
  labels: [],
  updatedAt: number,
  state,
});
const inList = (repository: string, number: number, title: string): PullItem => ({
  ...found(repository, number, title),
  createdAt: 0,
  head: "change",
  base: "main",
});
const link = (number: number, title: string) => ({
  id: LinkId.make(`link ${number}`),
  threadId: ThreadId.make("tides"),
  ref: { accountId: ann.id, repository: "acme/app", kind: "pull" as const, number },
  by: "agent" as const,
  isWatched: false,
  glance: {
    title,
    url: "",
    state: "draft" as const,
    head: null,
    checked: null,
    reviewed: null,
    hasConflicts: false,
  },
  problem: null,
});
const asMine = (accountId: AccountId, repository: string, number: number, title: string) => ({
  accountId,
  items: [
    {
      ...found(repository, number, title),
      ref: { accountId, repository, kind: "pull" as const, number },
      head: null,
      merging: "unknown" as const,
      why: "own" as const,
    },
  ],
  isRead: true,
  isCurrent: true,
  isCut: false,
  isPartial: false,
  problem: null,
});

/** What the host was asked of numbers and words, one after another, and what it refuses. */
const asked: Array<string> = [];
let refuses = false;
const answerOr = <A>(what: string, answer: A): A => {
  asked.push(what);
  if (refuses) {
    throw new Refused(new ForgeProblem({ reason: { _tag: "Unavailable" }, detail: "Try again in a minute." }));
  }
  return answer;
};
const OVER: ReadonlyArray<FoundItem> = [
  found("acme/app", 344, "Search by number", "merged"),
  found("acme/docs", 344, "Say how to search"),
];

let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  app = await openApp(["tides", "lights"], (server) => {
    server.answer("zones.list", () => [HOME, WORK]);
    server.answer("credentials.list", () => ({
      stores: [],
      credentials: [
        { ref: ann.credential, kind: "secret", description: "", zones: onlyIn(HOME.id) },
        { ref: tracker.credential, kind: "secret", description: "", zones: onlyIn(HOME.id) },
        { ref: bot.credential, kind: "secret", description: "", zones: onlyIn(WORK.id) },
      ],
    }));
    server.answer("plugins.watch", () => [[coding]]);
    server.answerFor("coding", CodingRpcs, {
      hosts: () => [
        [
          {
            kind: ann.kind,
            name: "Fake",
            logo: "",
            address: HOST,
            pull: { name: "pull request", short: "PR", sign: "#" },
            issuesIn: "repository" as const,
            pages: [],
            service: ServiceId.make("fake"),
            can: ["code" as const, "searches" as const],
          },
          {
            kind: tracker.kind,
            name: "Tracker",
            logo: "",
            address: tracker.address,
            issuesIn: "project" as const,
            pages: [],
            service: ServiceId.make("tracker"),
            can: ["issues" as const, "searches" as const],
          },
        ],
      ],
      accounts: () => ({ accounts: [ann, bot, tracker], sites: [] }),
      links: () => [link(7, "Draw the tides")],
      opened: () => undefined,
      spoken: () => [],
      checkouts: () => [],
      repositories: ({ projectId }) =>
        (projectId === "project of lights" ? ["acme/slow"] : ["acme/app", "acme/docs"]).map((repository) => ({
          address: HOST,
          repository,
          accountId: ann.id,
          accounts: [{ id: ann.id, access: "write" as const }],
          problem: null,
        })),
      mine: () => ({
        accounts: [asMine(ann.id, "sea/web", 3, "Show the sea"), asMine(bot.id, "work/secret", 5, "Show secrets")],
      }),
      myIssues: () => ({ accounts: [] }),
      lookAtMine: () => undefined,
      pulls: ({ repository }) =>
        repository === "acme/app"
          ? [inList(repository, 7, "Draw the tides"), inList(repository, 9, "Show charts")]
          : repository === "acme/docs"
            ? [inList(repository, 8, "Show manuals")]
            : [],
      numbered: ({ repository, number }) =>
        answerOr(
          `${repository}#${number}`,
          OVER.filter(({ ref }) => ref.repository === repository && ref.number === number),
        ),
      find: ({ text, kind, repositories, inTitle }) =>
        answerOr(`${kind} ${text} in ${repositories.join(", ") || "any"}${inTitle === true ? " by title" : ""}`, {
          total: 1,
          isPartial: false,
          unused: [],
          items: [found("acme/app", 90, "Shown long ago", "closed")],
        }),
    });
  });
  for (const name of ["tides", "lights"]) {
    app.say(name, "idle", [user("Hello"), agent("Hello.")]);
  }
  app.enter("tides", HOME.id);
  app.enter("lights", HOME.id);
  await app.open("tides");
});

/** The one that is written in: behind it, another thread may have its own. */
const field = () => document.activeElement?.closest<TiptapEditorHTMLElement>("[contenteditable=true]") ?? null;
/** Types as with a keyboard: letter by letter, each of which may mean something to the editor. */
const type = (text: string) => {
  const view = field()?.editor?.view;
  if (view === undefined) {
    throw new Error("There is no message field");
  }
  for (const letter of text) {
    flushSync(() => {
      const { from, to } = view.state.selection;
      const insert = () => view.state.tr.insertText(letter, from, to);
      if (view.someProp("handleTextInput", (handle) => handle(view, from, to, letter, insert)) !== true) {
        view.dispatch(insert());
      }
    });
  }
};
const rows = () => [...document.querySelectorAll("[role=listbox] [role=option]")].map(({ textContent }) => textContent);
const offers = (...wanted: ReadonlyArray<string>) =>
  app
    .until("these rows", () => rows().join("\n") === wanted.join("\n"))
    .catch(() => {
      expect(rows()).toEqual(wanted);
    });
/** What the host was asked by the time that it would have been. */
const askedLater = () => Effect.runPromise(stays((all) => all === 0)(Effect.sync(() => asked.length)));

beforeEach(() => {
  asked.length = 0;
  refuses = false;
  app.focusMessage();
  flushSync(() => {
    field()?.editor?.commands.clearContent(true);
  });
});

it("offers at once what the thread is about, and below it what was changed last in the project", async () => {
  type("#");
  await offers("Draft#7 Draw the tidesacme/app", "Open#9 Show chartsacme/app", "Open#8 Show manualsacme/docs");
  // No number and no words were typed, so nothing was asked for them.
  expect(asked).toEqual([]);
});

it("finds a number that is over in each repository, and writes the mention that an agent can read", async () => {
  type("see #344");
  await offers("Merged#344 Search by numberacme/app", "Open#344 Say how to searchacme/docs");
  expect(asked.toSorted()).toEqual(["acme/app#344", "acme/docs#344"]);
  app.key("Enter", { on: field() });
  await app.until("the mention", () => app.written().includes("#344 Search by number"));
  expect(app.server.asked("threads.send")).toHaveLength(0);
  app.send();
  await app.until("the message", () => app.server.asked("threads.send").length === 1);
  expect(JSON.stringify(app.server.asked("threads.send")[0])).toContain(
    "see [@#344 Search by number](loft:coding/pull/ann/acme/app/344)",
  );
});

it("asks nobody for a number that is known, and takes the repository before the sign with it", async () => {
  type("sea/web#3");
  await offers("Open#3 Show the seasea/web");
  expect(await askedLater()).toBe(0);
  app.key("Enter", { on: field() });
  await app.until("the mention", () => app.written().endsWith("#3 Show the sea "));
  expect(app.written()).not.toContain("sea/web");
});

it("searches titles once somebody pauses, below what is known, and offers nothing of another zone", async () => {
  type("#show");
  await offers(
    "Open#9 Show chartsacme/app",
    "Open#8 Show manualsacme/docs",
    "Open#3 Show the seasea/web",
    "Closed#90 Shown long agoacme/app",
  );
  expect(asked.toSorted()).toEqual(["issue show in any by title", "pull show in acme/app, acme/docs by title"]);
});

it("sends what was typed while the host is slow, or refuses", async () => {
  const before = app.server.asked("threads.send").length;
  app.server.withhold("coding/numbered");
  type("#346");
  await app.until("the question", () =>
    app.server.heard().some(({ tag, payload }) => tag === "coding/numbered" && JSON.stringify(payload).includes("346")),
  );
  expect(rows()).toEqual([]);
  app.key("Enter", { on: field() });
  await app.until("the first message", () => app.server.asked("threads.send").length === before + 1);
  expect(JSON.stringify(app.server.asked("threads.send").at(-1))).toContain('"#346"');
  app.server.giveNow("coding/numbered");

  refuses = true;
  type("#345");
  await app.until(
    "what went wrong",
    () => document.querySelector("[role=listbox]")?.textContent.includes("Try again") === true,
  );
  expect(rows()).toEqual([]);
  app.send();
  await app.until("the message", () => app.server.asked("threads.send").length === before + 2);
  expect(JSON.stringify(app.server.asked("threads.send").at(-1))).toContain('"#345"');
});

it("leaves headings, colors, words and addresses what they are", async () => {
  for (const text of ["a#9", "##", "#fff", "https://forge.example/acme/app#9", "(#9", "far#9"]) {
    flushSync(() => {
      field()?.editor?.commands.clearContent(true);
    });
    type(text);
    expect([text, rows()]).toEqual([text, []]);
  }
  expect(await askedLater()).toBe(0);
  expect(rows()).toEqual([]);

  flushSync(() => {
    field()?.editor?.commands.clearContent(true);
  });
  type("# Plan");
  await app.until("the heading", () => field()?.querySelector("h1")?.textContent === "Plan");
});

it("leaves the text as it is after Escape, and in code", async () => {
  type("#9");
  await offers("Open#9 Show chartsacme/app");
  expect(field()?.querySelector(".suggestion")?.textContent).toBe("#9");
  app.key("Escape", { on: field() });
  await offers();
  expect(app.written()).toBe("#9");
  flushSync(() => {
    field()?.editor?.chain().clearContent(true).setCodeBlock().run();
  });
  type("#9");
  expect(rows()).toEqual([]);
});

it("searches one host while the lists of another are on their way", async () => {
  app.server.withhold("coding/pulls");
  await app.open("lights");
  app.focusMessage();
  type("#beacon");
  await app.until("the search", () => asked.includes("issue beacon in any by title"));
  // Its own lists may have it, so this host is not searched before.
  expect(asked).toHaveLength(1);
  app.server.giveNow("coding/pulls");
  await app.until("the other search", () => asked.includes("pull beacon in acme/slow by title"));
});

it("is no sign where no plugin offers for it", async () => {
  app.server.tell("plugins.watch", [[]]);
  await app.until("the plugin to be gone", () => {
    flushSync(() => {
      field()?.editor?.commands.clearContent(true);
    });
    type("#9");
    // Else the editor marks what follows a sign.
    return field()?.querySelector(".suggestion") === null;
  });
  expect(app.written()).toBe("#9");
});
