import { CallId } from "@loft/domain/CallId";
import { ModelId } from "@loft/domain/Model";
import { PluginId } from "@loft/domain/Plugin";
import { ProjectId } from "@loft/domain/Project";
import { RequestId } from "@loft/domain/Request";
import type { Ask, Request } from "@loft/domain/Request";
import { resolve } from "@loft/domain/Settings";
import type { Settings } from "@loft/domain/Settings";
import { ThreadId } from "@loft/domain/Thread";
import type { Item, Thread } from "@loft/domain/Thread";
import type { WaitsFor } from "@loft/domain/WaitsFor";
import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";

import { isCovered, sharesWith, tellOf } from "./telling.ts";
import type { Standing } from "./telling.ts";

const id = ThreadId.make("cellar");
const thread: Thread = {
  id,
  projectId: ProjectId.make("house"),
  title: "The cellar",
  model: ModelId.make("demo/echo"),
  engine: null,
  effort: null,
  state: "idle",
  unread: true,
  parent: null,
  forkedFrom: null,
  startedBy: null,
  closedAt: null,
  createdAt: 0,
  updatedAt: 0,
};
const saidBy = (more: Partial<Extract<Item["content"], { _tag: "User" }>>): Item => ({
  position: 3,
  createdAt: 0,
  content: { _tag: "User", text: "the password is 1234", ...more },
});
const WOKEN: Item = { position: 4, createdAt: 0, content: { _tag: "Wake", happenings: [] } };
const settingsWith = (settings: Settings) =>
  resolve([{ source: { kind: "global", id: null, name: "Everywhere" }, settings }]);
/** A thread whose agent has just answered what a person wrote. */
const done: Standing = {
  now: 0,
  thread,
  parent: undefined,
  settings: settingsWith({}),
  requests: [],
  waits: [],
  wants: [],
  lastTurn: "done",
  begun: saidBy({}),
  heard: [saidBy({})],
  isForPerson: false,
  answer: undefined,
};
const asks = (name: string, ask: Ask, more: Partial<Request> = {}): Request => ({
  id: RequestId.make(name),
  threadId: id,
  callId: CallId.make(name),
  ask,
  answer: null,
  createdAt: 0,
  ...more,
});
const VISIT: Ask = { _tag: "Visit", from: "tests", message: "Sign in", url: "https://example.com/" };
const questions = (isAwaited: boolean): Ask => ({
  _tag: "Questions",
  questions: [{ name: "Tide", question: "In or out?", choices: [], several: false }],
  isAwaited,
});

const WAITS = { name: "Something", since: 0 };
const CALL: WaitsFor = { ...WAITS, _tag: "Call", callId: CallId.make("call"), tool: "bash" };
/** A command that asks for a password. */
const TYPED = { callId: CallId.make("call"), tool: "bash", needsPerson: true } as const;
const WANT = { id: "sea:tide", says: "Reported a problem that blocks it", since: 0 };
const later = (kind: "work" | "listens" | "repeats"): WaitsFor => ({
  ...WAITS,
  _tag: "OfPlugin",
  plugin: PluginId.make("sea"),
  id: kind,
  kind,
});

describe("what a person is told of a thread", () => {
  it.each<[body: string, more: Partial<Standing>]>([
    ["Finished", {}],
    ["Finished", { begun: WOKEN, heard: [saidBy({}), WOKEN] }],
    // What its agent had to say got nowhere.
    ["Finished", { begun: WOKEN, heard: [WOKEN], isForPerson: true }],
    // It may be days until something happens there, or forever.
    ["Finished", { waits: [later("listens"), later("repeats")] }],
    ["Failed", { thread: { ...thread, state: "failed" } }],
    ["Failed", { thread: { ...thread, state: "failed" }, waits: [CALL] }],
    ["Asks you to open a page", { requests: [asks("one", VISIT)] }],
    ["Waiting for your input", { thread: { ...thread, leftCalls: [TYPED] }, waits: [CALL] }],
    ["Waiting for your input", { thread: { ...thread, state: "running", leftCalls: [TYPED] } }],
    ["Has a question for you", { requests: [asks("one", VISIT), asks("two", questions(true))] }],
    ["Reported a problem that blocks it", { wants: [WANT] }],
    ["Reported a problem that blocks it", { wants: [WANT], thread: { ...thread, state: "running" } }],
    ["Asks you to open a page", { wants: [WANT], requests: [asks("one", VISIT)] }],
    ["Failed", { wants: [WANT], thread: { ...thread, state: "failed" } }],
  ])("says that it %s", (body, more) => {
    const told = tellOf({ ...done, ...more });
    expect(told).toMatchObject({ title: "The cellar", body });
    expect(told?.path).toContain("/threads/cellar");
    // Whatever was said there stays in the app.
    expect(JSON.stringify(told)).not.toContain("1234");
  });

  it.each<[when: string, more: Partial<Standing>]>([
    ["nobody wants to be told of it", { thread: { ...thread, isQuiet: true } }],
    ["it is of one that is quiet", { parent: { ...thread, isQuiet: true } }],
    ["its project is quiet", { settings: settingsWith({ isQuiet: true }) }],
    ["it was put aside", { thread: { ...thread, closedAt: 1 } }],
    ["that kind is turned off", { settings: settingsWith({ notifications: { done: false } }) }],
    [
      "it is a subagent, whose agent goes on",
      { thread: { ...thread, parent: { threadId: ThreadId.make("top"), callId: CallId.make("call") } } },
    ],
    ["an automation wrote to it", { begun: saidBy({ from: "automation" }), heard: [saidBy({ from: "automation" })] }],
    ["it was only woken", { begun: WOKEN, heard: [WOKEN] }],
    ["it waits for a subagent", { waits: [{ ...WAITS, _tag: "Subagent", threadId: ThreadId.make("helper") }] }],
    ["a command of it goes on", { waits: [CALL] }],
    [
      "that command needs nobody",
      { thread: { ...thread, leftCalls: [{ callId: TYPED.callId, tool: "bash" }] }, waits: [CALL] },
    ],
    ["it goes on at a time of its own", { waits: [later("work")] }],
    ["it goes on after a limit", { thread: { ...thread, state: "failed" }, waits: [{ ...WAITS, _tag: "Limit" }] }],
    [
      "what it asks waits for nobody",
      { thread: { ...thread, state: "running" }, requests: [asks("one", questions(false))] },
    ],
    [
      "what it asked was answered",
      { thread: { ...thread, state: "running" }, requests: [asks("one", VISIT, { answer: { _tag: "Visited" } })] },
    ],
  ])("says nothing where %s", (_when, more) => {
    expect(tellOf({ ...done, ...more })).toBeUndefined();
  });

  it("does not say which thread it is where no names are wanted", () => {
    expect(tellOf({ ...done, settings: settingsWith({ notifications: { names: false } }) })).toMatchObject({
      title: "Loft",
      body: "Loft needs you",
    });
  });
});

const Names = Schema.NonEmptyArray(Schema.Literals(["a", "b", "c", "d"]));
const about = (names: ReadonlyArray<string>) => ({ about: names.join(",") });

it.prop("tells again only what is new, and takes back only what is over", [Names, Names], ([told, now]) => {
  expect(isCovered(about(told), about(now))).toBe(now.every((name) => told.includes(name)));
  expect(sharesWith(about(told), about(now))).toBe(now.some((name) => told.includes(name)));
});

it("uses enforced notification settings before a thread mute or its parent's mute", () => {
  const source = { kind: "preset", id: "office", name: "Office", enforced: true } as const;
  const settings = resolve([{ source, settings: { isQuiet: false } }]);
  const quiet: Thread = { ...thread, isQuiet: true };
  expect(tellOf({ ...done, thread: quiet, settings })?.kind).toBe("done");
  expect(tellOf({ ...done, parent: quiet, settings })?.kind).toBe("done");
  expect(
    tellOf({ ...done, parent: { ...thread, settings: { settings: { isQuiet: true }, until: 2000 } }, settings })?.kind,
  ).toBe("done");
});
