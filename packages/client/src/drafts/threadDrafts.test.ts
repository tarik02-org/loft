import { ProjectId } from "@loft/domain/Project";
import { LevelId } from "@loft/domain/LevelId";
import { ModelId } from "@loft/domain/Model";
import { draftAt } from "@loft/plugin/host/viewValues";
import { expect, it } from "vite-plus/test";

import { leaveThreadDraft, MESSAGE, removeThreadDraft, threadDraft, threadDraftsOf } from "#/drafts/threadDrafts.ts";
import { startOf } from "#/message/drafts.ts";
import type { StartDraft } from "#/message/drafts.ts";
import { draftStore, written as saying } from "../testing/draftStore.ts";

type ListedStore = ReturnType<typeof draftStore>;
type ViewStore = ReturnType<typeof threadDraft>;

const TOP = { at: null, isBeside: false };
const model = ModelId.make("demo/echo");
const project = ProjectId.make("tides");
const write = (parts: ViewStore, text: string | undefined) => {
  parts.set(draftAt(MESSAGE), text === undefined ? undefined : { ...saying(text) });
};
const choose = (parts: ViewStore, start: StartDraft) => {
  parts.set(draftAt(startOf(MESSAGE)), { ...start });
};
const rowsOf = (store: ListedStore) => threadDraftsOf(store).getState();
const titles = (store: ListedStore) => rowsOf(store).map(({ title }) => title);

it("is there from the first letter on, with what was chosen before that", () => {
  const store = draftStore();
  const parts = threadDraft(store, "one", TOP);
  choose(parts, { choice: { model, effort: null }, equipment: { parentId: project, environmentIds: [] } });
  expect(rowsOf(store)).toEqual([]);
  write(parts, "W");
  expect(rowsOf(store)).toMatchObject([{ id: "one", at: project, title: "W", isBeside: false }]);
  // Whoever opens it on another device has all of it.
  const there = threadDraft({ ...store }, "one", TOP);
  expect(there.latest(draftAt(startOf(MESSAGE)))).toMatchObject({ choice: { model, effort: null } });
});

it("keeps what was only chosen, as over a reload, until somebody leaves it, and no list has it", () => {
  const store = draftStore();
  const level = LevelId.make("ask");
  choose(threadDraft(store, "one", TOP), { choice: null, equipment: null, level });
  write(threadDraft(store, "one", TOP), undefined);
  const again = threadDraft({ ...store }, "one", TOP);
  expect(again.latest(draftAt(startOf(MESSAGE)))).toMatchObject({ level });
  expect(rowsOf(store)).toEqual([]);
  leaveThreadDraft(store, "one");
  expect(store.all().size).toBe(0);
});

it("goes once somebody leaves it with nothing in it, and never with a word or a name", () => {
  const store = draftStore();
  const [emptied, written, named] = ["emptied", "written", "named"].map((id) => threadDraft(store, id, TOP));
  if (emptied === undefined || written === undefined || named === undefined) {
    throw new Error("There are three");
  }
  write(emptied, "a");
  write(emptied, undefined);
  // Its row stays while the person is there.
  expect(rowsOf(store)).toMatchObject([{ title: "", isEmpty: true }]);
  write(written, "b");
  choose(named, { choice: null, equipment: null, name: "Boats" });
  for (const { id } of rowsOf(store)) {
    leaveThreadDraft(store, id);
  }
  expect(titles(store).toSorted()).toEqual(["Boats", "b"]);
});

it("comes back when its removal is undone, beside what was written there since", () => {
  const store = draftStore();
  const parts = threadDraft(store, "one", TOP);
  write(parts, "before");
  const takeBack = removeThreadDraft(store, "one");
  expect(titles(store)).toEqual([]);
  takeBack();
  expect(titles(store)).toEqual(["before"]);
  const again = removeThreadDraft(store, "one");
  write(parts, "since");
  again();
  expect(titles(store)).toEqual(["since"]);
  expect(JSON.stringify([...store.all().values()])).toContain("before");
});

it("says that one is beside the threads of its project", () => {
  const store = draftStore();
  write(threadDraft(store, "one", { at: project, isBeside: true }), "And this");
  expect(rowsOf(store)).toMatchObject([{ at: project, isBeside: true }]);
});
