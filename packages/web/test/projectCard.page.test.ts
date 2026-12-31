import { agent, openApp, user } from "./app.ts";
import { coding } from "./runningPlugin.ts";

import { DEAF } from "@loft/client/finding/deaf";
import { ServiceId } from "@loft/domain/Connection";
import { CredentialRef } from "@loft/domain/Credential";
import { ThreadId } from "@loft/domain/Thread";
import { CodingRpcs } from "@loft/plugin-coding/CodingRpcs";
import { AccountId, ForgeKind, RepositoryName } from "@loft/plugin-coding/contract/Forge";
import type { Checked } from "@loft/plugin-coding/contract/Forge";
import { LinkId } from "@loft/plugin-coding/Link";
import type { Link } from "@loft/plugin-coding/Link";
import { flushSync } from "react-dom";
import { beforeAll, expect, it, vi } from "vite-plus/test";

// The card of a project that has several threads: what was last there, what needs the person, and what is left lying.

const HOUR = 3_600_000;
const GITHUB = "https://github.com";
const account = {
  id: AccountId.make("mira"),
  kind: ForgeKind.make("github"),
  address: GITHUB,
  credential: CredentialRef.make("loft/github"),
  name: "mira",
  person: { login: "mira", name: null, avatarUrl: null, isBot: false },
  opens: [],
  problem: null,
};
const pull = (thread: string, number: number, title: string, checked: Checked, isOver = false): Link => ({
  id: LinkId.make(`${thread} ${number}`),
  threadId: ThreadId.make(thread),
  ref: { accountId: account.id, repository: RepositoryName.make("acme/tides"), kind: "pull", number },
  by: "agent",
  isWatched: false,
  problem: null,
  glance: {
    title,
    url: `${GITHUB}/acme/tides/pull/${number}`,
    state: isOver ? "merged" : "open",
    head: "work",
    checked,
    reviewed: null,
    hasConflicts: false,
  },
});

let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  app = await openApp(["harbor", "elsewhere"], (server) => {
    server.answer("plugins.watch", () => [[coding]]);
    server.answerFor("coding", CodingRpcs, {
      hosts: () => [
        [
          {
            kind: account.kind,
            name: "GitHub",
            logo: "",
            address: GITHUB,
            pages: [],
            repositories: "^/(?<repository>[^/]+/[^/]+)(?=/|$)",
            service: ServiceId.make("github"),
            can: ["code" as const, "repos" as const],
          },
        ],
      ],
      accounts: () => ({ accounts: [account], sites: [] }),
      checkouts: () => [],
      links: () => [
        pull("harbor", 38, "Winter prices", "passing"),
        pull("charts", 41, "The plan of the week", "failing"),
        // Two threads may be about one.
        pull("harbor", 41, "The plan of the week", "failing"),
        pull("charts", 12, "Long merged", "passing", true),
        pull("elsewhere", 7, "Of another project", "passing"),
      ],
    });
  });
  app.know("charts", {});
  app.say("charts", "idle", [user("When?"), agent("High water is at **six**.")]);
  app.know("harbor", { updatedAt: Date.now() - 30.5 * HOUR });
  app.know("charts", { updatedAt: Date.now() - 3.5 * HOUR });
  await app.open("elsewhere");
});

const card = () => document.querySelector<HTMLElement>("[data-hover-card]");
const row = () => document.querySelector('[data-app-sidebar] [data-card="project:project of harbor"]');
const pointAt = (target: Element | null) => {
  flushSync(() => {
    (target ?? document.body).dispatchEvent(
      new PointerEvent("pointermove", { bubbles: true, pointerType: "mouse", clientX: 5, clientY: 5 }),
    );
  });
};
const comes = async () => {
  pointAt(document.body);
  await app.until("no card", () => card() === null);
  await app.until("the row of the project", () => row() !== null);
  pointAt(row());
  await app.until("the card", () => card() !== null);
};
const leads = () => [...(card()?.querySelectorAll("a") ?? [])].map(({ textContent }) => textContent);
/** What is there for a person, without what is folded. */
const shown = (part: string) => {
  const found = card()?.querySelector(`[data-card-${part}]`);
  return found?.closest("[inert]") === null ? found.textContent : "";
};

it("says of a project at rest what was last there, by one request", async () => {
  await comes();
  await app.until("what its agent said", () => leads().some((text) => text.includes("High water is at six.")));
  expect(leads()).toEqual(["charts3h", "High water is at six."]);
  // That others rest, and that it is where new ones are anyway, says nothing.
  expect(card()?.textContent).not.toMatch(/at rest|Zone/);
  expect(app.server.asked("threads.card").map(({ threadId }) => threadId)).toEqual(["charts"]);
});

it("has the open pull requests of its threads, those that failed first, and each once", async () => {
  await comes();
  await app.until("the pull requests", () => shown("counting").includes("#41"));
  expect(shown("counting")).toContain("Checks failed");
  // Space is for who writes.
  app.leaveField();
  app.key(" ");
  await app.until("all facts", () => shown("facts") !== "");
  expect(shown("counting")).toBe("");
  expect(shown("facts")).toMatch(/#41 The plan of the week.*#38 Winter prices/);
  expect(shown("facts").match(/#41/g)).toHaveLength(1);
  expect(shown("facts")).not.toMatch(/#12|#7/);
});

it("has the thread first that needs the person, with what it asks, and leads there", async () => {
  app.say("harbor", "running", [user("Go on")]);
  app.ask("harbor", "call", {
    _tag: "Questions",
    questions: [
      { name: "Lamp", question: "Which lamp?", choices: [{ label: "Red" }, { label: "Green" }], several: false },
    ],
    isAwaited: true,
  });
  await app.until("the question", () => row()?.querySelector("[aria-label='Needs you']") !== null);
  await comes();
  await app.until("what it asks", () => leads().some((text) => text.includes("Which lamp?")));
  expect(leads()[0]).toBe("harborNeeds you");
  // A press at once may be meant for something else.
  const now = performance.now.bind(performance);
  vi.spyOn(performance, "now").mockImplementation(() => now() + DEAF);
  flushSync(() => card()?.querySelector("a")?.click());
  await app.comesTo("harbor");
  vi.restoreAllMocks();
  expect(card()).toBeNull();
});
