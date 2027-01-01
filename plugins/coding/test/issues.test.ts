import type { Thread } from "@loft/domain/Thread";
import { passing, waitUntil } from "@loft/domain/testing/waiting";
import { afterEach, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import {
  CODE_ADDRESS,
  MIXED_ADDRESS,
  STRANGER,
  TRACKER_ADDRESS,
  aPull,
  adapter,
  anIssue,
  codeHost,
  comment,
  issues,
  merged,
  mixedHost,
  ownIssues,
  pulls,
  resetForge,
  searches,
  trackerHost,
} from "../src/testing/fakeForge.ts";
import { makeCoding } from "./codingHost.ts";
import type { Coding } from "./codingHost.ts";

// That a person is asked before an agent changes an issue is in `forges.test.ts` of the server.

afterEach(resetForge);

const textOf = (coding: Coding, thread: Thread, name: string, input: object = {}) =>
  Effect.map(coding.use(thread, name, input), ({ text }) => text);
/** What a thread is about, once that are so many. */
const linked = (coding: Coding, thread: Thread, count = 1) =>
  coding
    .linksOf(thread, `${count} links`, ({ length }) => length >= count)
    .pipe(
      Effect.map((all) => all.map(({ ref, by }) => `${ref.repository} ${ref.kind} ${ref.number} ${by}`).toSorted()),
    );
/** The same after several rounds, in which more could have come. */
const linkedLater = (coding: Coding, thread: Thread) =>
  Effect.andThen(coding.itemsOf(thread).pipe(passing("3 minutes")), linked(coding, thread, 0));

it.effect("finds the issue whose key is in the branch, and takes nothing else for a key", () =>
  Effect.gen(function* () {
    issues.set(12, anIssue(12, { title: "Encoding" }));
    // This one would be there, if only its project were.
    issues.set(8, anIssue(8));
    const coding = yield* makeCoding();
    const { thread } = yield* coding.working("feature/abc-12-read-utf-8", trackerHost);
    expect(yield* linked(coding, thread)).toEqual(["ABC issue 12 branch"]);
    expect(JSON.parse(yield* textOf(coding, thread, "issues__read"))).toMatchObject({
      issue: "ABC-12",
      title: "Encoding",
      status: "To Do",
      priority: "High",
      canMoveTo: [
        { status: "In Progress", by: "Start" },
        { status: "Done", by: "Finish" },
      ],
    });
    expect(yield* linkedLater(coding, thread)).toEqual(["ABC issue 12 branch"]);
  }),
);

it.effect("finds the issues that a pull request names in its title, as a person links that and no agent works", () =>
  Effect.gen(function* () {
    issues.set(13, anIssue(13));
    pulls.set(7, aPull(7, { head: "quick-fix", title: "ABC-13: read UTF-8, as in RFC-3629 and ABC-99" }));
    const coding = yield* makeCoding();
    const { thread, account } = yield* coding.working(undefined, adapter, trackerHost);
    expect(yield* linkedLater(coding, thread)).toEqual([]);
    yield* coding.links.add(
      thread.id,
      { accountId: account.id, repository: "acme/app", kind: "pull", number: 7 },
      "person",
    );
    expect(yield* linked(coding, thread, 2)).toEqual(["ABC issue 13 branch", "acme/app pull 7 person"]);
  }),
);

it.effect("unlinks a watched issue until the thread deliberately watches it again", () =>
  Effect.gen(function* () {
    issues.set(12, anIssue(12));
    const coding = yield* makeCoding();
    const { thread } = yield* coding.working("ABC-12", trackerHost);
    yield* linked(coding, thread);
    const [link] = yield* coding.links.ofThread(thread.id);
    const { id } = yield* Effect.fromNullishOr(link);
    const issue = "ABC-12";
    yield* coding.use(thread, "issues__watch", { issue, note: "Continue", on: ["closed"] });
    const list = Effect.map(textOf(coding, thread, "issues__list_links"), (text) => JSON.parse(text));
    expect(yield* list).toMatchObject({
      links: [{ id, name: issue, isWatched: true, note: "Continue", on: ["closed"] }],
    });
    yield* coding.use(thread, "issues__unlink", { id });
    yield* coding.settle(thread);
    expect(yield* linkedLater(coding, thread)).toEqual([]);
    expect(yield* list).toEqual({ links: [] });

    yield* coding.use(thread, "issues__watch", { issue, note: "Again" });
    expect(yield* list).toMatchObject({ links: [{ name: issue, isWatched: true, note: "Again", on: "all" }] });
  }),
);

it.effect("finds the pull request on a host without issues, and its issue on a tracker beside it", () =>
  Effect.gen(function* () {
    pulls.set(7, aPull(7, { head: "abc-12-login" }));
    issues.set(12, anIssue(12));
    const coding = yield* makeCoding();
    const { thread } = yield* coding.working("abc-12-login", codeHost, trackerHost);
    expect(yield* linked(coding, thread, 2)).toEqual(["ABC issue 12 branch", "acme/app pull 7 branch"]);
    const read = yield* textOf(coding, thread, "pulls__read", { pull: `${CODE_ADDRESS}/acme/app/pull/7` });
    expect(JSON.parse(read)).toMatchObject({ pull: "acme/app#7" });
    expect(yield* textOf(coding, thread, "issues__list")).toContain("Say which one is meant");
  }),
);

it.effect("tells pull requests in repositories from issues in projects on the same host", () =>
  Effect.gen(function* () {
    pulls.set(7, aPull(7, { head: "abc-12-login" }));
    issues.set(12, anIssue(12));
    const coding = yield* makeCoding();
    const { thread } = yield* coding.working("abc-12-login", mixedHost);
    expect(yield* linked(coding, thread, 2)).toEqual(["ABC issue 12 branch", "acme/app pull 7 branch"]);
    const read = (name: string, input?: object) =>
      Effect.map(textOf(coding, thread, name, input), (text) => JSON.parse(text));
    expect(yield* read("pulls__read")).toMatchObject({ pull: "acme/app#7" });
    expect(yield* read("pulls__list")).toMatchObject([{ pull: "acme/app#7" }]);
    expect(yield* read("issues__read")).toMatchObject({ issue: "ABC-12" });
    expect(yield* read("issues__list", { repository: "ABC" })).toMatchObject([{ issue: "ABC-12" }]);
    // The repository that is checked out has none.
    expect(yield* textOf(coding, thread, "issues__list")).toContain("Say which one is meant");
  }),
);

it.effect("does not merge the pull request with the number of an issue whose address it was given", () =>
  Effect.gen(function* () {
    pulls.set(12, aPull(12));
    issues.set(12, anIssue(12));
    const coding = yield* makeCoding();
    const { thread } = yield* coding.working(undefined, mixedHost);
    const merge = yield* coding.use(thread, "pulls__merge", { pull: `${MIXED_ADDRESS}/browse/ABC-12` });
    const read = yield* coding.use(thread, "issues__read", { issue: `${MIXED_ADDRESS}/acme/app/pull/12` });
    expect(merge.text).toContain("the address of an issue, and not of a pull request");
    expect(read.text).toContain("the address of a pull request, and not of an issue");
    expect(merged).toEqual([]);
  }),
);

it.effect("offers only the tools for what the hosts of a thread have", () =>
  Effect.gen(function* () {
    const coding = yield* makeCoding();
    const [onTracker, onForge, onCode] = [
      yield* coding.working(undefined, trackerHost),
      yield* coding.working(),
      yield* coding.working(undefined, codeHost),
    ];
    const has = ({ thread }: typeof onForge) =>
      Effect.filter(["pulls__list", "issues__list", "issues__move"], (name) => coding.hasTool(thread, name));
    expect([yield* has(onTracker), yield* has(onForge), yield* has(onCode)]).toEqual([
      ["issues__list", "issues__move"],
      ["pulls__list", "issues__list"],
      ["pulls__list"],
    ]);
    expect(yield* textOf(coding, onTracker.thread, "issues__list", { repository: "abc" })).toBe("[]");
    expect(yield* textOf(coding, onForge.thread, "issues__read", { issue: "ABC-12" })).toContain(
      "no account on a host with projects",
    );
  }),
);

it.effect("wakes a thread by what others do to an issue, but not by what it did itself", () =>
  Effect.gen(function* () {
    issues.set(12, anIssue(12));
    const coding = yield* makeCoding();
    const { thread } = yield* coding.working(undefined, trackerHost);
    const issue = "ABC-12";
    yield* coding.use(thread, "issues__watch", { issue, note: "Tell me" });
    const moved = yield* textOf(coding, thread, "issues__move", { issue, to: "In Progress" });
    const assigned = yield* textOf(coding, thread, "issues__assign", { issue, to: "me" });
    yield* coding.use(thread, "issues__comment", { issue, text: "I begin" });
    expect(JSON.parse(moved)).toEqual({ status: "In Progress" });
    expect(JSON.parse(assigned)).toEqual({ assigned: "loft" });
    expect(yield* coding.itemsOf(thread).pipe(passing("3 minutes"))).toEqual([]);

    const now = issues.get(12) ?? anIssue(12);
    issues.set(12, {
      ...now,
      status: { name: "In Review", stage: "doing" },
      assignees: [{ login: "bob", name: null, avatarUrl: null, isBot: false }],
      entries: [...now.entries, { _tag: "Said", comment: comment("from-bob", "Mine now") }],
    });
    const told = yield* coding.itemsOf(thread).pipe(
      passing("10 seconds"),
      waitUntil("something to wake it", ({ length }) => length > 0),
    );
    expect(told).toMatchObject([
      {
        wakes: true,
        item: {
          data: {
            name: issue,
            note: "Tell me",
            status: { name: "In Review" },
            news: {
              happened: ["status changed from In Progress to In Review", "assigned to bob", "a new comment"],
              comments: [{ by: "bob", text: "Mine now" }],
            },
          },
        },
      },
    ]);
  }),
);

it.effect("can wait for an issue to close without waking on its comments", () =>
  Effect.gen(function* () {
    issues.set(12, anIssue(12));
    const coding = yield* makeCoding();
    const { thread } = yield* coding.working(undefined, trackerHost);
    yield* coding.use(thread, "issues__watch", { issue: "ABC-12", note: "Continue", on: ["closed"] });
    const now = anIssue(12, { entries: [{ _tag: "Said", comment: comment("c", "Soon") }] });
    issues.set(12, now);
    expect(yield* coding.itemsOf(thread).pipe(passing("3 minutes"))).toEqual([]);
    issues.set(12, { ...now, state: "closed" });
    expect(yield* coding.itemsOf(thread).pipe(passing("3 minutes"))).toMatchObject([
      { wakes: true, item: { data: { note: "Continue", news: { happened: ["closed"] } } } },
    ]);
  }),
);

it.effect("creates issues, which the thread is about then, and searches in the words of the host", () =>
  Effect.gen(function* () {
    const coding = yield* makeCoding();
    const { thread } = yield* coding.working(undefined, adapter, trackerHost);
    const ask = (name: string, input: object) => textOf(coding, thread, name, input);
    const created = yield* ask("issues__create", { repository: "ABC", title: "New one", body: "" });
    const found = yield* ask("issues__search", { isMine: true, text: "one" });
    yield* ask("issues__search", { query: "sprint is EMPTY", text: "one" });
    const away = yield* ask("issues__create", { repository: "../user", title: "x", body: "" });
    expect(JSON.parse(created)).toEqual({ issue: "ABC-100", url: `${TRACKER_ADDRESS}/browse/ABC-100` });
    expect(away).toContain('"../user" is not the name of a repository');
    expect(yield* linked(coding, thread)).toEqual(["ABC issue 100 agent"]);
    expect(JSON.parse(found)).toMatchObject([{ issue: "ABC-100", status: "To Do", type: "Task" }]);
    expect(searches).toEqual([{ isMine: true, text: "one", state: "open" }, { query: "sprint is EMPTY" }]);
  }),
);

it.effect("creates and finds issues in a repository with the same tools, and says what was left out", () =>
  Effect.gen(function* () {
    const coding = yield* makeCoding();
    const { thread } = yield* coding.working("main");
    const ask = (name: string, input: object) => textOf(coding, thread, name, input);
    const create = (more: object) => ask("issues__create", { title: "High tide", body: "", ...more });
    const created = yield* create({ labels: ["Tides"], assignees: ["me", STRANGER] });
    yield* create({ repository: "acme/app", title: "Low water" });
    const refused = [yield* create({ priority: "High" }), yield* create({ labels: ["e2e"] })];
    const found = yield* ask("issues__search", { text: "tide" });
    const query = yield* ask("issues__search", { query: "sprint is EMPTY" });
    expect(JSON.parse(created)).toEqual({
      issue: "acme/app#1",
      url: "https://forge.example/acme/app/issues/1",
      refused: ["stranger was not assigned"],
    });
    expect(refused).toEqual([
      expect.stringContaining("no `type`, `parent` or `priority`"),
      expect.stringContaining("Near it are: needs-e2e"),
    ]);
    expect(ownIssues.size).toBe(2);
    expect(JSON.parse(found)).toMatchObject([{ issue: "acme/app#1", labels: ["tides"], assigned: ["loft"] }]);
    expect(query).toContain("no account on an issue tracker");
    expect(yield* linked(coding, thread, 2)).toEqual(["acme/app issue 1 agent", "acme/app issue 2 agent"]);
  }),
);

it.effect("changes an issue, and leaves its status and whose it is to the workflow", () =>
  Effect.gen(function* () {
    issues.set(12, anIssue(12));
    const coding = yield* makeCoding();
    const { thread } = yield* coding.working(undefined, trackerHost);
    const update = (wanted: object) => textOf(coding, thread, "issues__update", { issue: "ABC-12", ...wanted });
    const changed = yield* update({ title: "High tide", labels: { add: ["tides"] } });
    // There any word is a label, also one that nobody has used, or uses any more.
    yield* update({ labels: { add: ["Never used"], remove: ["tides"] } });
    const again = yield* update({ labels: { add: ["tides"] } });
    const refused = [yield* update({ state: "closed" }), yield* update({ assignees: { add: ["me"] } })];
    expect(JSON.parse(changed)).toMatchObject({
      issue: "ABC-12",
      title: "High tide",
      status: "To Do",
      labels: ["tides"],
    });
    expect(JSON.parse(again)).toMatchObject({ labels: ["Never used", "tides"] });
    expect(refused).toEqual([expect.stringContaining("issues__move"), expect.stringContaining("issues__move")]);
    expect(issues.get(12)).toMatchObject({ state: "open", assignees: [] });
  }),
);
