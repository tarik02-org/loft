import { expect, it } from "vite-plus/test";

import { McpServerName } from "./McpServer.ts";
import { ProjectId } from "./Project.ts";
import { LOFT } from "./Subscription.ts";
import { ThreadId } from "./Thread.ts";

import { argumentsOf, eventInWords, happenedIn, subscribedTo, subscriptionTarget } from "./loftEvents.ts";
import type { Where } from "./loftEvents.ts";

const [THREAD, PROJECT] = [ThreadId.make("t1"), ProjectId.make("p1")];
const known = {
  threads: new Map([[THREAD, "Export API"]]),
  projects: new Map([[PROJECT, "Harbour"]]),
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

it("extracts only valid Loft targets from subscription arguments", () => {
  expect(subscriptionTarget({ server: LOFT, arguments: argumentsOf({ kind: "thread", id: THREAD }) })).toEqual({
    kind: "thread",
    id: THREAD,
  });
  expect(
    subscriptionTarget({ server: LOFT, arguments: argumentsOf({ kind: "project", id: PROJECT, isInsideToo: true }) }),
  ).toEqual({
    kind: "project",
    id: PROJECT,
  });
  expect(
    subscriptionTarget({ server: McpServerName.make("tracker"), arguments: { thread: `loft:thread/${THREAD}` } }),
  ).toBeUndefined();
  expect(subscriptionTarget({ server: LOFT, arguments: { thread: "not-a-link" } })).toBeUndefined();
  expect(subscriptionTarget({ server: LOFT, arguments: {} })).toBeUndefined();
});
