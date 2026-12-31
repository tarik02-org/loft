import { CallId } from "@loft/domain/CallId";
import { waitUntil } from "@loft/domain/testing/waiting";
import * as Tool from "@loft/engine/Tool";
import type { Answered } from "@loft/engine/Tool";
import { expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";

import { makeHarnessCalls } from "../src/server/HarnessCalls.ts";
import type { Ask, KeptAsks } from "../src/server/HarnessCalls.ts";

const askFor = (request: number, input: unknown = {}, name = "echo"): Ask => ({
  request,
  name,
  input,
  answer: Deferred.makeUnsafe(),
});
/** Ends once it is told to. */
const makeHeld = (name: string, readOnly: boolean, ran: Array<string>) => {
  const go = Deferred.makeUnsafe<void>();
  const tool = Tool.make({
    name,
    description: "Waits until it may end",
    input: Schema.Struct({}),
    readOnly,
    run: () =>
      Effect.gen(function* () {
        ran.push(name);
        yield* Deferred.await(go);
        return name;
      }),
  });
  return { tool, letGo: Deferred.succeed(go, undefined) };
};
const run = (id: string, input: unknown = {}, name = "echo") => ({ id, name, input });
const always = () => true;

/** The calls of one session, and what becomes of them. */
const begun = Effect.fnUntraced(function* (left: KeptAsks["left"] = [], others: ReadonlyArray<Tool.Tool> = []) {
  const kept = new Map(left.map(({ callId, request }) => [callId, request]));
  const ran: Array<string> = [];
  const ended = new Map<string, Answered>();
  const stopped: Array<string> = [];
  const goes = Deferred.makeUnsafe<void>();
  const calls = yield* makeHarnessCalls({
    kept: {
      left,
      ask: (callId, request) => Effect.sync(() => void kept.set(callId, request)),
      answered: (callId) => Effect.sync(() => void kept.delete(callId)),
    },
    tools: () => [
      ...others,
      Tool.make({
        name: "echo",
        description: "Says it",
        input: Schema.Struct({ of: Schema.optionalKey(Schema.String) }),
        run: ({ of = "" }, { callId }) =>
          Effect.sync(() => {
            ran.push(callId);
            return of;
          }),
      }),
      Tool.make({
        name: "wait",
        description: "Waits",
        input: Schema.Struct({}),
        run: (_input, { callId }) =>
          Effect.never.pipe(Effect.onInterrupt(() => Effect.sync(() => void stopped.push(callId)))),
      }),
      Tool.make({
        name: "ask",
        description: "Waits, and then does what nobody could go on with",
        input: Schema.Struct({}),
        resumable: true,
        run: (_input, { callId }) =>
          Effect.gen(function* () {
            yield* Deferred.await(goes);
            yield* yield* Tool.CallNeedsEnd;
            ran.push(callId);
            return "asked";
          }),
      }),
      Tool.make({
        name: "break",
        description: "Breaks",
        input: Schema.Struct({}),
        run: () => Effect.die(new Error("a secret")),
      }),
    ],
    resumes: () => false,
    ended: (callId, answered) => {
      ended.set(callId, answered);
    },
  });
  const answersOf = (count: number) =>
    Effect.as(Effect.sync(() => ended.size).pipe(waitUntil("the calls to end", (size) => size === count)), ended);
  return { calls, kept, ran, ended, stopped, answersOf, go: Deferred.succeed(goes, undefined) };
});

it.live("finds which call a request is by its name and input, and runs it once Loft is told of it", () =>
  Effect.gen(function* () {
    const { answersOf, calls, kept, ran } = yield* begun();
    const [pears, plums] = [askFor(1, { of: "pears" }), askFor(2, { of: "plums" })];
    calls.add(pears);
    calls.add(plums);
    // The program names one of them, and one of a tool that is not Loft's.
    yield* calls.match([run("c0", { of: "pears" }, "bash"), run("c2", { of: "plums" })]);
    yield* calls.begin(() => false);
    expect([calls.isHeard("c2"), calls.isHeard("c1"), calls.isWaiting(), ran]).toEqual([true, false, true, []]);
    expect([...kept]).toEqual([["c2", 2]]);
    yield* calls.match([run("c1", { of: "pears" }), run("c2", { of: "plums" })]);
    yield* calls.begin(always);
    yield* calls.begin(always);
    const ended = yield* answersOf(2);
    expect(ran.toSorted()).toEqual(["c1", "c2"]);
    expect(ended.get("c1")).toMatchObject({ output: { text: "pears" }, isError: false });
    expect([...calls.running]).toEqual([
      ["c2", "echo"],
      ["c1", "echo"],
    ]);
    expect(calls.isWaiting()).toBe(false);
  }),
);

it.live("tells two calls that look the same apart, and gives each its own answer", () =>
  Effect.gen(function* () {
    const { answersOf, calls, kept } = yield* begun();
    const both = [askFor(1), askFor(2)] as const;
    both.forEach(calls.add);
    yield* calls.match([run("c1"), run("c2")]);
    expect([...kept]).toEqual([
      ["c1", 1],
      ["c2", 2],
    ]);
    yield* calls.begin(always);
    yield* answersOf(2);
    calls.answer("c2", { output: { text: "of two" }, isError: false });
    expect(yield* Deferred.await(both[1].answer)).toMatchObject({ output: { text: "of two" } });
    expect(yield* Deferred.isDone(both[0].answer)).toBe(false);
    // It is over once the program has it in the conversation.
    yield* calls.over("c2");
    expect([[...kept], [...calls.running.keys()]]).toEqual([[["c1", 1]], ["c1"]]);
  }),
);

it.live("runs those beside each other that only look, and the others one after another", () =>
  Effect.gen(function* () {
    const order: Array<string> = [];
    const [look, peek] = [makeHeld("look", true, order), makeHeld("peek", true, order)];
    const [write, check] = [makeHeld("write", false, order), makeHeld("check", true, order)];
    const all = [look, peek, write, check];
    const { answersOf, calls } = yield* begun(
      [],
      all.map(({ tool }) => tool),
    );
    all.forEach(({ tool }, index) => {
      calls.add(askFor(index, {}, tool.name));
    });
    yield* calls.match(all.map(({ tool }, index) => run(`c${index}`, {}, tool.name)));
    yield* calls.begin(always);
    const ran = (count: number) =>
      Effect.sync(() => [...order]).pipe(waitUntil(`${count} calls to begin`, (names) => names.length >= count));
    expect(yield* ran(2)).toEqual(["look", "peek"]);
    yield* look.letGo;
    yield* answersOf(1);
    expect(order).toEqual(["look", "peek"]);
    yield* peek.letGo;
    expect(yield* ran(3)).toEqual(["look", "peek", "write"]);
    // One that is taken back is out of the way of those behind it.
    yield* calls.over("c2");
    expect(yield* ran(4)).toEqual(["look", "peek", "write", "check"]);
    yield* check.letGo;
    yield* answersOf(3);
  }),
);

it.live("answers for a tool that is not there and for one that broke, without a word of why", () =>
  Effect.gen(function* () {
    const { answersOf, calls } = yield* begun();
    calls.add(askFor(1, {}, "nothing"));
    calls.add(askFor(2, {}, "break"));
    yield* calls.match([run("c1", {}, "nothing"), run("c2", {}, "break")]);
    yield* calls.begin(always);
    const ended = yield* answersOf(2);
    expect(ended.get("c1")).toEqual({ output: { text: "There is no tool nothing" }, isError: true });
    expect(ended.get("c2")).toEqual({ output: { text: "The tool broke." }, isError: true });
  }),
);

it.live("stops a call whose request is taken back, and runs none that was taken back before", () =>
  Effect.gen(function* () {
    const { calls, kept, stopped } = yield* begun();
    const [waits, early, late] = [askFor(1, {}, "wait"), askFor(2), askFor(3)];
    calls.add(waits);
    calls.add(early);
    yield* calls.drop(early);
    yield* calls.match([run("c1", {}, "wait"), run("c2")]);
    yield* calls.begin(always);
    expect([...calls.running.keys()]).toEqual(["c1"]);
    yield* calls.drop(waits);
    expect([[...calls.running], [...kept], stopped]).toEqual([[], [], ["c1"]]);
    // It is done with already, and looks like a call of the next turn.
    calls.add(late);
    yield* Deferred.interrupt(late.answer);
    yield* calls.match([run("c3")]);
    expect(calls.isHeard("c3")).toBe(false);
  }),
);

it.live("knows the calls that an earlier process has heard, and runs none of them", () =>
  Effect.gen(function* () {
    const { calls, kept, ran } = yield* begun([{ callId: CallId.make("c1"), request: 7 }]);
    expect([calls.hasLeft(), calls.isHeard("c1"), calls.leftBy("c1"), calls.leftBy("c2")]).toEqual([
      true,
      true,
      7,
      undefined,
    ]);
    // The same request comes once more only for another call.
    calls.add(askFor(8));
    yield* calls.match([run("c1"), run("c2")]);
    yield* calls.begin(always);
    expect([calls.leftBy("c2"), [...kept]]).toEqual([
      undefined,
      [
        ["c1", 7],
        ["c2", 8],
      ],
    ]);
    yield* Effect.sync(() => ran).pipe(waitUntil("the new call", (all) => all.length > 0));
    expect(ran).toEqual(["c2"]);
    yield* calls.clear;
    expect([calls.hasLeft(), calls.isWaiting(), kept.size]).toEqual([false, false, 0]);
  }),
);

it.live("waits for a call that nobody could go on with until the program has its answer, and for no other", () =>
  Effect.gen(function* () {
    const { answersOf, calls } = yield* begun();
    calls.add(askFor(1));
    calls.add(askFor(2, {}, "ask"));
    yield* calls.match([run("c1"), run("c2", {}, "ask")]);
    yield* calls.begin(always);
    const ending = yield* Effect.forkChild(calls.end, { startImmediately: true });
    yield* answersOf(1);
    expect(ending.pollUnsafe()).toBeUndefined();
    calls.answer("c1", { output: { text: "" }, isError: false });
    expect(ending.pollUnsafe()).toBeUndefined();
    yield* calls.over("c1");
    yield* Fiber.join(ending);
  }),
);

it.live("begins nothing any more that needs its end, once it has waited for all of that", () =>
  Effect.gen(function* () {
    const { calls, go, ran } = yield* begun();
    calls.add(askFor(1, {}, "ask"));
    yield* calls.match([run("c1", {}, "ask")]);
    yield* calls.begin(always);
    yield* calls.end;
    calls.add(askFor(2));
    yield* calls.match([run("c2")]);
    yield* calls.begin(always);
    yield* go;
    yield* Effect.repeat(Effect.yieldNow, { times: 20 });
    expect(ran).toEqual([]);
  }),
);
