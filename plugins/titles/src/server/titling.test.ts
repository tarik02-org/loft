import { CallId } from "@loft/domain/CallId";
import { EngineId } from "@loft/domain/Engine";
import { ModelId, NOTHING_KNOWN } from "@loft/domain/Model";
import { threadOf } from "@loft/domain/testing/threads";
import { stays, waitUntil } from "@loft/domain/testing/waiting";
import type { Thread, ThreadId } from "@loft/domain/Thread";
import { ModelFailed, Models } from "@loft/plugin/server/Models";
import type { Question } from "@loft/plugin/server/Models";
import { Projects } from "@loft/plugin/server/Projects";
import { Threads } from "@loft/plugin/server/Threads";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as Statement from "effect/sql/Statement";

import { TASK, TOLD } from "../Titles.ts";
import { makeTitling } from "./titling.ts";

const FIRST = "when is it high at the pier";
const ID = threadOf("00000000-0000-4000-8000-000000000001").id;
const LAST = threadOf("00000000-0000-4000-8000-000000000002");
const NOTHING = Statement.fragment([]);
/** What the model answers where it does not. */
const FAILS = "it fails";
const SMALL = {
  id: ModelId.make("pier/cheap"),
  engine: EngineId.make("rowing"),
  name: "Cheap",
  vendor: "",
  provider: "",
  efforts: [],
  defaultEffort: "off",
  superseded: false,
  facts: NOTHING_KNOWN,
} as const;

const isOf = (of: Question["of"], id: ThreadId) => of !== null && "threadId" in of && of.threadId === id;

interface Beginning {
  readonly thread?: Partial<Thread>;
  readonly hasModel?: boolean;
  /** Whether the plugin is on where the thread is. */
  readonly isOn?: boolean;
  readonly told?: string;
  readonly answer?: string;
  /** What the person calls the thread before the model answers. */
  readonly calledMeanwhile?: string;
}

/** One thread as it is said, and `LAST`, which gets a title in any case. */
const titling = Effect.fnUntraced(function* (beginning: Beginning) {
  const { thread, hasModel = true, isOn = true, told, answer = "High water", calledMeanwhile } = beginning;
  const titles = new Map([
    [ID, thread?.title ?? FIRST],
    [LAST.id, FIRST],
  ]);
  const asked: Array<Question> = [];
  const begun = yield* Queue.unbounded<ThreadId>();
  const around = Layer.mergeAll(
    Layer.mock(Threads, {
      line: () => NOTHING,
      isShown: () => NOTHING,
      zones: NOTHING,
      begun: Stream.fromQueue(begun),
      get: (id) =>
        Effect.sync(() => ({ ...threadOf(id, id === ID ? thread : undefined), title: titles.get(id) ?? "" })),
      said: (_id, most) =>
        Effect.succeed({ line: FIRST, first: FIRST, last: [{ isAgent: true, text: "At noon" }].slice(0, most) }),
      retitle: (id, { was, is }) =>
        Effect.sync(() => {
          const now = titles.get(id) ?? "";
          titles.set(id, now === was ? is : now);
          return titles.get(id) ?? "";
        }),
    }),
    Layer.mock(Projects, {
      hasPlugin: (id) => Effect.succeed(isOn || id === LAST.projectId),
      option: (_id, name) => Effect.succeed(name === TOLD ? told : undefined),
    }),
    Layer.mock(Models, {
      small: (of, task) => Effect.succeed(task === TASK && (hasModel || isOf(of, LAST.id)) ? SMALL : undefined),
      ask: (question) =>
        Effect.suspend(() => {
          asked.push(question);
          if (calledMeanwhile !== undefined) {
            titles.set(ID, calledMeanwhile);
          }
          // It has tried again by then.
          const why = answer === FAILS ? "it is tired" : question.check?.(answer);
          return why === undefined
            ? Effect.succeed({ answer, used: {} })
            : Effect.fail(new ModelFailed({ model: SMALL.id, detail: why, used: {} }));
        }),
    }),
  );
  const { regenerate } = yield* Effect.provide(makeTitling(), around);
  const begins = Effect.fnUntraced(function* () {
    yield* Queue.offerAll(begun, [ID, LAST.id]);
    yield* Effect.sync(() => asked.some(({ of }) => isOf(of, LAST.id))).pipe(waitUntil("the other one", (is) => is));
  });
  const title = Effect.sync(() => titles.get(ID));
  return { asked: () => asked.filter(({ of }) => isOf(of, ID)), begins: begins(), regenerate: regenerate(ID), title };
});

it.effect("gives a thread a title as it begins, by its first message", () =>
  Effect.gen(function* () {
    const { asked, begins, title } = yield* titling({ answer: "Title: “High water”", told: "always in English" });
    yield* begins;
    yield* title.pipe(waitUntil("a better title", (now) => now === "High water"));
    expect(asked()).toMatchObject([{ task: TASK }]);
    expect(asked()[0]?.text).toContain(FIRST);
    expect(asked()[0]?.text).not.toContain("At noon");
    expect(asked()[0]?.instructions).toContain("> always in English");
  }).pipe(Effect.scoped),
);

const parent = { threadId: LAST.id, callId: CallId.make("tide") };
it.effect.each<[string, Beginning]>([
  ["has one from the start", { thread: { title: "Mine" } }],
  ["is a subagent's", { thread: { parent } }],
  ["is where the plugin is off", { isOn: false }],
  ["has no model for it", { hasModel: false }],
])("asks for none where a thread %s", ([, beginning]) =>
  Effect.gen(function* () {
    const { asked, begins, title } = yield* titling(beginning);
    yield* begins;
    expect(yield* title.pipe(stays((now) => now !== "High water"))).toBe(beginning.thread?.title ?? FIRST);
    expect(asked()).toEqual([]);
  }).pipe(Effect.scoped),
);

it.effect("keeps the title where what comes is none, and has the model hear what one is", () =>
  Effect.gen(function* () {
    const refused = yield* titling({ thread: { title: "Mine" }, answer: "I cannot do that, as ".repeat(20) });
    expect(yield* Effect.flip(refused.regenerate)).toMatchObject({
      detail: "Cheap didn't respond: It has to be the title alone, in two to six words on one line.",
    });
    expect(yield* refused.title).toBe("Mine");
  }).pipe(Effect.scoped),
);

it.effect("keeps the first line where the model fails, and what a person has called it meanwhile", () =>
  Effect.gen(function* () {
    const failed = yield* titling({ answer: FAILS });
    yield* failed.begins;
    expect(yield* failed.title.pipe(stays((now) => now === FIRST))).toBe(FIRST);
    expect(failed.asked()).toHaveLength(1);
    const called = yield* titling({ calledMeanwhile: "Mine" });
    yield* called.begins;
    expect(yield* called.title.pipe(stays((now) => now !== "High water"))).toBe("Mine");
  }).pipe(Effect.scoped),
);

it.effect("finds another one as the person asks for it, over any and by what was said last", () =>
  Effect.gen(function* () {
    const { asked, regenerate, title } = yield* titling({ thread: { title: "Mine" } });
    expect(yield* regenerate).toEqual({ was: "Mine", is: "High water" });
    expect(yield* title).toBe("High water");
    expect(asked()[0]?.text).toContain("The agent:\n> At noon");
  }).pipe(Effect.scoped),
);

it.effect("says why there is no other one", () =>
  Effect.gen(function* () {
    const failed = yield* titling({ thread: { title: "Mine" }, answer: FAILS });
    expect(yield* Effect.flip(failed.regenerate)).toMatchObject({
      reason: { _tag: "Unavailable" },
      detail: "Cheap didn't respond: it is tired",
    });
    expect(yield* failed.title).toBe("Mine");
    const without = yield* titling({ hasModel: false });
    expect(yield* Effect.flip(without.regenerate)).toMatchObject({ detail: "No small model is available" });
  }).pipe(Effect.scoped),
);
