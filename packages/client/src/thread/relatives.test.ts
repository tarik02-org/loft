import { CallId } from "@loft/domain/CallId";
import { ThreadId } from "@loft/domain/Thread";
import type { Thread } from "@loft/domain/Thread";
import { ProjectId } from "@loft/domain/Project";
import { expect, it } from "vite-plus/test";

import { lineageOf } from "#/thread/relatives.ts";
import { threadOf } from "@loft/domain/testing/threads";
import { waitsOf } from "#/testing/lists.ts";

const thread = (id: string, more: Partial<Thread> = {}) =>
  threadOf(id, { projectId: ProjectId.make("w"), title: id, ...more });
const startedBy = (id: string) => ({ parent: { threadId: ThreadId.make(id), callId: CallId.make("c") } });
const forkOf = (id: string) => ({ forkedFrom: { threadId: ThreadId.make(id), position: 1 } });

const told = (of: Thread, all: ReadonlyArray<Thread>, waiting: ReadonlyArray<string> = []) =>
  lineageOf(
    of,
    all,
    waiting.map((id) => ({
      threadId: ThreadId.make(id),
      answer: null,
      ask: { _tag: "Visit" as const, from: "tracker", message: "", url: "" },
    })),
    waitsOf(all),
  ).map(({ thread: { id }, kinship, mark }) => `${kinship} ${id}${mark === "needsYou" ? " waits" : ""}`);

it("tells where a thread is from before what came of it, and nothing of others", () => {
  const me = thread("me", { ...startedBy("boss"), ...forkOf("old") });
  const all = [
    thread("fork", forkOf("me")),
    thread("helper", startedBy("me")),
    thread("stranger", startedBy("boss")),
    thread("old"),
    thread("boss"),
    me,
  ];
  expect(told(me, all)).toEqual(["parent boss", "origin old", "subagent helper", "fork fork"]);
});

it("has the subagents first that need the person, then those at work, then the latest", () => {
  const all = [
    thread("early", { ...startedBy("me"), updatedAt: 1 }),
    thread("late", { ...startedBy("me"), updatedAt: 9 }),
    thread("busy", { ...startedBy("me"), state: "running" }),
    thread("asks", { ...startedBy("me"), state: "running" }),
  ];
  expect(told(thread("me"), all, ["asks"])).toEqual([
    "subagent asks waits",
    "subagent busy",
    "subagent late",
    "subagent early",
  ]);
  const failed = thread("broke", { ...startedBy("me"), state: "failed" });
  expect(told(thread("me"), [...all, failed], ["asks"]).slice(0, 3)).toEqual([
    "subagent asks waits",
    "subagent broke",
    "subagent busy",
  ]);
});

it("does not name a thread that is gone", () => {
  expect(told(thread("me", forkOf("gone")), [])).toEqual([]);
});
