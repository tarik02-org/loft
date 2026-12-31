import { CallId } from "@loft/domain/CallId";
import { ThreadId } from "@loft/domain/Thread";
import { expect, layer } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";

import { ScriptJournal } from "../../../src/scripts/ScriptJournal.ts";
import type { CallAnswer, MadeCall, ScriptStart } from "../../../src/scripts/ScriptVm.ts";

/** Threads whose agents run scripts, wherever they are kept. */
export class ScriptGround extends Context.Service<ScriptGround, { readonly thread: Effect.Effect<ThreadId> }>()(
  "@loft/server/test/ScriptGround",
) {}

export const START: ScriptStart = { seed: 7, startedAt: 1_800_000_000_000.5, tools: ["bash"] };
export const madeCall = (n: number, input: MadeCall["input"] = { command: `echo ${n}` }): MadeCall => ({
  n,
  name: "bash",
  input,
});
const answerOf = (n: number, value: CallAnswer["value"] = `${n}`, isError = false): CallAnswer => ({
  n,
  at: START.startedAt + n,
  value,
  isError,
});

/** What a journal of scripts promises, wherever it is kept. */
export const scriptJournalContract = <E>(where: Layer.Layer<ScriptJournal | ScriptGround, E>) => {
  layer(where)("a journal of scripts", (it) => {
    const script = Effect.gen(function* () {
      const id = { threadId: yield* (yield* ScriptGround).thread, callId: CallId.make("call") };
      return { journal: yield* ScriptJournal, id };
    });

    it.effect("has a script as it was begun first, by itself in its thread and its call", () =>
      Effect.gen(function* () {
        const { journal, id } = yield* script;
        const unknown = yield* journal.find(id);
        const begun = yield* journal.open(id, START);
        yield* journal.made(id, [madeCall(1)]);
        const again = yield* journal.open(id, { ...START, seed: 8 });
        const other = yield* journal.open({ ...id, callId: CallId.make("other") }, { ...START, seed: 9 });
        expect(unknown).toBeUndefined();
        expect(begun).toEqual({ start: START, made: [], answers: [] });
        expect(again).toEqual({ start: START, made: [madeCall(1)], answers: [] });
        expect(other).toEqual({ start: { ...START, seed: 9 }, made: [], answers: [] });
      }),
    );

    it.effect("begins none in a thread that is not there, and takes no call of a script that is not", () =>
      Effect.gen(function* () {
        const { journal, id } = yield* script;
        const nowhere = { ...id, threadId: ThreadId.make("00000000-0000-4000-8000-000000000000") };
        const exits = [
          yield* Effect.exit(journal.open(nowhere, START)),
          yield* Effect.exit(journal.made(id, [madeCall(1)])),
        ];
        expect(exits.map(({ _tag }) => _tag)).toEqual(["Failure", "Failure"]);
      }),
    );

    it.effect("has calls by their numbers, and answers in the order in which the script got them", () =>
      Effect.gen(function* () {
        const { journal, id } = yield* script;
        yield* journal.open(id, START);
        yield* journal.made(id, [madeCall(2), madeCall(1)]);
        yield* journal.made(id, [madeCall(3)]);
        // Written again, as nobody heard that it was.
        yield* journal.made(id, [madeCall(3, { command: "another" })]);
        yield* journal.answered(id, [answerOf(3), answerOf(1, null)], 0);
        yield* journal.answered(id, [answerOf(2, { why: "It broke" }, true)], 2);
        expect(yield* journal.find(id)).toEqual({
          start: START,
          made: [madeCall(1), madeCall(2), madeCall(3)],
          answers: [answerOf(3), answerOf(1, null), answerOf(2, { why: "It broke" }, true)],
        });
      }),
    );

    it.effect("keeps any text whole that a command may print", () =>
      Effect.gen(function* () {
        const { journal, id } = yield* script;
        const odd = "a zero \u0000 and half a sign \ud800";
        yield* journal.open(id, START);
        yield* journal.made(id, [madeCall(1, [odd])]);
        yield* journal.answered(id, [answerOf(1, odd)], 0);
        const found = yield* journal.find(id);
        expect([found?.made[0]?.input, found?.answers[0]?.value]).toEqual([[odd], odd]);
      }),
    );

    it.effect("hides something in all that there is of one script, and in no other", () =>
      Effect.gen(function* () {
        const { journal, id } = yield* script;
        const beside = { ...id, callId: CallId.make("beside") };
        for (const one of [id, beside]) {
          yield* journal.open(one, START);
          yield* journal.made(one, [madeCall(1, "pearl"), madeCall(2, "pearl")]);
          yield* journal.answered(one, [answerOf(1, "pearl")], 0);
        }
        yield* journal.hide(id, (value) => (value === "pearl" ? "***" : value));
        const [hidden, other] = [yield* journal.find(id), yield* journal.find(beside)];
        expect(hidden).toMatchObject({ made: [{ input: "***" }, { input: "***" }], answers: [answerOf(1, "***")] });
        // One that had no answer has none now either.
        expect(hidden?.answers).toHaveLength(1);
        expect(other).toMatchObject({ made: [{ input: "pearl" }, { input: "pearl" }], answers: [{ value: "pearl" }] });
      }),
    );

    it.effect("forgets a script with its calls", () =>
      Effect.gen(function* () {
        const { journal, id } = yield* script;
        yield* journal.open(id, START);
        yield* journal.made(id, [madeCall(1)]);
        yield* journal.forget(id);
        const gone = yield* journal.find(id);
        yield* journal.open(id, START);
        expect(gone).toBeUndefined();
        expect(yield* journal.find(id)).toEqual({ start: START, made: [], answers: [] });
      }),
    );
  });
};
