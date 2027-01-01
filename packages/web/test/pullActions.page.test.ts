import { agent, allHere, openApp, user } from "./app.ts";
import { coding } from "./runningPlugin.ts";
import { Refused } from "./standInServer.ts";

import { ServiceId } from "@loft/domain/Connection";
import { CredentialRef } from "@loft/domain/Credential";
import { CodingRpcs } from "@loft/plugin-coding/CodingRpcs";
import { AccountId, ForgeKind, ForgeProblem } from "@loft/plugin-coding/contract/Forge";
import type { Access, Pull, ShownForge } from "@loft/plugin-coding/contract/Forge";
import { beforeAll, beforeEach, expect, it } from "vite-plus/test";

// What a person does with a pull request on its page, and what its host is told of it.

const HOST = "https://forge.example";
const personOf = (login: string) => ({ login, name: null, avatarUrl: null, isBot: false });
const account = {
  id: AccountId.make("ann"),
  kind: ForgeKind.make("fake"),
  address: HOST,
  credential: CredentialRef.make("loft/forge"),
  name: "ann",
  person: personOf("ann"),
  opens: [],
  problem: null,
};
const pullOf = (number: number, more: Partial<Pull> = {}): Pull => ({
  ref: { accountId: account.id, repository: "acme/app", kind: "pull", number },
  url: `${HOST}/acme/app/pull/${number}`,
  title: `Change ${number}`,
  author: personOf("ann"),
  labels: [],
  createdAt: 0,
  updatedAt: 0,
  state: "open",
  head: "tides",
  base: "main",
  body: "High and low",
  commit: "c0ffee1",
  commits: 1,
  files: 1,
  added: 1,
  removed: 1,
  reviewed: null,
  reviewers: [],
  assignees: [],
  merging: "possible",
  methods: ["squash"],
  checks: [],
  entries: [],
  ...more,
});

const forge: ShownForge = {
  kind: account.kind,
  name: "Fake",
  logo: "",
  address: HOST,
  pull: { name: "pull request", short: "PR", sign: "#" },
  reviews: { verdicts: ["comment", "approve", "requestChanges"], ofOwn: ["comment"] },
  pages: [],
  service: ServiceId.make("fake"),
  can: ["code", "issues"],
  issuesIn: "repository",
};
const pulls = new Map<number, Pull>();
let access: Access = "write";
/** What the host was told, in its order. */
const told: Array<readonly [string, unknown]> = [];

let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  const names = ["draft", "edit", "own", "review", "reader", "issue", "checks"];
  app = await openApp([...names, "tickets", "changes", "planning", "delivery"], (server) => {
    server.answer("plugins.watch", () => [[coding]]);
    server.answerFor("coding", CodingRpcs, {
      hosts: () => [[forge]],
      accounts: () => ({ accounts: [account], sites: [] }),
      links: () => [],
      speakers: () => [],
      opened: () => undefined,
      spoken: () => [],
      checkouts: () => [],
      mine: () => ({ accounts: [] }),
      access: () => access,
      files: () => [],
      labels: () => ["bug", "tides"].map((name) => ({ name, color: null })),
      issue: (ref) => ({
        ref,
        url: "",
        title: "High",
        author: personOf("bob"),
        labels: [],
        createdAt: 0,
        updatedAt: 0,
        state: "open" as const,
        body: "",
        assignees: [],
        entries: [],
      }),
      pull: ({ number }) => pulls.get(number) ?? pullOf(number),
      update: ({ ref, change, was }) => {
        const now = pulls.get(ref.number) ?? pullOf(ref.number);
        if (was?.body !== undefined && was.body !== now.body) {
          throw new Refused(new ForgeProblem({ reason: { _tag: "Changed" }, detail: "Somebody has changed it" }));
        }
        told.push(["update", change]);
        const { isDraft, title = now.title, body = now.body, state = now.state } = change;
        pulls.set(ref.number, {
          ...now,
          title,
          body,
          state: isDraft === undefined ? state : isDraft ? "draft" : "open",
        });
        return undefined;
      },
      rerun: ({ ref: _ref, ...wanted }) => {
        told.push(["rerun", wanted]);
        return ["unit"];
      },
      review: ({ ref: _ref, ...review }) => {
        told.push(["review", review]);
        return { refused: [], left: { body: false, comments: [] } };
      },
      merge: ({ ref: _ref, ...how }) => {
        told.push(["merge", how]);
        return "merged" as const;
      },
    });
  });
});
beforeEach(() => {
  told.length = 0;
  access = "write";
});

/** Shows a pull request beside a thread of its own. */
const show = async (thread: string, pull: Pull) => {
  const { number } = pull.ref;
  pulls.set(number, pull);
  app.say(thread, "idle", [
    user("What is open?"),
    agent(`See [@it](loft:coding/pull/ann/${pull.ref.repository}/${number}).`),
  ]);
  await app.open(thread);
  await app.press("it");
  await app.until("the pull request", () => buttons().includes("More"));
};
const labelOf = (one: Element) => one.getAttribute("aria-label") ?? one.textContent.trim();
const buttons = () => allHere("main button").map(labelOf);
const rows = () => allHere("[role=menu][data-open] [role=menuitem]").map(labelOf);
const labels = () => allHere("[role=menuitemcheckbox]");
const undo = () => allHere("button").find((one) => one.textContent === "Undo");
/** What its menu has. */
const menu = async () => {
  await app.press("More");
  await app.until("the menu", () => rows().length > 0);
  return rows();
};

it("makes a draft ready with the main button, and takes that back", async () => {
  await show("draft", pullOf(1, { state: "draft" }));
  expect(buttons()).not.toContain("Squash and merge");
  await app.press("Ready for review");
  await app.until("the merge", () => buttons().includes("Squash and merge"));
  expect(told).toEqual([["update", { isDraft: false }]]);
  await app.until("the way back", () => undo() !== undefined);
  undo()?.click();
  await app.until("the draft", () => buttons().includes("Ready for review"));
  expect(told.at(-1)).toEqual(["update", { isDraft: true }]);
});

it("makes a draft ready and merges it with one confirmation, for the commit that was seen", async () => {
  await app.press("Ready and merge");
  await app.press("Squash and merge");
  await app.until("the question", () => buttons().includes("Ready and merge?"));
  expect(told).toEqual([]);
  await app.press("Ready and merge?");
  await app.until("the merge", () => told.length > 0);
  expect(told).toEqual([["merge", { method: "squash", commit: "c0ffee1", isReady: true }]]);
});

it("keeps what the person writes as somebody else changes the description, and asks which one it is to be", async () => {
  await show("edit", pullOf(2));
  await menu();
  await app.press("Edit title and description");
  await app.fill("Description", "Mine");
  pulls.set(2, pullOf(2, { body: "Theirs" }));
  await app.press("Save");
  await app.until("both", () => buttons().includes("Keep mine"));
  expect(told).toEqual([]);
  expect(allHere("main textarea").map((field) => (field as HTMLTextAreaElement).value)).toContain("Mine");
  await app.press("Keep mine");
  await app.press("Save");
  await app.until("the change", () => told.length > 0);
  expect(told).toEqual([["update", { body: "Mine" }]]);
});

it("says that one can't approve one's own, and offers only a comment", async () => {
  await show("own", pullOf(3));
  expect(await menu()).toContain("Review…");
  await app.press("Review…");
  await app.until("the reason", () => document.body.textContent.includes("doesn't let you approve your own"));
  expect(allHere("[role=radio]")).toEqual([]);
});

it("approves for the commit that was read, and keeps what was written until then", async () => {
  await show("review", pullOf(4, { author: personOf("bob"), reviewers: [personOf("ann")] }));
  await app.press("Review");
  await app.until("the verdicts", () => allHere("[role=radio]").length === 3);
  await app.fill("What you think of it", "Well done");
  app.key("Escape");
  await app.until("the page alone", () => allHere("[role=radio]").length === 0);
  await app.press("Review");
  await app.until("the verdicts", () => allHere("[role=radio]").length === 3);
  allHere("[role=radio]")
    .find((one) => one.textContent.startsWith("Approve"))
    ?.click();
  await app.press("Send review");
  await app.until("the review", () => told.length > 0);
  expect(told).toEqual([["review", { verdict: "approve", body: "Well done", commit: "c0ffee1", comments: [] }]]);
});

it("offers who may only read nothing that the host would refuse", async () => {
  access = "read";
  await show("reader", {
    ...pullOf(5, { author: personOf("bob") }),
    ref: { ...pullOf(5).ref, repository: "sea/web" },
  });
  const all = await menu();
  expect(all).toContain("Review…");
  expect(all.filter((row) => /Edit|Close|draft/.test(row))).toEqual([]);
  expect(buttons().filter((name) => /merge|Change labels|Ask for a review/.test(name))).toEqual([]);
});

it("closes an issue and gives it a label, where its host has no workflow", async () => {
  app.say("issue", "idle", [user("What is open?"), agent("See [@it](loft:coding/issue/ann/acme/app/9).")]);
  await app.open("issue");
  await app.press("it");
  await app.until("the issue", () => buttons().includes("Change labels"));
  await app.press("Change labels");
  await app.until("the labels", () => labels().length === 2);
  labels()[1]?.click();
  await app.until("the label", () => told.length > 0);
  app.key("Escape");
  await app.until("the page alone", () => labels().length === 0);
  expect(await menu()).toContain("Close issue");
  await app.press("Close issue");
  await app.until("the end", () => told.length > 1);
  expect(told).toEqual([
    ["update", { labels: { add: ["tides"], remove: [] } }],
    ["update", { state: "closed" }],
  ]);
});

it("shows a check as running at once that is run again, though its host still says that it failed", async () => {
  const check = { description: null, url: null, took: 1, hasLog: false, canRunAgain: true };
  const checks = [
    { ...check, id: "1", name: "unit", state: "failure" as const },
    { ...check, id: "2", name: "lint", state: "success" as const },
  ];
  await show("checks", pullOf(6, { checks }));
  await app.press("Run unit again");
  await app.until("the check that runs", () => document.body.textContent.includes("1 of 2 checks is running"));
  expect(told).toEqual([["rerun", { check: "1", commit: "c0ffee1" }]]);
});

for (const [kind, from, label, to] of [
  ["issue", "tickets", "#8 High", "planning"],
  ["pull", "changes", "#8 Change 8", "delivery"],
] as const) {
  const link = `loft:coding/${kind}/ann/acme/app/8`;
  const openMenu = async (action: string) => {
    app.say(from, "idle", [user("What is open?"), agent(`See [@${label}](${link}).`)]);
    await app.open(from);
    await app.press(label);
    await app.until("the item", () => buttons().includes("More"));
    expect(await menu()).toContain(action);
    await app.press(action);
  };

  it(`starts a thread about the ${kind} from its tab in a project`, async () => {
    await openMenu("New thread");
    await app.until("the new message", () => allHere("[data-start] [contenteditable=true]").length > 0);
    expect(app.written()).toContain(label);
  });

  it(`adds the ${kind} to the chosen thread's draft without sending it`, async () => {
    app.say(to, "idle", [user("Earlier"), agent("Answer")]);
    await app.open(to);
    await app.write("Look at this");
    await app.press("Edit from here");
    await app.until("editing", () => app.written() === "Earlier");
    await app.write("Another thought");

    await openMenu("Send to thread…");
    await app.fill("Find a thread", to);
    await app.until("one match", () => allHere('[aria-label="Threads and projects"] [role=option]').length === 1);
    app.key("Enter");
    await app.comesTo(to);
    await app.until("the reply draft", () => app.written().includes(label));

    await app.press("Edit from here");
    await app.until("the saved edit", () => app.written().includes("Another thought"));
    await app.press("Cancel editing");
    await app.until("the mention", () => app.written().includes(label));

    const sent = () => app.server.asked("threads.send").find(({ threadId }) => threadId === to);
    expect(sent()).toBeUndefined();
    app.send();
    await app.until("the message", () => sent() !== undefined);
    expect(sent()?.message.text).toContain("Look at this");
    expect(sent()?.message.text).toContain(`[@${label}](${link})`);
  });
}
