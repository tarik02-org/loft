import { expect, it } from "vite-plus/test";

import { ProjectId } from "./Project.ts";
import { LOFT } from "./Subscription.ts";
import { ThreadId } from "./Thread.ts";

import { argumentsOf, eventInWords, happenedIn, subscribedTo } from "./loftEvents.ts";
import type { Where } from "./loftEvents.ts";

const [THREAD, PROJECT] = [ThreadId.make("t1"), ProjectId.make("p1")];
const known = {
  threads: [{ id: THREAD, title: "Export API" }],
  projects: [{ id: PROJECT, name: "Harbour" }],
};
const says = (event: string, where: Where) =>
  subscribedTo({ server: LOFT, event, arguments: argumentsOf(where) }, known);

it("says in words what of Loft's own threads wakes one", () => {
  expect(["thread.ended", "thread.failed", "thread.asks"].map(eventInWords)).toEqual([
    "Ends",
    "Fails",
    "Has a question",
  ]);
  expect(says("thread.ended", { kind: "thread", id: THREAD })).toBe("Export API ends");
  expect(says("thread.failed", { kind: "project", id: PROJECT, isInsideToo: false })).toBe("A thread in Harbour fails");
  expect(says("thread.asks", { kind: "project", id: PROJECT, isInsideToo: true })).toBe(
    "A thread in Harbour, or inside it, has a question",
  );
  // One that an agent made without saying where, and one that is gone.
  expect(subscribedTo({ server: LOFT, event: "thread.ended", arguments: {} }, known)).toBe(
    "A thread in this project ends",
  );
  expect(says("thread.ended", { kind: "thread", id: ThreadId.make("gone") })).toBe("A thread ends");
  expect(happenedIn("thread.ended", "Export API")).toBe("Export API ended");
});
