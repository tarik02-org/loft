import { expect, it } from "@effect/vitest";
import { CallId } from "@loft/domain/CallId";
import { RequestId } from "@loft/domain/Request";
import type { Request } from "@loft/domain/Request";
import { projectOf, threadOf } from "@loft/domain/testing/threads";
import { QueryClient, QueryObserver } from "@tanstack/react-query";

import { projectIn, threadIndex, requestIndex, projectIndex, titlesOf } from "#/projects/indexes.ts";

it("reads the list at most once for titles across many views and leaves unrelated views alone", () => {
  const cache = new QueryClient();
  const queryKey = ["threads"];
  let reads = 0;
  const threads = Array.from({ length: 10000 }, (_, number) => {
    const thread = threadOf(String(number));
    return {
      ...thread,
      get id() {
        reads++;
        return thread.id;
      },
    };
  });

  cache.setQueryData(queryKey, threads);
  let changes = 0;
  const stop = Array.from({ length: 100 }, (_, number) => {
    const id = String(9900 + number);
    const observer = new QueryObserver(cache, {
      queryKey,
      staleTime: Infinity,
      notifyOnChangeProps: ["data"],
      select: (all: typeof threads) => titlesOf(all, [id, null, "gone", id]),
    });
    expect(observer.getCurrentResult().data).toEqual([`Title ${id}`, undefined, undefined, `Title ${id}`]);
    return observer.subscribe(() => {
      changes++;
    });
  });

  const initial = reads;
  reads = 0;
  cache.setQueryData(queryKey, threads.with(9999, threadOf("9999", { title: "changed" })));
  stop.forEach((unsubscribe) => unsubscribe());
  cache.clear();

  expect(changes).toBe(1);
  expect(initial).toBeLessThanOrEqual(threads.length);
  expect(reads).toBeLessThanOrEqual(threads.length + 1);
});

it("updates only the view whose project changed", () => {
  const projects = Array.from({ length: 5000 }, (_, i) => projectOf(String(i)));
  const cache = new QueryClient();
  const queryKey = ["projects"];
  cache.setQueryData(queryKey, projects);

  const changes: Array<string> = [];
  const stop = projects.slice(-100).map(({ id }) =>
    new QueryObserver(cache, {
      queryKey,
      staleTime: Infinity,
      notifyOnChangeProps: ["data"],
      select: (all: typeof projects) => projectIn(all, id),
    }).subscribe(() => changes.push(id)),
  );

  cache.setQueryData(queryKey, projects.with(4999, projectOf("4999", { name: "changed" })));
  stop.forEach((unsubscribe) => unsubscribe());
  cache.clear();

  expect(changes).toEqual(["4999"]);
});

it("keeps unaffected groups and respects moves, order, deletes and older snapshots", () => {
  const root = projectOf("root");
  const first = projectOf("first", { parentId: root.id });
  const second = projectOf("second", { parentId: root.id });
  const projects = [root, first, second];
  const children = projectIndex(projects).byParent.get(root.id);
  expect(projectIndex([{ ...root, name: "renamed" }, first, second]).byParent.get(root.id)).toBe(children);
  expect(projectIndex([root, second, first]).byParent.get(root.id)).toEqual([second, first]);
  expect(projectIndex([root, second, { ...first, parentId: null }]).byParent.get(root.id)).toEqual([second]);
  expect(projectIn(projects, "first")).toBe(first);

  const boss = threadOf("boss", { projectId: first.id });
  const parent = { threadId: boss.id, callId: CallId.make("call") };
  const child = threadOf("child", { projectId: first.id, parent });
  const other = threadOf("other", { projectId: second.id });
  const before = threadIndex([boss, child, other]);
  const family = before.byProject.get(first.id);
  const helpers = before.byParent.get(boss.id);
  expect(threadIndex([other]).byProject.get(second.id)).toEqual([other]);
  const after = threadIndex([boss, child]);
  expect(after.byProject.get(first.id)).toBe(family);
  expect(after.byParent.get(boss.id)).toBe(helpers);
  expect(after.byId.has(other.id)).toBe(false);
  expect(before.byId.get(other.id)).toBe(other);
  const moved = { ...child, projectId: second.id, parent: null };
  const now = threadIndex([boss, moved]);
  expect(now.byProject.get(second.id)).toEqual([moved]);
  expect(now.byParent.has(boss.id)).toBe(false);
  expect(now.byParent.get(null)).toEqual([boss, moved]);

  const request: Request = {
    id: RequestId.make("ask"),
    threadId: boss.id,
    callId: parent.callId,
    ask: { _tag: "Approval", action: { kind: "equipment.take", target: "harbor", detail: "run" } },
    answer: null,
    createdAt: 0,
  };
  const another = { ...request, id: RequestId.make("another"), threadId: child.id };
  const pending = requestIndex([request, another]);
  expect(pending.byId.get(another.id)).toBe(another);
  const asked = pending.byThread.get(boss.id);
  expect(asked).toEqual([request]);
  const left = requestIndex([request]);
  expect(left.byThread.get(boss.id)).toBe(asked);
  expect(left.byThread.has(child.id)).toBe(false);
});
