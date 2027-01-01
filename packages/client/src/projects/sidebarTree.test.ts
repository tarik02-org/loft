import { SubscriptionId } from "@loft/domain/Subscription";
import type { ThreadWaits } from "@loft/domain/WaitsFor";
import { projectOf, threadOf } from "@loft/domain/testing/threads";
import { expect, it } from "vite-plus/test";

import { sidebarOrder, sidebarTree } from "#/projects/sidebarTree.ts";

import { sectionsOf } from "#/projects/threadList.ts";

it("prepares activity again only for the project where an agent changes state", () => {
  const projects = Array.from({ length: 2000 }, (_, i) => projectOf(`p${i}`));
  let reads = 0;
  const threads = projects.map(({ id }) => {
    const thread = threadOf(`t${id}`, { projectId: id });
    return {
      ...thread,
      get state() {
        reads++;
        return thread.state;
      },
    };
  });

  const lists = {
    projects,
    threads,
    settings: {},
    zones: [],
    older: [],
    waits: [],
    requests: [],
    subscriptions: [],
    outcomes: [],
  };
  const before = sectionsOf(lists, 1);

  reads = 0;
  const after = sectionsOf(
    {
      ...lists,
      threads: threads.map((thread, i) =>
        i === 0 ? Object.assign({}, thread, { state: "running" as const }) : thread,
      ),
    },
    1,
  );
  const changed = after.active.filter((one, i) => one !== before.active[i]).length;

  expect(changed).toBe(1);
  expect(reads).toBeLessThan(20);
  expect(after.active.find((one) => one.project === projects[0])?.mark).toBe("running");
});

it("keeps waiting siblings when a folded thread stops listening in a filtered tree", () => {
  const parent = projectOf("parent");
  const first = projectOf("first", { parentId: parent.id });
  const second = projectOf("second", { parentId: parent.id });
  const projects = [parent, first, second];
  const threads = projects.map(({ id }) => threadOf(id));
  const waits = threads.map(({ id }): ThreadWaits => ({
    threadId: id,
    waits: [{ _tag: "Event", name: "issue.opened", since: 0, subscriptionId: SubscriptionId.make(id) }],
  }));

  const lists = {
    projects,
    threads,
    settings: {},
    zones: [],
    older: [],
    waits,
    requests: [],
    subscriptions: [],
    outcomes: [],
  };
  const tree = sidebarTree({ id: parent.zoneId }, [], new Set(), 1);
  const before = tree(lists);
  const after = tree({ ...lists, waits: waits.filter((row) => row.threadId !== "first") });

  expect(sidebarOrder(after, { threadId: "first" }).ancestors).toEqual([parent.id]);
  expect(Object.keys(before.active[0]?.children[0]?.listening ?? {})).toEqual(["first"]);
  expect(after.active[0]?.children[0]?.listening).toEqual({});
  expect(after.active[0]?.children[1] === before.active[0]?.children[1]).toBe(true);
});

it("rebuilds the source and destination of a moved thread, not their siblings", () => {
  const source = projectOf("from");
  const target = projectOf("to");
  const projects = [source, target, ...Array.from({ length: 1998 }, (_, i) => projectOf(`p${i}`))];
  const moved = threadOf("move", { projectId: source.id });
  const others = projects.map(({ id }) => threadOf(`t${id}`, { projectId: id }));
  const lists = {
    projects,
    threads: [moved, ...others],
    settings: {},
    zones: [],
    older: [],
    waits: [],
    requests: [],
    subscriptions: [],
    outcomes: [],
  };
  const before = sectionsOf(lists, 1);
  const after = sectionsOf({ ...lists, threads: [{ ...moved, projectId: target.id }, ...others] }, 1);
  const previous = new Set(before.active);
  const changed = after.active.filter((one) => !previous.has(one));
  expect(changed).toHaveLength(2);
  expect(changed.find((one) => one.project === target)?.threads.map((one) => one.id)).toContain(moved.id);
  expect(changed.find((one) => one.project === source)?.threads.map((one) => one.id)).not.toContain(moved.id);
});
