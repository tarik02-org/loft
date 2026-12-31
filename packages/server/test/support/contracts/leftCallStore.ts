import { CallId } from "@loft/domain/CallId";
import { ThreadId } from "@loft/domain/Thread";
import type { OutcomeItem } from "@loft/domain/Thread";
import { expect, layer } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";

import { LeftCallStore } from "../../../src/agent/LeftCallStore.ts";

/** Threads whose agents go on without calls, wherever they are kept. */
export class CallGround extends Context.Service<CallGround, { readonly thread: Effect.Effect<ThreadId> }>()(
  "@loft/server/test/CallGround",
) {}

const HOUR = 3_600_000;
const NOON = Date.UTC(2026, 0, 1, 12);
export const callIn = (threadId: ThreadId, callId = "one") => ({ threadId, callId: CallId.make(callId) });
const outcomeOf = (callId: string, text = "tested"): OutcomeItem => ({
  _tag: "Outcome",
  callId: CallId.make(callId),
  call: "call-1",
  name: "bash",
  state: "done",
  text,
});

/** What a store of calls that agents went on without promises, wherever it keeps them. */
export const leftCallStoreContract = <E>(where: Layer.Layer<LeftCallStore | CallGround, E>) => {
  layer(where)("a store of left calls", (it) => {
    const started = Effect.flatMap(CallGround, ({ thread }) => thread);

    it.effect("numbers the calls of each thread, and gives one that is written again the number that it has", () =>
      Effect.gen(function* () {
        const store = yield* LeftCallStore;
        const [threadId, other] = [yield* started, yield* started];
        const add = (id: ThreadId, callId: string, input: unknown = {}) =>
          store.add({ ...callIn(id, callId), tool: "bash", input });
        const numbers = [
          yield* add(threadId, "one", { command: "make\u0000" }),
          yield* add(threadId, "two"),
          yield* add(other, "one"),
          yield* add(threadId, "one"),
          yield* add(threadId, "three"),
        ];
        const all = yield* store.ofThread(threadId);
        expect(numbers).toEqual([1, 2, 1, 1, 3]);
        expect(all.map(({ callId, n }) => [callId, n])).toEqual([
          ["one", 1],
          ["two", 2],
          ["three", 3],
        ]);
        expect(all[0]).toEqual({
          callId: "one",
          n: 1,
          tool: "bash",
          input: { command: "make\u2400" },
          isOver: false,
          needsPerson: false,
          isMuted: false,
        });
      }),
    );

    it.effect("keeps none of a thread that is not there", () =>
      Effect.gen(function* () {
        const call = callIn(ThreadId.make("00000000-0000-4000-8000-000000000000"));
        const exit = yield* Effect.exit((yield* LeftCallStore).add({ ...call, tool: "bash", input: {} }));
        expect(exit._tag).toBe("Failure");
      }),
    );

    it.effect("keeps what a call came to first, and has it among those that run until then", () =>
      Effect.gen(function* () {
        const store = yield* LeftCallStore;
        const call = callIn(yield* started);
        const mine = Effect.map(store.running, (all) => all.filter(({ threadId }) => threadId === call.threadId));
        yield* store.add({ ...call, tool: "bash", input: {} });
        yield* store.add({ ...call, callId: CallId.make("two"), tool: "bash", input: {} });
        const before = yield* mine;
        const ended = [
          yield* store.end({ ...call, outcome: outcomeOf("one"), endedBy: CallId.make("stop") }),
          yield* store.end({ ...call, outcome: outcomeOf("one", "again"), endedBy: null }),
          yield* store.end({ ...call, callId: CallId.make("three"), outcome: outcomeOf("three"), endedBy: null }),
        ];
        const one = (yield* store.all).find(({ threadId }) => threadId === call.threadId);
        expect(before.map(({ callId }) => callId).toSorted((a, b) => a.localeCompare(b))).toEqual(["one", "two"]);
        expect(ended).toEqual([true, false, false]);
        expect(one).toMatchObject({ callId: "one", outcome: outcomeOf("one"), endedBy: "stop" });
        expect(yield* mine).toEqual([{ threadId: call.threadId, callId: "two" }]);
        expect((yield* store.ofThread(call.threadId)).map(({ isOver }) => isOver)).toEqual([true, false]);
      }),
    );

    it.effect("knows whether a call waits for what the person types", () =>
      Effect.gen(function* () {
        const store = yield* LeftCallStore;
        const call = callIn(yield* started);
        yield* store.add({ ...call, tool: "bash", input: {} });
        yield* store.add({ ...call, callId: CallId.make("two"), tool: "bash", input: {} });
        const needs = Effect.map(store.ofThread(call.threadId), (all) => all.map(({ needsPerson }) => needsPerson));
        yield* store.setNeedsPerson({ ...call, needsPerson: true });
        const during = yield* needs;
        yield* store.setNeedsPerson({ ...call, needsPerson: false });
        expect([during, yield* needs]).toEqual([
          [true, false],
          [false, false],
        ]);
      }),
    );

    it.effect("keeps which calls an agent has muted, however often it does", () =>
      Effect.gen(function* () {
        const store = yield* LeftCallStore;
        const call = callIn(yield* started);
        yield* store.add({ ...call, tool: "bash", input: {} });
        yield* store.add({ ...call, callId: CallId.make("two"), tool: "bash", input: {} });
        yield* store.mute(call);
        yield* store.mute(call);
        expect((yield* store.ofThread(call.threadId)).map(({ isMuted }) => isMuted)).toEqual([true, false]);
      }),
    );

    it.effect("has an agent told of a silence twice, an hour apart, and of none once the call is over", () =>
      Effect.gen(function* () {
        const store = yield* LeftCallStore;
        const call = callIn(yield* started);
        const tell = (now: number, { since = NOON - HOUR, silent = "one" } = {}) =>
          store.tellSilent({ ...call, silent: CallId.make(silent), since, now });
        const unknown = yield* tell(NOON);
        yield* store.add({ ...call, tool: "codemode", input: {} });
        const told = [
          yield* tell(NOON),
          yield* tell(NOON + HOUR / 2),
          // One that a script has called is another silence.
          yield* tell(NOON + HOUR / 2, { silent: "one/1" }),
          yield* tell(NOON + HOUR),
          yield* tell(NOON + 9 * HOUR),
          // It has printed since.
          yield* tell(NOON + 9 * HOUR, { silent: "one/1", since: NOON + 8 * HOUR }),
        ];
        yield* store.end({ ...call, outcome: outcomeOf("one"), endedBy: null });
        const over = yield* tell(NOON + 9 * HOUR, { silent: "one/2" });
        const nothing = { nth: undefined, next: undefined };
        expect(told).toEqual([
          { nth: 1, next: NOON + HOUR },
          { nth: undefined, next: NOON + HOUR },
          { nth: 1, next: NOON + HOUR / 2 + HOUR },
          { nth: 2, next: undefined },
          nothing,
          nothing,
        ]);
        expect([unknown, over]).toEqual([nothing, nothing]);
      }),
    );
  });
};
