import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { expect, it } from "@effect/vitest";

import { QuickJsVmLive } from "../src/scripts/QuickJsVmLive.ts";
import { progressOf, runScript } from "../src/scripts/runScript.ts";
import type { ScriptRecord } from "../src/scripts/ScriptJournal.ts";
import { ScriptVm } from "../src/scripts/ScriptVm.ts";
import type { CallAnswer, MadeCall, ScriptEnd } from "../src/scripts/ScriptVm.ts";

const isJson = Schema.is(Schema.Json);

/** What outlives a process. */
const makeKept = () => {
  const made: Array<MadeCall> = [];
  const answers: Array<CallAnswer> = [];
  const start = { seed: 7, startedAt: 1_800_000_000_000, tools: ["work"] };
  return { record: (): ScriptRecord => ({ start, made: [...made], answers: [...answers] }), made, answers };
};
type Kept = ReturnType<typeof makeKept>;

/** A process that runs the script, and stops at a write: right before it is kept, or right after. */
const processOf = (
  kept: Kept,
  code: string,
  started: Array<number>,
  stop?: { write: number; isKept: boolean },
  again: Array<number> = [],
  before: (call: MadeCall) => Effect.Effect<void> = () => Effect.void,
) =>
  Effect.gen(function* () {
    const stopped = yield* Deferred.make<undefined>();
    let writes = 0;
    const write = (keep: () => void) =>
      Effect.suspend(() => {
        writes += 1;
        const isLast = writes === stop?.write;
        if (!isLast || stop.isKept) {
          keep();
        }
        return isLast ? Effect.andThen(Deferred.succeed(stopped, undefined), Effect.never) : Effect.void;
      });
    const end = yield* Effect.raceFirst(
      runScript({
        code,
        vm: yield* ScriptVm,
        start: kept.record().start,
        progress: progressOf(kept.record()),
        journal: {
          made: (calls) => write(() => kept.made.push(...calls)),
          answered: (answers) => write(() => kept.answers.push(...answers)),
        },
        changed: () => Effect.void,
        make: (call, isAgain) =>
          Effect.gen(function* () {
            const { n, input } = call;
            yield* before(call);
            (isAgain ? again : started).push(n);
            // oxlint-disable-next-line loft/tests-wait -- answers come in another order than they were asked for
            yield* Effect.sleep(`${(n * 7) % 11} millis`);
            return { value: isJson(input) ? input : null, isError: n === 3 };
          }),
        stopping: ({ n }) => `${n} was stopped`,
        ended: () => {},
      }).pipe(Effect.scoped),
      Deferred.await(stopped),
    );
    return { end, writes };
  });

// What it calls next depends on which call was the fastest, on the time and on chance.
const CODE = `
  const all = [];
  const work = async (what) => { all.push(await tools.work({ what })); };
  await Promise.all(["a", "b", "c", "d"].map((what) => work(what).catch(() => all.push({ what: "caught" }))));
  await Promise.race([work(all[0].what + Math.random()), work("slow" + Date.now())]);
  for (const what of all.slice(0, 3)) await work(what.what + "!" + new Date().getTime());
  return all.length;
`;

const runWith = <A, E>(effect: Effect.Effect<A, E, ScriptVm>) =>
  effect.pipe(Effect.provide(Layer.fresh(QuickJsVmLive)));
const NO_END: ScriptEnd = { isError: false, text: undefined, printed: [] };
const once = (code: string) => runWith(Effect.map(processOf(makeKept(), code, []), ({ end }) => end ?? NO_END));

it.live("comes to the same end wherever it was cut off, and starts no call twice", () =>
  Effect.gen(function* () {
    const outcomes = yield* runWith(
      Effect.gen(function* () {
        const { writes } = yield* processOf(makeKept(), CODE, []);
        const cuts = Array.from({ length: writes }, (_, index) => index + 1).flatMap((write) => [
          { write, isKept: true },
          { write, isKept: false },
        ]);
        return yield* Effect.forEach(
          cuts,
          Effect.fnUntraced(function* (stop) {
            const kept = makeKept();
            const started: Array<number> = [];
            yield* processOf(kept, CODE, started, stop);
            // And once more, a little further.
            yield* processOf(kept, CODE, started, { ...stop, write: 2 });
            const { end } = yield* processOf(kept, CODE, started);
            return { end, started };
          }),
          { concurrency: 4 },
        );
      }),
    );
    expect(outcomes.length).toBeGreaterThan(10);
    for (const { end, started } of outcomes) {
      expect(end).toMatchObject({ isError: false });
      expect(Number(end?.text)).toBeGreaterThanOrEqual(8);
      expect(new Set(started).size).toBe(started.length);
    }
  }),
);

it.live("ends a script that goes another way than before, and calls nothing for it", () =>
  Effect.gen(function* () {
    const kept = makeKept();
    kept.made.push({ n: 1, name: "work", input: { what: "other" } });
    kept.answers.push({ n: 1, at: 1_800_000_000_001, value: "1", isError: false });
    const started: Array<number> = [];
    const { end } = yield* runWith(processOf(kept, CODE, started));
    expect(end).toMatchObject({ isError: true });
    expect(end?.text).toContain("other calls than before");
    expect(started).toEqual([]);
  }),
);

it.live.each([
  { how: "as it is", call: "tools.work('c')" },
  { how: "with a time", call: "tools.work('c', { timeout: 60_000 })" },
])("says which call failed, of one that was made $how", ({ call }) =>
  Effect.gen(function* () {
    const { text } = yield* once(`await tools.work("a"); await tools.work("b"); return await ${call};`);
    expect(text?.split("\n")[0]).toMatch(/^Error: work: .*c/);
  }),
);

it.live.each(["mcp__loft__work", "mcp_loft_tools_work", "loft_work"])(
  "calls a tool by the name that a harness shows its model: %s",
  (name) =>
    Effect.gen(function* () {
      const kept = makeKept();
      const code = `await tools.${name}("a"); await tools.${name}("b", { timeout: 60_000 }); return "${name}" in tools;`;
      const { end } = yield* runWith(processOf(kept, code, []));
      expect(end).toMatchObject({ isError: false, text: "true" });
      expect(kept.made.map(({ name: made, input }) => [made, Array.isArray(input) ? input[1] : input])).toEqual([
        ["work", "a"],
        ["stoppable", "work"],
      ]);
    }),
);

it.live("ends a script that takes too much memory, and the server goes on", () =>
  Effect.gen(function* () {
    const end = yield* once("const all = []; for (;;) all.push('x'.repeat(1000) + all.length);");
    expect(end).toMatchObject({ isError: true });
    expect(end.text).toMatch(/memory/);
  }),
);

it.live("does not make calls that nobody waits for", () =>
  Effect.gen(function* () {
    const started: Array<number> = [];
    yield* runWith(processOf(makeKept(), "tools.work({}); return 1", started));
    expect(started).toEqual([]);
  }),
);

it.live("does not make a call again that was cut off, if the script ends without it", () =>
  Effect.gen(function* () {
    const kept = makeKept();
    kept.made.push({ n: 1, name: "work", input: "loose" }, { n: 2, name: "work", input: "awaited" });
    kept.answers.push({ n: 2, at: 1_800_000_000_001, value: "1", isError: false });
    const again: Array<number> = [];
    const { end } = yield* runWith(
      processOf(kept, 'tools.work("loose"); return await tools.work("awaited")', [], undefined, again),
    );
    expect(end).toMatchObject({ isError: false, text: "1" });
    expect(again).toEqual([]);
  }),
);

it.live("keeps what a script hands out with its last words, and counts none of it as a call without an answer", () =>
  Effect.gen(function* () {
    const kept = makeKept();
    const { end } = yield* runWith(
      processOf(kept, `emit("one"); emit({ two: 2 }, { wake: false }); return "done";`, []),
    );
    expect(end).toMatchObject({ isError: false, text: "done", left: 0 });
    expect(kept.made.map(({ name, input }) => [name, input])).toEqual([
      ["emit", ["one"]],
      ["emit", [{ two: 2 }, { wake: false }]],
    ]);
  }),
);

// The one that it stops would go on for as long as the test.
const STOPS = `
  const stopping = new AbortController();
  const long = tools.work({ what: "long" }, { signal: stopping.signal }).then(() => "came", (error) => error.name + ": " + error.message);
  const quick = await tools.work({ what: "quick" });
  stopping.abort();
  const said = await long;
  await tools.work({ what: "after " + said });
  return said;
`;

const slow = (kept: Kept, stop?: { write: number; isKept: boolean }) =>
  processOf(kept, STOPS, [], stop, [], ({ name }) => (name === "stoppable" ? Effect.never : Effect.void));

it.live("stops one call and goes on, and comes to the same end wherever it was cut off", () =>
  Effect.gen(function* () {
    const ends = yield* runWith(
      Effect.gen(function* () {
        const { end: whole, writes } = yield* slow(makeKept());
        const others = yield* Effect.forEach(
          Array.from({ length: writes }, (_, index) => index + 1).flatMap((write) => [
            { write, isKept: true },
            { write, isKept: false },
          ]),
          Effect.fnUntraced(function* (stop) {
            const kept = makeKept();
            yield* slow(kept, stop);
            return (yield* slow(kept)).end;
          }),
          { concurrency: 4 },
        );
        return [whole, ...others];
      }),
    );
    expect(ends.length).toBeGreaterThan(8);
    expect(new Set(ends.map((end) => JSON.stringify(end))).size).toBe(1);
    expect(ends[0]).toMatchObject({ isError: false, text: "AbortError: work: 1 was stopped", left: 0 });
  }),
);
