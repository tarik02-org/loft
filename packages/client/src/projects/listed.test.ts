import { PluginId } from "@loft/domain/Plugin";
import { CallId } from "@loft/domain/CallId";
import { ProjectId } from "@loft/domain/Project";
import type { Project } from "@loft/domain/Project";
import { projectOf, threadOf } from "@loft/domain/testing/threads";
import { ThreadId } from "@loft/domain/Thread";
import type { Thread } from "@loft/domain/Thread";
import { expect, it } from "vite-plus/test";

import { waitingIn } from "#/projects/waiting.ts";
import { leadOfRow, nameOf, standAmong, standIn } from "#/projects/listed.ts";
import { isFailedWorking, standOf, standWords, whileUnsure } from "#/projects/standing.ts";
import { treesOf } from "#/projects/threadList.ts";
import type { Branch } from "#/projects/threadList.ts";

const by = (id: string) => ({ threadId: ThreadId.make(id), callId: CallId.make("call"), isAwaited: true });
const inside = (id: string, parent: string, more: Partial<Project> = {}) =>
  projectOf(id, { parentId: ProjectId.make(parent), name: id, ...more });
const thread = (id: string, projectId: string, more: Partial<Thread> = {}) =>
  threadOf(id, { projectId: ProjectId.make(projectId), title: id, ...more });

const listed = (projects: ReadonlyArray<Project>, threads: ReadonlyArray<Thread>): ReadonlyArray<Branch> => {
  const { open, done } = treesOf(
    {
      projects,
      threads,
      older: [],
      requests: [],
      subscriptions: [],
      waits: [],
      outcomes: [],
      zones: [],
      settings: {},
    },
    1,
  );
  return [...open, ...done];
};
type Drawn = string | readonly [string, ReadonlyArray<Drawn>];
const drawn = (branch: Branch): Drawn => {
  const name = branch.isProject ? `[${nameOf(branch)}]` : nameOf(branch);
  return branch.children.length === 0 ? name : [name, branch.children.map(drawn)];
};
const only = (rows: ReadonlyArray<Branch>): Branch => {
  const [row] = rows;
  if (row === undefined) {
    throw new Error("There is no row");
  }
  return row;
};

const shop = [
  projectOf("shop", { name: "shop", isNamed: true }),
  inside("checkout", "shop"),
  inside("prices", "shop"),
  inside("stock", "shop"),
];
const threads = [
  thread("plan", "shop"),
  thread("map", "shop"),
  thread("texts", "shop", { startedBy: by("plan") }),
  thread("checkout", "checkout", { startedBy: by("plan") }),
  thread("prices", "prices", { startedBy: by("plan") }),
  thread("stock", "stock"),
];

it("has a row for each project and each thread alone in its own, and none for the threads of a project", () => {
  expect(listed(shop, threads).map(drawn)).toEqual([["[shop]", ["checkout", "prices", "stock"]]]);
});

it("is a thread with what its agent has started below it, until there is a second one beside it", () => {
  const made = [projectOf("shop", { name: "shop" }), inside("checkout", "shop")];
  const plan = threads.filter(({ id }) => id === "plan" || id === "checkout");
  expect(listed(made, plan).map(drawn)).toEqual([["plan", ["checkout"]]]);
  expect(listed(made, [...plan, thread("second", "shop")]).map(drawn)).toEqual([["[shop]", ["checkout"]]]);
});

it("has the name that a person gave it, and is no project by that as long as it has one thread", () => {
  const made = [projectOf("shop", { name: "Harbour shop", isNamed: true })];
  expect(listed(made, [thread("plan", "shop")]).map(drawn)).toEqual(["Harbour shop"]);
  expect(listed(made, [thread("plan", "shop"), thread("map", "shop")]).map(drawn)).toEqual(["[Harbour shop]"]);
});

/** The shop with some of its threads as they are said here. */
const shopWith = (...changed: ReadonlyArray<Thread>): Branch =>
  only(
    listed(
      shop,
      threads.map((one) => changed.find(({ id }) => id === one.id) ?? one),
    ),
  );

it("leads to the thread that needs the person, from there to the next, and else to where they were in the project", () => {
  const failed = { state: "failed", unread: true } as const;
  const row = shopWith(
    thread("map", "shop", { ...failed, updatedAt: 5 }),
    thread("plan", "shop", { ...failed, updatedAt: 2 }),
  );
  expect(standIn(row, {}, 1)?.state).toBe("failed");
  expect(leadOfRow(row, {})).toBe("plan");
  expect(leadOfRow(row, { threadId: "plan" })).toBe("map");
  expect(leadOfRow(row, { threadId: "map" })).toBe("plan");
  expect(leadOfRow(shopWith(), {})).toBeUndefined();
  expect(row.children.map((one) => leadOfRow(one, {}))).toEqual(["checkout", "prices", "stock"]);
});

it("tells what goes on below a row apart from what goes on in it", () => {
  const row = shopWith(thread("stock", "stock", { state: "failed", unread: true }));
  expect(standIn(row, {}, 1)).toBeUndefined();
  expect(standAmong(row.children, {}, 1)?.state).toBe("failed");
});

it("does not tell of what the person looks at", () => {
  const row = shopWith(thread("map", "shop", { unread: true }));
  expect(standIn(row, {}, 1)).toMatchObject({ state: "idle", unread: true });
  expect(standIn(row, { threadId: "map" }, 1)).toBeUndefined();
});

const says = (known: Parameters<typeof standOf>[0]) => standOf(known)?.state;
it("does not turn unread into completion", () => {
  expect(says({ mark: "failed" })).toBe("failed");
  expect(says({ mark: "hasFailed" })).toBe("failed");
  expect(says({ listening: "cannot" })).toBe("needsYou");
  expect(says({ mark: "unread", listening: "hears" })).toBe("listening");
  expect(says({ mark: "failedRunning" })).toBe("failedWorking");
  expect(says({ mark: "running" })).toBe("working");
  expect(says({ listening: "hears" })).toBe("listening");
  expect(says({ mark: "asks" })).toBeUndefined();
  expect(says({})).toBeUndefined();
});

it("surfaces a failed thread with a running subagent on standalone and project rows", () => {
  const sub = (id: string, parentId: string, state: Thread["state"], projectId = "shop") =>
    thread(id, projectId, { parent: { threadId: ThreadId.make(parentId), callId: CallId.make("c") }, state });

  // Standalone thread row: failed + running subagent (unseen vs seen vs open).
  const alone = [projectOf("solo", { name: "solo" })];
  const unseenRow = only(
    listed(alone, [
      thread("lead", "solo", { state: "failed", unread: true }),
      sub("helper", "lead", "running", "solo"),
    ]),
  );
  const unseenStand = standIn(unseenRow, {}, 1);
  expect(unseenStand?.state).toBe("failedWorking");
  expect(isFailedWorking(unseenStand)).toBe(true);
  expect(unseenStand && standWords(unseenStand, 1)).toBe("The last turn failed, subagent still working");

  // While viewing the failed thread, it still shows failedWorking rather than healthy working.
  const openStand = standIn(unseenRow, { threadId: "lead" }, 1);
  expect(openStand?.state).toBe("failedWorking");
  expect(isFailedWorking(openStand)).toBe(true);
  expect(openStand && standWords(openStand, 1)).toBe("The last turn failed, subagent still working");

  // Seen failure with nested running subagent.
  const seenRow = only(
    listed(alone, [
      thread("lead", "solo", { state: "failed", unread: false }),
      sub("mid", "lead", "idle", "solo"),
      sub("deep", "mid", "running", "solo"),
    ]),
  );
  const seenStand = standIn(seenRow, {}, 1);
  expect(seenStand?.state).toBe("failedWorking");
  expect(isFailedWorking(seenStand)).toBe(true);

  // Project row: a failed thread with a running subagent wins over a healthy running thread.
  const projectRow = only(
    listed(shop, [
      ...threads.filter(({ id }) => id !== "plan" && id !== "map"),
      thread("plan", "shop", { state: "running" }),
      thread("map", "shop", { state: "failed", unread: false }),
      sub("map-sub", "map", "running"),
    ]),
  );
  const projectStand = standIn(projectRow, {}, 1);
  expect(projectStand?.state).toBe("failedWorking");
  expect(isFailedWorking(projectStand)).toBe(true);

  // While offline/unsure, live subagent work is withheld: failure remains.
  const offlineUnseen = whileUnsure(unseenStand);
  expect(offlineUnseen?.state).toBe("failed");
  expect(isFailedWorking(offlineUnseen)).toBe(false);
  expect(offlineUnseen && standWords(offlineUnseen, 1)).toBe("The last turn failed");
  expect(whileUnsure(seenStand)?.state).toBe("failed");
  expect(whileUnsure(standOf({ mark: "running" }))).toBeUndefined();
});

it("keeps news separate from work, even across a project", () => {
  const plan = thread("plan", "shop", { unread: true, startedBy: by("caller") });
  const ci = {
    _tag: "OfPlugin",
    plugin: PluginId.make("coding"),
    id: "pull",
    kind: "watch",
    since: 1,
    name: "acme/shop#42",
  } as const;
  const row = { ...shopWith(plan, thread("map", "shop", { result: "done" })), awaited: { [plan.id]: [ci] } };
  expect(standIn(row, {}, 1)).toMatchObject({ state: "waiting", unread: true });
  expect(standIn(row, { threadId: "plan" }, 1)?.state).toBe("waiting");
  expect(standIn(shopWith({ ...plan, result: "blocked" }), {}, 1)?.state).toBe("needsYou");
  expect(standIn(shopWith({ ...plan, result: "stopped" }), {}, 1)?.state).toBe("stopped");
  expect(says({ result: "done", listening: "hears" })).toBe("finished");
});

it("lists a blocker until settled, without hiding ongoing work", () => {
  const blocked = thread("map", "shop", { result: "blocked" });
  const settled = { ...blocked, closedAt: 1 };
  expect(standIn(shopWith(settled, thread("plan", "shop", { state: "running" })), {}, 1)?.state).toBe("working");
  expect(waitingIn({ projects: shop, threads: [blocked, settled], requests: [] })).toEqual([
    { thread: blocked, request: undefined },
  ]);
  expect(waitingIn({ projects: [projectOf("shop", { settled: true })], threads: [blocked], requests: [] })).toEqual([]);
});
