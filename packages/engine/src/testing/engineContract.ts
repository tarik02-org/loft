import { photo } from "@loft/domain/testing/photo";
import { PIXEL } from "@loft/domain/testing/pixel";
import { CallId } from "@loft/domain/CallId";
import type { ModelId } from "@loft/domain/Model";
import { makeLeapingClock } from "@loft/domain/testing/leapingClock";
import { stays, waitFor } from "@loft/domain/testing/waiting";
import { answerIn } from "@loft/domain/ToolFacts";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import { describe, expect, it } from "@effect/vitest";

import type { Engine, EngineEvent, EngineSession, OpenOptions, SessionSettings } from "../Engine.ts";
import * as Tool from "../Tool.ts";
import { begin, call, makeKept, newSession, settingsFor, until } from "./kit.ts";
import type { Kept } from "./kit.ts";

export interface EngineUnderTest {
  readonly name: string;
  /**
   * The engine of a new process, over the same records each time. Its model is a stand-in that does the same for all:
   * `! tool {json}` calls a tool, `then ! tool {json}` below that another one after it, `?` is answered with all messages that the session knows, `end?` with the end of what the last tool answered, as the model has it, anything else with itself.
   * `images?` is answered with `I see: 2`, for all that the model is given with messages and by tools, `effort?` with
   * `I think: low`, and `refuse?` with an error that says `Not today`.
   */
  readonly make: <A, E>(use: (engine: Engine) => Effect.Effect<A, E, Scope.Scope>) => Effect.Effect<A, E>;
  readonly model: ModelId;
  /**
   * Has the model say only half of its next answer, and the rest once what this answers with is done. For an engine whose
   * model is asked by another process: on a busy machine that may hand over a whole answer at once.
   */
  readonly halt?: Effect.Effect<Effect.Effect<void>>;
  /**
   * A program of somebody else has the record, and only it can write to that. So Loft tells the agent in a message what
   * the last call before a rest came to, and a fork from right before a summary may begin with the summary.
   */
  readonly keepsOwnRecord?: boolean;
  /** It names no places where another session could begin, so a fork gets what was said as a text. */
  readonly hasNoForkPoints?: boolean;
  /**
   * Has its program ask for its tools in vain until it is let go, as on a machine that has too much to do. For an engine
   * whose program is told of them only then.
   */
  readonly holdTools?: Effect.Effect<
    { /** How many times it was asked. */ readonly asked: () => number; readonly letGo: Effect.Effect<void> },
    never,
    Scope.Scope
  >;
  /** Its program is given them as it starts, and asks only for others. */
  readonly startsWithTools?: boolean;
  /** It cannot be told that a call is the last one, so its model may be asked once more before Loft has stopped it. */
  readonly mayAskOnceMore?: boolean;
}

const textOf = (event: EngineEvent): string => {
  switch (event._tag) {
    case "Item":
      return event.content._tag === "Assistant" && event.content.toolCalls.length > 0
        ? `calls ${event.content.toolCalls.map(({ name }) => name).join()}`
        : event.content._tag === "ToolResult"
          ? `${event.content.isError ? "failed" : "got"} ${event.content.text}`
          : "answers";
    case "Ended":
      return event.state;
    case "Taken":
      return `takes ${event.messageId}`;
    case "GivenBack":
      return `gives back ${event.messageId}`;
    case "Opened":
    case "Compacted":
    case "ForkPoint":
      return event._tag;
  }
};
/** What happened, without what only names a place. */
const story = (kept: Kept) =>
  kept
    .once()
    .filter(({ _tag }) => _tag !== "ForkPoint" && _tag !== "Opened")
    .map(textOf);
const answers = (kept: Kept) =>
  kept
    .once()
    .flatMap((event) =>
      event._tag === "Item" && event.content._tag === "Assistant" && event.content.toolCalls.length === 0
        ? [event.content.text]
        : [],
    );
const hasBegun = (kept: Kept) => kept.once().some(({ _tag }) => _tag === "Item" || _tag === "Ended");
/** Tools that show what an engine does with them. */
const makeTools = (kept: Kept) => {
  const calls: Array<{ readonly callId: CallId; readonly wasTold: boolean }> = [];
  const ends: Array<"stopped" | "resumes"> = [];
  const go = Deferred.makeUnsafe<void>();
  /** Calls that were about to begin what nobody could go on with, and those that did. */
  const [asked, begun]: [Array<string>, Array<string>] = [[], []];
  const wasTold = (callId: CallId) =>
    kept.events.some(
      (event) =>
        event._tag === "Item" &&
        event.content._tag === "Assistant" &&
        event.content.toolCalls.some((one) => one.callId === callId),
    );
  const tools = [
    Tool.make({
      name: "echo",
      description: "Says it",
      input: Schema.Struct({ text: Schema.String }),
      run: ({ text }) => Effect.succeed(text),
    }),
    Tool.make({
      name: "over",
      description: "Says that the work is done",
      input: Schema.Struct({}),
      run: () => Effect.succeed({ text: "that was all", endsTurn: true }),
    }),
    Tool.make({
      name: "fail",
      description: "Fails",
      input: Schema.Struct({}),
      run: () => Effect.fail(new Tool.ToolFailure({ message: "No luck" })),
    }),
    Tool.make({
      name: "look",
      description: "Shows a picture",
      input: Schema.Struct({}),
      readOnly: true,
      run: () => Effect.map(photo, (bytes) => ({ text: "a photo", images: [{ mimeType: "image/png", bytes }] })),
    }),
    Tool.make({
      name: "wait",
      description: "Waits",
      input: Schema.Struct({}),
      resumable: true,
      run: (_input, { callId, output, resumes }) =>
        Effect.gen(function* () {
          calls.push({ callId, wasTold: wasTold(callId) });
          output("waiting");
          yield* Deferred.await(go);
          return "waited";
        }).pipe(Effect.onInterrupt(() => Effect.sync(() => void ends.push(resumes() ? "resumes" : "stopped")))),
    }),
    Tool.make({
      name: "later",
      description: "Begins something that nobody can go on with, but only after a while",
      input: Schema.Struct({}),
      resumable: true,
      run: (_input, { callId }) =>
        Effect.gen(function* () {
          calls.push({ callId, wasTold: wasTold(callId) });
          yield* Deferred.await(go);
          asked.push(callId);
          yield* yield* Tool.CallNeedsEnd;
          begun.push(callId);
          return "done later";
        }),
    }),
    Tool.make({
      name: "stay",
      description: "Waits, and nobody can go on with it",
      input: Schema.Struct({}),
      run: (_input, { callId }) =>
        Effect.gen(function* () {
          calls.push({ callId, wasTold: wasTold(callId) });
          yield* Deferred.await(go);
          return "stayed";
        }),
    }),
  ];
  return { tools, calls, ends, asked, begun, letGo: Deferred.succeed(go, undefined) };
};

/** In a scope of its own, which is a process that ends. */
const inProcess = <A, E>(use: Effect.Effect<A, E, Scope.Scope>) => Effect.scoped(use);

const FRUIT = ["pears", "plums", "figs", "dates"];

/**
 * What every engine has to do for Loft, whatever it is: `docs/internals/harnesses.md`, "The contract". Two rules are
 * not in here, as no stand-in could have them the same for all, and each engine has tests of its own for them: until
 * when a provider's limit lasts, which each protocol says in its way, and from how many tokens on a conversation is
 * summed up by itself, which each engine counts in its own.
 */
export const engineContract = ({
  name,
  make,
  model,
  halt = Effect.succeed(Effect.void),
  keepsOwnRecord = false,
  hasNoForkPoints = false,
  mayAskOnceMore = false,
  holdTools,
  startsWithTools = false,
}: EngineUnderTest): void => {
  const settings = settingsFor(model);

  /** Time passes only as a test has it pass, but for what takes less than any limit here. */
  const inTime = <A, E>(
    use: (engine: Engine, time: Omit<ReturnType<typeof makeLeapingClock>, "clock">) => Effect.Effect<A, E, Scope.Scope>,
  ) => {
    const { clock, ...time } = makeLeapingClock({ from: 5000 });
    return make((engine) => use(engine, time)).pipe(Effect.provideService(Clock.Clock, clock));
  };

  /** A session with tools that show what it does with them. */
  const open = Effect.fnUntraced(function* (
    engine: Engine,
    kept: Kept,
    { wanted = settings, ...options }: Partial<OpenOptions> & { readonly wanted?: SessionSettings } = {},
  ) {
    const { tools, ...observed } = makeTools(kept);
    return { ...observed, ...(yield* begin(engine, kept, { tools, settings: wanted, ...options })) };
  });

  describe(`the contract of engines: ${name}`, () => {
    it.live("tells what it takes and says, in order, and that it is done", () =>
      Effect.gen(function* () {
        const kept = makeKept();
        yield* make((engine) =>
          Effect.gen(function* () {
            const { say } = yield* open(engine, kept);
            yield* say("hello", "m1");
            yield* say("again", "m2");
          }),
        );
        expect(story(kept)).toEqual(["takes m1", "answers", "done", "takes m2", "answers", "done"]);
        expect(answers(kept)[0]).toContain("hello");
        // Nothing was told twice, and nothing has the name of something else.
        expect(kept.once()).toEqual(kept.events);
      }),
    );

    it.live("gives the model a message as it is, also where it begins like a command of its own", () =>
      Effect.gen(function* () {
        const kept = makeKept();
        const instructions = "<skills>\n# Skill: forms\n\nFill it with $1 and /slashes.\n</skills>";
        const texts = [
          "/forms fill this",
          "/compact",
          "$forms fill this",
          `[$forms](loft:skill/forms) fill this\n\n${instructions}`,
        ];
        yield* make((engine) =>
          Effect.gen(function* () {
            const { say } = yield* open(engine, kept);
            yield* Effect.forEach(texts, (text, index) => say(text, `m${index}`), { discard: true });
            yield* say("?", "last");
          }),
        );
        expect(answers(kept)).toHaveLength(texts.length + 1);
        for (const text of texts) {
          expect(answers(kept).at(-1)).toContain(text);
        }
      }),
    );

    it.live("shows an answer as it comes, and nothing once it is told", () =>
      Effect.gen(function* () {
        const kept = makeKept();
        yield* make((engine) =>
          Effect.gen(function* () {
            const { say } = yield* open(engine, kept);
            const goOn = yield* halt;
            const seen = until("the beginning of the answer", () =>
              kept.lives.some(({ partial }) => partial !== null && partial.text !== ""),
            );
            yield* Effect.all([say("one two three four five six ".repeat(30).trim()), Effect.andThen(seen, goOn)], {
              concurrency: 2,
              discard: true,
            });
            yield* until("all that was said to be stored", () => kept.lives.at(-1)?.partial === null);
          }),
        );
        const partials = kept.lives.flatMap(({ partial }) => (partial === null ? [] : [partial.text]));
        const [whole = ""] = answers(kept);
        expect(partials[0]?.length).toBeLessThan(whole.length);
        expect(whole).toContain(partials.at(-1));
      }),
    );

    it.live("calls tools, once Loft knows of the call, and gives the agent what they answer", () =>
      Effect.gen(function* () {
        const kept = makeKept();
        const calls = yield* make((engine) =>
          Effect.gen(function* () {
            const { say, calls: made, letGo } = yield* open(engine, kept);
            yield* letGo;
            yield* say(call("echo", { text: "hi" }), "m1");
            yield* say(call("fail"), "m2");
            yield* say(call("look"), "m3");
            yield* say(call("echo", { wrong: 1 }), "m4");
            yield* say(call("wait"), "m5");
            return made;
          }),
        );
        const told = story(kept);
        expect(told.slice(0, 5)).toEqual(["takes m1", "calls echo", "got hi", "answers", "done"]);
        expect(told.slice(5, 10)).toEqual(["takes m2", "calls fail", "failed No luck", "answers", "done"]);
        expect(told.slice(10, 15)).toEqual(["takes m3", "calls look", "got a photo", "answers", "done"]);
        // What does not fit is the agent's to mend.
        expect(told[17]).toMatch(/^failed /);
        expect(calls).toEqual([{ callId: expect.any(String), wasTold: true }]);
      }),
    );

    it.live(
      "ends the turn with a call that says so, without asking the model once more, and goes on after that in another process",
      () =>
        Effect.gen(function* () {
          const kept = makeKept();
          const asked = () => kept.works.filter(({ _tag }) => _tag === "ModelCall").length;
          const counts = yield* make((engine) =>
            Effect.gen(function* () {
              yield* inProcess(Effect.flatMap(open(engine, kept), ({ say }) => say(call("over"), "m1")));
              const first = asked();
              const from = { _tag: "Resume", native: kept.native() } as const;
              yield* inProcess(Effect.flatMap(open(engine, kept, { from }), ({ say }) => say("?", "m2")));
              return [first, asked() - first];
            }),
          );
          expect(story(kept)).toEqual([
            "takes m1",
            "calls over",
            "got that was all",
            "done",
            "takes m2",
            "answers",
            "done",
          ]);
          expect(answers(kept).at(-1)).toContain("?");
          const [first = 0, second] = counts;
          expect({ first, second }).toEqual({ first: mayAskOnceMore && first === 2 ? 2 : 1, second: 1 });
        }),
    );

    it.live("shows the model the images of a message, and those that a call answers with", () =>
      Effect.gen(function* () {
        const kept = makeKept();
        const image = { mimeType: "image/png" as const, bytes: PIXEL };
        yield* make((engine) =>
          Effect.gen(function* () {
            const { say } = yield* open(engine, kept);
            yield* say("images?", "m1", [image]);
            yield* say(call("look"), "m2");
            yield* say("images?", "m3");
          }),
        );
        const seen = answers(kept);
        expect(seen[0]).toContain("I see: 1");
        expect(seen.at(-1)).toContain("I see: 2");
      }),
    );

    it.live("has the model think as hard as it is told to", () =>
      Effect.gen(function* () {
        const kept = makeKept();
        yield* make((engine) =>
          Effect.gen(function* () {
            yield* (yield* open(engine, kept, { wanted: { ...settings, effort: "low" } })).say("effort?");
          }),
        );
        expect(answers(kept)[0]).toContain("I think: low");
      }),
    );

    it.live("ends a turn as failed after as many rounds of calls as it may take, and counts anew for the next", () =>
      Effect.gen(function* () {
        const kept = makeKept();
        yield* make((engine) =>
          Effect.gen(function* () {
            const { say } = yield* open(engine, kept, { wanted: { ...settings, maxSteps: 2 } });
            const once = call("echo", { text: "hi" });
            yield* say(`${once}\nthen ${once}\nthen ${once}`, "m1");
            yield* say(once, "m2");
          }),
        );
        const round = ["calls echo", "got hi"];
        expect(story(kept)).toEqual([
          "takes m1",
          ...round,
          ...round,
          "failed",
          "takes m2",
          ...round,
          "answers",
          "done",
        ]);
        const ended = kept.events.find((event) => event._tag === "Ended");
        expect(ended).toMatchObject({ reason: expect.stringMatching(/\w/) });
      }),
    );

    it.live("says why a turn failed, once, and goes on with the next message", () =>
      Effect.gen(function* () {
        const kept = makeKept();
        yield* make((engine) =>
          Effect.gen(function* () {
            const { say } = yield* open(engine, kept);
            yield* say("refuse?", "m1");
            yield* say("hello", "m2");
          }),
        );
        const ends = kept.once().flatMap((event) => (event._tag === "Ended" ? [event.state] : []));
        expect(ends).toEqual(["failed", "done"]);
        // By the item that has the error, or else with the end.
        const why = kept
          .once()
          .flatMap((event) =>
            event._tag === "Ended"
              ? [event.reason]
              : event._tag === "Item" && event.content._tag === "Assistant"
                ? [event.content.error]
                : [],
          )
          .filter((reason) => typeof reason === "string");
        expect(why).toEqual([expect.stringContaining("Not today")]);
        expect(answers(kept).at(-1)).toContain("hello");
      }),
    );

    it.live("tells of each request to the model how long it took, and what", () =>
      Effect.gen(function* () {
        const kept = makeKept();
        yield* make((engine) =>
          Effect.gen(function* () {
            yield* (yield* open(engine, kept)).say(call("echo", { text: "hi" }));
            yield* until("what it measured of both turns", () => kept.works.length > 1);
          }),
        );
        expect(kept.works).toHaveLength(2);
        for (const work of kept.works) {
          expect(work).toMatchObject({ _tag: "ModelCall", model, outcome: expect.stringMatching(/\w/) });
          expect(work.to).toBeGreaterThanOrEqual(work.from);
          expect(work._tag === "ModelCall" ? work.used?.output : 0).toBeGreaterThan(0);
        }
      }),
    );

    it.live("answers a question on the side by what was said, if it can, and leaves the conversation as it was", () =>
      Effect.gen(function* () {
        const kept = makeKept();
        const answered = yield* make((engine) =>
          Effect.gen(function* () {
            const one = yield* open(engine, kept);
            yield* one.say("plums");
            const { aside } = one.session;
            if (aside === undefined) {
              return undefined;
            }
            const told = kept.events.length;
            const answer = yield* aside("?");
            yield* aside("on the side");
            expect(kept.events).toHaveLength(told);
            yield* one.say("?");
            return answer;
          }),
        );
        if (answered !== undefined) {
          expect(answered.text).toContain("plums");
          expect(Object.values(answered.used).reduce((sum, { output }) => sum + output, 0)).toBeGreaterThan(0);
          expect(answers(kept).at(-1)).toContain("plums");
          expect(answers(kept).at(-1)).not.toContain("on the side");
        }
      }),
    );

    it.live("takes other settings for what comes next, or says that it has to be opened again for them", () =>
      Effect.gen(function* () {
        const kept = makeKept();
        const id = newSession();
        const unchanged = yield* make((engine) =>
          Effect.gen(function* () {
            const changed = { ...settings, instructions: "Be brief.", maxSteps: 2 };
            const first = yield* Scope.fork(yield* Effect.scope);
            const one = yield* Scope.provide(open(engine, kept, { id }), first);
            yield* one.say("pears", "m1");
            const atRest = yield* one.session.configure({ ...settings });
            yield* one.submit(call("wait"), "m2");
            yield* until("the call that waits", () => one.calls.length === 1);
            const atWork = yield* one.session.configure({ ...settings });
            yield* one.session.configure(changed);
            yield* one.letGo;
            yield* waitFor("the end of the turn")(one.session.settled);
            // As Loft does it, once the agent rests.
            const isLater = (yield* one.session.configure(changed)) === "later";
            if (isLater) {
              yield* Scope.close(first, Exit.void);
            }
            const from = { _tag: "Resume", native: kept.native() } as const;
            const { say } = isLater ? yield* open(engine, kept, { id, from, wanted: changed }) : one;
            const once = call("echo", { text: "hi" });
            yield* say(`${once}\nthen ${once}\nthen ${once}`, "m3");
            yield* say("?", "m4");
            yield* Scope.close(first, Exit.void);
            return [atRest, atWork];
          }),
        );
        // Or Loft would open it again for each message.
        expect(unchanged).toEqual(["now", "now"]);
        const round = ["calls echo", "got hi"];
        expect(story(kept)).toEqual([
          "takes m1",
          "answers",
          "done",
          "takes m2",
          "calls wait",
          // What goes on is not cut off for it.
          "got waited",
          "answers",
          "done",
          "takes m3",
          ...round,
          ...round,
          "failed",
          "takes m4",
          "answers",
          "done",
        ]);
        expect(answers(kept).at(-1)).toContain("pears");
      }),
    );

    it.live("sums up when it is asked to, if it says that it can, and goes on from that, also in another process", () =>
      Effect.gen(function* () {
        const [kept, whole] = [makeKept(), makeKept()];
        const id = newSession();
        const big = Tool.make({
          name: "big",
          description: "Answers with a lot",
          input: Schema.Struct({ of: Schema.String }),
          run: ({ of }) => Effect.succeed(`${of} `.repeat(8000)),
        });
        const seen = yield* make((engine) =>
          Effect.gen(function* () {
            const first = yield* Scope.fork(yield* Effect.scope);
            const { say, session } = yield* Scope.provide(open(engine, kept, { id, tools: [big] }), first);
            const [can, has] = [engine.can.compact === true, session.compact !== undefined];
            if (session.compact !== undefined) {
              // The last of it may stay as it is.
              yield* Effect.forEach(FRUIT, (of) => say(call("big", { of }), of), { discard: true });
              const point = kept.events.findLast((event) => event._tag === "ForkPoint");
              yield* waitFor("the summary")(session.compact());
              yield* session.settled;
              yield* say("a few words", "m1");
              yield* say("a few words", "m2");
              yield* say("?", "m3");
              yield* Scope.close(first, Exit.void);
              const from = { _tag: "Resume", native: kept.native() } as const;
              yield* (yield* open(engine, kept, { id, from, tools: [big] })).say("?", "m4");
              if (point?._tag === "ForkPoint") {
                const before = { _tag: "Fork", native: kept.native(), at: point.at } as const;
                yield* (yield* open(engine, whole, { from: before, tools: [big] })).say("?", "m5");
              }
            }
            yield* Scope.close(first, Exit.void);
            return { can, has };
          }),
        );
        expect(seen.has).toBe(seen.can);
        const events = kept.once();
        const at = events.findIndex(({ _tag }) => _tag === "Compacted");
        const found = events[at];
        const names = events.slice(0, at).flatMap((event) => ("nativeId" in event ? [event.nativeId] : []));
        /** The tokens of all that was said from the summary on, up to where a message was taken. */
        const outputUpTo = (message: string) =>
          events
            .slice(
              at,
              events.findIndex((event) => event._tag === "Taken" && event.messageId === message),
            )
            .reduce((sum, event) => sum + ("used" in event ? (event.used.models[model]?.output ?? 0) : 0), 0);
        const about =
          found?._tag === "Compacted"
            ? {
                // It is of no turn, and there is one.
                told: story(kept).slice(FRUIT.length * 5),
                isSaid: /\w/.test(found.summary),
                // Something that Loft was told of, behind the first message.
                keepsLater: found.keepsFrom === undefined || names.indexOf(found.keepsFrom) > 0,
                known: answers(kept)
                  .slice(-2)
                  .map((answer) => [answer.includes(found.summary), answer.includes(FRUIT[0] ?? "")]),
                // What it took is told with it or with the answer after it, and not once more.
                isCountedOnce: outputUpTo("m2") > outputUpTo("m3") - outputUpTo("m2"),
                // One that takes it up where it was before the summary.
                knowsWhole: answers(whole)
                  .slice(-1)
                  .map((answer) => [answer.includes(found.summary), answer.includes(FRUIT[0] ?? "")]),
              }
            : undefined;
        const turns = ["m1", "m2", "m3", "m4"].flatMap((message) => [`takes ${message}`, "answers", "done"]);
        expect(about).toEqual(
          seen.can
            ? {
                told: ["Compacted", ...turns],
                isSaid: true,
                keepsLater: true,
                known: [
                  [true, false],
                  [true, false],
                ],
                isCountedOnce: true,
                knowsWhole: keepsOwnRecord ? [expect.any(Array)] : [[false, true]],
              }
            : undefined,
        );
      }),
    );

    it.live("tells what a tool knows of its answer, for the text as it is kept", () =>
      Effect.gen(function* () {
        const kept = makeKept();
        yield* make((engine) =>
          Effect.gen(function* () {
            const { say } = yield* open(engine, kept, {
              tools: [
                Tool.make({
                  name: "count",
                  description: "Counts, and says that there is more",
                  input: Schema.Struct({}),
                  run: () => Effect.succeed({ text: "один\ntwo\n\n[more]", exitCode: 0, answer: { start: 0, end: 8 } }),
                }),
                Tool.make({
                  name: "break",
                  description: "Ends with a code",
                  input: Schema.Struct({}),
                  run: () =>
                    Effect.fail(
                      new Tool.ToolFailure({
                        message: "why\n\nIt ended with 3",
                        exitCode: 3,
                        answer: { start: 0, end: 3 },
                      }),
                    ),
                }),
                Tool.make({
                  name: "nothing",
                  description: "Gives nothing, and says so",
                  input: Schema.Struct({}),
                  run: () => Effect.succeed({ text: "(nothing)", answer: { start: 0, end: 0 } }),
                }),
                Tool.make({
                  name: "plain",
                  description: "Says nothing of its answer",
                  input: Schema.Struct({}),
                  run: () => Effect.succeed("all of it"),
                }),
              ],
            });
            yield* Effect.forEach(["count", "break", "nothing", "plain"], (tool) => say(call(tool), tool));
          }),
        );
        const results = kept
          .once()
          .flatMap((event) => (event._tag === "Item" && event.content._tag === "ToolResult" ? [event.content] : []));
        expect(
          results.map((result) => ({
            name: result.name,
            exitCode: result.exitCode,
            answer: answerIn(result.text, result),
          })),
        ).toEqual([
          { name: "count", exitCode: 0, answer: "один\ntwo" },
          { name: "break", exitCode: 3, answer: "why" },
          { name: "nothing", exitCode: undefined, answer: "" },
          { name: "plain", exitCode: undefined, answer: "all of it" },
        ]);
        expect(results.map(({ text }) => text)).toEqual([
          "один\ntwo\n\n[more]",
          "why\n\nIt ended with 3",
          "(nothing)",
          "all of it",
        ]);
      }),
    );

    it.live("lets as much through as Loft does, so that the agent reads how a long command ended", () =>
      Effect.gen(function* () {
        const kept = makeKept();
        const end = "\n\nExit code 3";
        const failing = (called: string, line: string) => {
          const printed = line.repeat(Tool.LONGEST_OUTPUT).slice(0, Tool.LONGEST_OUTPUT - end.length);
          const message = `${printed}${end}`;
          const facts = { exitCode: 3, answer: { start: 0, end: printed.length } };
          const tool = Tool.make({
            name: called,
            description: "Prints a lot, and fails",
            input: Schema.Struct({}),
            run: () => Effect.fail(new Tool.ToolFailure({ message, ...facts })),
          });
          return { tool, message, result: { isError: true, ...facts } };
        };
        // Many lines, and few that take many bytes.
        const all = [failing("lines", "ok\n"), failing("wide", `${"Привіт 你好 ".repeat(500)}\n`)];
        yield* make((engine) =>
          Effect.gen(function* () {
            const { say } = yield* open(engine, kept, { tools: all.map(({ tool }) => tool) });
            for (const { tool } of all) {
              yield* say(call(tool.name), tool.name);
              yield* say("end?", `end of ${tool.name}`);
            }
          }),
        );
        const results = kept
          .once()
          .flatMap((event) => (event._tag === "Item" && event.content._tag === "ToolResult" ? [event.content] : []));
        expect(results.map(({ text }, index) => text === all[index]?.message)).toEqual([true, true]);
        expect(results).toMatchObject(all.map(({ result }) => result));
        expect(answers(kept).filter((text) => text.startsWith("It ended with: "))).toEqual([
          expect.stringMatching(/Exit code 3$/),
          expect.stringMatching(/Exit code 3$/),
        ]);
      }),
    );

    it.live("counts each token once", () =>
      Effect.gen(function* () {
        const kept = makeKept();
        yield* make((engine) =>
          Effect.gen(function* () {
            const { say } = yield* open(engine, kept);
            yield* say("a few words");
            yield* say("a few words");
            yield* until("what it measured of both turns", () => kept.works.length > 1);
          }),
        );
        const used = kept.events.flatMap((event) => ("used" in event ? [event.used] : []));
        const outputs = used.map(({ models }) => models[model]?.output ?? 0).filter((output) => output > 0);
        expect(outputs).toHaveLength(2);
        expect(outputs[1]).toBe(outputs[0]);
        // As each request to the model says it by itself.
        expect(outputs).toEqual(kept.works.map((work) => (work._tag === "ModelCall" ? work.used?.output : undefined)));
        expect(used.at(-1)?.context).toBeGreaterThan(0);
      }),
    );

    it.live("takes a message once, however often it is submitted, also in another process", () =>
      Effect.gen(function* () {
        const kept = makeKept();
        const held = yield* make((engine) =>
          Effect.gen(function* () {
            const id = newSession();
            yield* inProcess(
              Effect.gen(function* () {
                const { say } = yield* open(engine, kept, { id });
                yield* say("only once", "m1");
                yield* say("only once", "m1");
              }),
            );
            const unsure = { messages: ["m1", "m2"], items: [] };
            const from = { _tag: "Resume", native: kept.native() } as const;
            const { say, session } = yield* open(engine, kept, { id, from, unsure });
            yield* say("only once", "m1");
            yield* say("more", "m2");
            return [...session.held];
          }),
        );
        expect(story(kept)).toEqual(["takes m1", "answers", "done", "takes m2", "answers", "done"]);
        expect(held).toEqual(["m1"]);
      }),
    );

    it.live("stops a call for good, and goes on with the next message", () =>
      Effect.gen(function* () {
        const kept = makeKept();
        const ends = yield* make((engine) =>
          Effect.gen(function* () {
            const { submit, say, session, calls, ends: seen } = yield* open(engine, kept);
            yield* submit(call("wait"), "m1");
            yield* until("the call that waits", () => calls.length === 1);
            yield* session.stop;
            yield* session.settled;
            yield* say("and now", "m2");
            return seen;
          }),
        );
        expect(ends).toEqual(["stopped"]);
        const told = story(kept);
        expect(told.slice(0, 2)).toEqual(["takes m1", "calls wait"]);
        expect(told.slice(-4)).toEqual(["stopped", "takes m2", "answers", "done"]);
        const result = kept.events.find((event) => event._tag === "Item" && event.content._tag === "ToolResult");
        expect(result).toMatchObject({ content: { stopped: true } });
      }),
    );

    it.live(
      "gives back a message that it has not taken as it was stopped, and takes it once it is submitted again",
      () =>
        Effect.gen(function* () {
          const kept = makeKept();
          const canSteer = yield* make((engine) =>
            Effect.gen(function* () {
              if (engine.can.steer) {
                const { submit, say, session, calls } = yield* open(engine, kept);
                yield* submit(call("wait"), "m1");
                yield* until("the call that waits", () => calls.length === 1);
                yield* submit("mind the crane", "m2");
                yield* session.stop;
                yield* session.settled;
                yield* say("mind the crane", "m2");
              }
              return engine.can.steer;
            }),
          );
          const told = story(kept);
          expect(told.filter((one) => one.endsWith(" m2"))).toEqual(canSteer ? ["gives back m2", "takes m2"] : []);
          expect(told.slice(-3)).toEqual(canSteer ? ["takes m2", "answers", "done"] : []);
        }),
    );

    it.live("tells of no end when the process ends, and is taken up again with the call", () =>
      Effect.gen(function* () {
        const kept = makeKept();
        const id = newSession();
        const { ends, before, canFinish, second } = yield* make((engine) =>
          Effect.gen(function* () {
            const first = yield* Scope.fork(yield* Effect.scope);
            const { submit, calls, ends: seen } = yield* Scope.provide(open(engine, kept, { id }), first);
            yield* submit(call("wait"), "m1");
            yield* until("the call that waits", () => calls.length === 1);
            yield* Scope.close(first, Exit.void);
            const told = story(kept);

            const items = kept.events.flatMap((event) => (event._tag === "Item" ? [event.nativeId] : []));
            const from = { _tag: "Resume", native: kept.native() } as const;
            const again = yield* open(engine, kept, { id, from, unsure: { messages: ["m1"], items } });
            const callId = calls[0]?.callId ?? CallId.make("");
            let isFinished = engine.can.goOn;
            if (engine.can.goOn) {
              yield* until("the call that waits", () => again.calls.length === 1);
              yield* again.letGo;
            } else if (again.session.finish !== undefined) {
              const late = { callId, name: "wait", output: { text: "waited" }, isError: false };
              isFinished = yield* again.session.finish([late]);
            }
            yield* again.session.settled;
            return {
              ends: seen,
              before: told,
              canFinish: isFinished,
              second: again.calls.map((one) => one.callId === callId),
            };
          }),
        );
        expect(ends).toEqual(["resumes"]);
        expect(before).toEqual(["takes m1", "calls wait"]);
        expect(second.every((isSame) => isSame)).toBe(true);
        // One that cannot says so, and has told nothing.
        expect(story(kept)).toEqual(canFinish ? [...before, "got waited", "answers", "done"] : before);
      }),
    );

    it.live("comes to rest after a call that nobody could go on with, and goes on behind it, if it can rest", () =>
      Effect.gen(function* () {
        const kept = makeKept();
        const id = newSession();
        const seen = yield* make((engine) =>
          Effect.gen(function* () {
            const first = yield* Scope.fork(yield* Effect.scope);
            const one = yield* Scope.provide(open(engine, kept, { id }), first);
            const { pause } = one.session;
            if (pause === undefined) {
              return undefined;
            }
            yield* one.submit(`${call("stay")}\nthen ${call("echo", { text: "behind it" })}`, "m1");
            yield* until("the call that waits", () => one.calls.length === 1);
            // It has to have begun before the call ends, or the next step is the one to rest behind.
            const pausing = yield* Effect.forkChild(pause, { startImmediately: true });
            yield* one.letGo;
            yield* waitFor("the session to rest")(Fiber.join(pausing));
            yield* Scope.close(first, Exit.void);
            const before = story(kept);

            const items = kept.events.flatMap((event) => (event._tag === "Item" ? [event.nativeId] : []));
            const from = { _tag: "Resume", native: kept.native() } as const;
            const { session } = yield* open(engine, kept, { id, from, unsure: { messages: ["m1"], items } });
            const goesOn = engine.can.goOn || (yield* session.carryOn ?? Effect.succeed(false));
            yield* waitFor("the end of the turn")(session.settled);
            return { before, goesOn, again: yield* session.carryOn ?? Effect.succeed(false) };
          }),
        );
        if (seen === undefined) {
          return;
        }
        const before = ["takes m1", "calls stay", "got stayed"];
        const after = keepsOwnRecord ? [] : ["calls echo", "got behind it", "answers", "done"];
        expect(seen).toEqual({ before, goesOn: !keepsOwnRecord, again: false });
        expect(story(kept)).toEqual([...before, ...after]);
      }),
    );

    it.live("begins nothing that needs its end once it is at rest, and has it begin with the next process", () =>
      Effect.gen(function* () {
        const kept = makeKept();
        const id = newSession();
        const seen = yield* make((engine) =>
          Effect.gen(function* () {
            const first = yield* Scope.fork(yield* Effect.scope);
            const one = yield* Scope.provide(open(engine, kept, { id }), first);
            const { pause } = one.session;
            if (pause === undefined) {
              return undefined;
            }
            yield* one.submit(call("later"), "m1");
            yield* until("the call that waits", () => one.calls.length === 1);
            // Until then anybody could go on with it.
            yield* waitFor("the session to rest")(pause);
            yield* one.letGo;
            yield* until("a call that is about to begin", () => one.asked.length === 1);
            yield* Effect.repeat(Effect.yieldNow, { times: 20 });
            yield* Scope.close(first, Exit.void);

            const items = kept.events.flatMap((event) => (event._tag === "Item" ? [event.nativeId] : []));
            const from = { _tag: "Resume", native: kept.native() } as const;
            const again = yield* open(engine, kept, { id, from, unsure: { messages: ["m1"], items } });
            if (engine.can.goOn) {
              yield* again.letGo;
              yield* waitFor("the end of the turn")(again.session.settled);
            }
            // Else it is for Loft to go on with the call, as the turn was not left between two steps.
            const carriesOn = yield* again.session.carryOn ?? Effect.succeed(false);
            return {
              inTheFirst: one.begun.length,
              inTheNext: again.begun.length,
              goesOn: engine.can.goOn,
              carriesOn,
            };
          }),
        );
        if (seen === undefined) {
          return;
        }
        expect(seen).toEqual({
          inTheFirst: 0,
          inTheNext: seen.goesOn ? 1 : 0,
          goesOn: seen.goesOn,
          carriesOn: false,
        });
      }),
    );

    it.live("lets a model say what it says before it comes to rest, and has all of it told", () =>
      Effect.gen(function* () {
        const kept = makeKept();
        const id = newSession();
        const text = "one two three four five six ".repeat(30).trim();
        const canRest = yield* make((engine) =>
          Effect.gen(function* () {
            const first = yield* Scope.fork(yield* Effect.scope);
            const one = yield* Scope.provide(open(engine, kept, { id }), first);
            const { pause } = one.session;
            if (pause !== undefined) {
              yield* one.submit(text, "m1");
              yield* until("the first words of an answer", () => kept.lives.some(({ partial }) => partial !== null));
              yield* waitFor("the session to rest")(pause);
            }
            // Loft closes it at once, so that another server can have the thread.
            yield* Scope.close(first, Exit.void);
            if (pause !== undefined) {
              const items = kept.events.flatMap((event) => (event._tag === "Item" ? [event.nativeId] : []));
              const from = { _tag: "Resume", native: kept.native() } as const;
              const { session } = yield* open(engine, kept, { id, from, unsure: { messages: ["m1"], items } });
              yield* waitFor("the end of the turn")(session.settled);
            }
            return pause !== undefined;
          }),
        );
        expect(story(kept)).toEqual(canRest ? ["takes m1", "answers", "done"] : []);
        expect(answers(kept).filter((answer) => answer.includes(text))).toHaveLength(canRest ? 1 : 0);
      }),
    );

    it.live("loses no message that comes while it is at rest", () =>
      Effect.gen(function* () {
        const kept = makeKept();
        const id = newSession();
        const held = yield* make((engine) =>
          Effect.gen(function* () {
            const first = yield* Scope.fork(yield* Effect.scope);
            const one = yield* Scope.provide(open(engine, kept, { id }), first);
            const { pause } = one.session;
            if (pause === undefined) {
              yield* Scope.close(first, Exit.void);
              return undefined;
            }
            yield* one.say("pears", "m1");
            yield* waitFor("the session to rest")(pause);
            yield* waitFor("the message to be kept")(one.submit("?", "m2"));
            yield* Scope.close(first, Exit.void);
            const from = { _tag: "Resume", native: kept.native() } as const;
            const { session } = yield* open(engine, kept, { id, from, unsure: { messages: ["m2"], items: [] } });
            yield* waitFor("the end of the turn")(session.settled);
            return [...session.held];
          }),
        );
        if (held === undefined) {
          return;
        }
        // It has said that it is kept, so Loft does not submit it again.
        expect(held).toEqual(["m2"]);
        expect(story(kept)).toEqual(["takes m1", "answers", "done", "takes m2", "answers", "done"]);
        expect(answers(kept).at(-1)).toContain("pears");
      }),
    );

    it.live("has a message that comes during a call after its result, in the same turn, if it can be steered", () =>
      Effect.gen(function* () {
        const kept = makeKept();
        const canSteer = yield* make((engine) =>
          Effect.gen(function* () {
            if (engine.can.steer) {
              const { submit, session, calls, letGo } = yield* open(engine, kept);
              yield* submit(call("wait"), "m1");
              yield* until("the call that waits", () => calls.length === 1);
              yield* submit("be quick", "m2");
              yield* letGo;
              yield* session.settled;
            }
            return engine.can.steer;
          }),
        );
        expect(story(kept)).toEqual(
          canSteer ? ["takes m1", "calls wait", "got waited", "takes m2", "answers", "done"] : [],
        );
      }),
    );

    it.live("has a call that ends for a message followed by that message, and by no answer before it", () =>
      Effect.gen(function* () {
        const kept = makeKept();
        const canSteer = yield* make((engine) =>
          Effect.gen(function* () {
            if (engine.can.steer) {
              const heard = yield* Deferred.make<void>();
              let isCalled = false;
              const { session, submit } = yield* open(engine, kept, {
                tools: [
                  Tool.make({
                    name: "leave",
                    description: "Goes on by itself once somebody writes",
                    input: Schema.Struct({}),
                    run: () =>
                      Effect.suspend(() => {
                        isCalled = true;
                        return Effect.as(Deferred.await(heard), "goes on");
                      }),
                  }),
                ],
              });
              yield* submit(call("leave"), "m1");
              yield* until("the call", () => isCalled);
              yield* submit("be quick", "m2");
              // As Loft does it: the call ends the moment that the engine has the message.
              yield* Deferred.succeed(heard, undefined);
              yield* session.settled;
            }
            return engine.can.steer;
          }),
        );
        expect(story(kept)).toEqual(
          canSteer ? ["takes m1", "calls leave", "got goes on", "takes m2", "answers", "done"] : [],
        );
      }),
    );

    it.live("has all messages that came during a call before its next answer", () =>
      Effect.gen(function* () {
        const kept = makeKept();
        const canSteer = yield* make((engine) =>
          Effect.gen(function* () {
            if (engine.can.steer) {
              const { submit, session, calls, letGo } = yield* open(engine, kept);
              yield* submit(call("wait"), "m1");
              yield* until("the call that waits", () => calls.length === 1);
              yield* submit("something ended", "m2");
              yield* submit("be quick", "m3");
              yield* letGo;
              yield* session.settled;
            }
            return engine.can.steer;
          }),
        );
        expect(story(kept)).toEqual(
          canSteer ? ["takes m1", "calls wait", "got waited", "takes m2", "takes m3", "answers", "done"] : [],
        );
      }),
    );

    it.live("has the tools it is offered, from the next message on", () =>
      Effect.gen(function* () {
        const kept = makeKept();
        yield* make((engine) =>
          Effect.gen(function* () {
            const { session, say } = yield* open(engine, kept);
            const tool = Tool.make({
              name: "set__late",
              description: "Comes late",
              input: Schema.Struct({}),
              run: () => Effect.succeed("here"),
            });
            yield* say(call("set__late"), "m1");
            yield* session.offer([{ name: "set", description: "a set", isDeferred: false, tools: [tool] }]);
            yield* say(call("set__late"), "m2");
            yield* session.offer([]);
            yield* say(call("set__late"), "m3");
          }),
        );
        const results = story(kept).filter((line) => /^(?:got|failed)/.test(line));
        expect(results.map((line) => line.split(" ")[0])).toEqual(["failed", "got", "failed"]);
      }),
    );

    it.live("has the tools that a call has brought, at its next step", () =>
      Effect.gen(function* () {
        const kept = makeKept();
        yield* make((engine) =>
          Effect.gen(function* () {
            let offer: EngineSession["offer"] | undefined;
            const late = Tool.make({
              name: "set__late",
              description: "Comes late",
              input: Schema.Struct({}),
              run: () => Effect.succeed("here"),
            });
            const bring: Tool.Tool = Tool.make({
              name: "set__bring",
              description: "Brings the other one",
              input: Schema.Struct({}),
              run: () =>
                Effect.as(
                  offer?.([{ name: "set", description: "a set", isDeferred: false, tools: [bring, late] }]) ??
                    Effect.void,
                  "brought",
                ),
            });
            const { session, say } = yield* open(engine, kept);
            offer = session.offer;
            yield* session.offer([{ name: "set", description: "a set", isDeferred: false, tools: [bring] }]);
            yield* say(`${call("set__bring")}\nthen ${call("set__late")}`, "m1");
          }),
        );
        expect(story(kept)).toEqual([
          "takes m1",
          "calls set__bring",
          "got brought",
          "calls set__late",
          "got here",
          "answers",
          "done",
        ]);
      }),
    );

    it.live("has the tools that it is opened with, whichever it had in the process before", () =>
      Effect.gen(function* () {
        const kept = makeKept();
        yield* make((engine) =>
          Effect.gen(function* () {
            const id = newSession();
            yield* inProcess(Effect.flatMap(open(engine, kept, { id }), ({ say }) => say(call("late"), "m1")));
            const late = Tool.make({
              name: "late",
              description: "Was not there before",
              input: Schema.Struct({}),
              run: () => Effect.succeed("here"),
            });
            const from = { _tag: "Resume", native: kept.native() } as const;
            const { say } = yield* open(engine, kept, { id, from, tools: [late] });
            yield* say(call("late"), "m2");
          }),
        );
        expect(story(kept).filter((line) => /^(?:got|failed)/.test(line))).toEqual([
          expect.stringMatching(/^failed/),
          "got here",
        ]);
      }),
    );

    describe.skipIf(holdTools === undefined)("where its program gets its tools late", () => {
      const hold = holdTools ?? Effect.die("It has them at once");
      it.live("begins no turn without them, and says meanwhile that it starts", () =>
        Effect.gen(function* () {
          const kept = makeKept();
          const before = yield* inTime((engine, { pass }) =>
            Effect.gen(function* () {
              const held = yield* hold;
              const { submit, session } = yield* open(engine, kept);
              yield* submit(call("echo", { text: "hi" }), "m1");
              if (startsWithTools) {
                yield* waitFor("the end of the turn")(session.settled);
                expect(kept.lives.some(({ isStarting }) => isStarting)).toBe(true);
                return false;
              }
              yield* until("its program to ask for them", () => held.asked() > 0);
              yield* until("what the person sees", () => kept.lives.at(-1)?.isStarting === true);
              yield* pass("1 minute");
              const begun = yield* Effect.sync(() => hasBegun(kept)).pipe(stays((is) => !is));
              yield* held.letGo;
              yield* waitFor("the end of the turn")(session.settled);
              return begun;
            }),
          );
          expect(before).toBe(false);
          expect(story(kept)).toEqual(["takes m1", "calls echo", "got hi", "answers", "done"]);
          expect(kept.lives.at(-1)?.isStarting).toBeUndefined();
        }),
      );

      it.live.skipIf(startsWithTools)("is stopped at once meanwhile, and has them for the next message", () =>
        Effect.gen(function* () {
          const kept = makeKept();
          yield* inTime((engine) =>
            Effect.gen(function* () {
              const held = yield* hold;
              const { submit, session, say } = yield* open(engine, kept);
              yield* submit("pears", "m1");
              yield* until("its program to ask for them", () => held.asked() > 0);
              yield* waitFor("the stop")(session.stop);
              yield* held.letGo;
              yield* say(call("echo", { text: "hi" }), "m2");
            }),
          );
          expect(story(kept)).toEqual(["gives back m1", "takes m2", "calls echo", "got hi", "answers", "done"]);
        }),
      );

      it.live.skipIf(startsWithTools)("says why where they never come, and gives the message with the next one", () =>
        Effect.gen(function* () {
          const kept = makeKept();
          const isOver = () => kept.events.some(({ _tag }) => _tag === "Ended");
          yield* inTime((engine, { isWaitedFor, pass }) =>
            Effect.gen(function* () {
              const held = yield* hold;
              const { submit, session, say } = yield* open(engine, kept);
              yield* submit("pears", "m1");
              // It may start its program once more.
              while (!isOver()) {
                yield* until("a wait for them, or the end", () => isOver() || isWaitedFor("2 minutes"));
                yield* isOver() ? Effect.void : pass("2 minutes");
              }
              yield* waitFor("the end of the turn")(session.settled);
              yield* held.letGo;
              yield* say("?", "m2");
            }),
          );
          expect(story(kept)).toEqual(["takes m1", "failed", "takes m2", "answers", "done"]);
          expect(kept.events.find(({ _tag }) => _tag === "Ended")).toMatchObject({
            reason: expect.stringContaining("Loft's tools"),
            isUnable: true,
          });
          expect(answers(kept)[0]).toMatch(/pears.*\?/s);
        }),
      );

      it.live("knows those that a call has brought at its next step, however late they come", () =>
        Effect.gen(function* () {
          const kept = makeKept();
          yield* inTime((engine, { pass }) =>
            Effect.gen(function* () {
              const scope = yield* Effect.scope;
              const held = yield* Deferred.make<Effect.Success<typeof hold>>();
              let offer: EngineSession["offer"] | undefined;
              const late = Tool.make({
                name: "late",
                description: "Comes late",
                input: Schema.Struct({}),
                run: () => Effect.succeed("here"),
              });
              const bring = Tool.make({
                name: "bring",
                description: "Brings the other one",
                input: Schema.Struct({}),
                run: () =>
                  Effect.gen(function* () {
                    yield* Deferred.succeed(held, yield* Scope.provide(hold, scope));
                    yield* (
                      offer?.([{ name: "set", description: "a set", isDeferred: false, tools: [late] }]) ?? Effect.void
                    );
                    // Some programs are given one that is so large in another way than the answer.
                    return { text: "brought", images: [{ mimeType: "image/png", bytes: yield* photo }] };
                  }),
              });
              const { submit, session, say } = yield* open(engine, kept, { tools: [bring] });
              offer = session.offer;
              yield* submit(`${call("bring")}\nthen ${call("late")}`, "m1");
              const { asked, letGo } = yield* Deferred.await(held);
              yield* until("its program to ask for them", () => asked() > 0);
              yield* pass("1 minute");
              expect(yield* Effect.sync(() => story(kept).length).pipe(stays((length) => length < 4))).toBeLessThan(4);
              yield* letGo;
              yield* waitFor("the end of the turn")(session.settled);
              yield* say("images?", "m2");
            }),
          );
          expect(story(kept)).toEqual([
            "takes m1",
            "calls bring",
            "got brought",
            "calls late",
            "got here",
            "answers",
            "done",
            "takes m2",
            "answers",
            "done",
          ]);
          expect(answers(kept).at(-1)).toContain("I see: 1");
        }),
      );
    });

    it.live("knows what it is told of a conversation that it was not in", () =>
      Effect.gen(function* () {
        const kept = makeKept();
        yield* make((engine) =>
          Effect.gen(function* () {
            yield* (yield* open(engine, kept, { from: { _tag: "New", seed: "They spoke of pears." } })).say("?", "m1");
          }),
        );
        expect(answers(kept)[0]).toContain("They spoke of pears.");
        // Nobody has said it now.
        expect(story(kept)).toEqual(["takes m1", "answers", "done"]);
      }),
    );

    it.live("can be taken up by another session where it says so, and stays as it is", () =>
      Effect.gen(function* () {
        const kept = makeKept();
        const forked = makeKept();
        yield* make((engine) =>
          Effect.gen(function* () {
            const { say } = yield* open(engine, kept);
            yield* say("apples", "m1");
            const point = kept.events.findLast((event) => event._tag === "ForkPoint");
            yield* say("cherries", "m2");
            if (point?._tag === "ForkPoint") {
              // While the other one is open.
              const from = { _tag: "Fork", native: kept.native(), at: point.at } as const;
              const fork = yield* open(engine, forked, { from });
              yield* fork.say("walnuts", "m3");
              yield* fork.say("?", "m5");
            }
            yield* say("?", "m4");
          }),
        );
        expect(kept.events.some((event) => event._tag === "ForkPoint")).toBe(!hasNoForkPoints);
        if (hasNoForkPoints) {
          return;
        }
        expect(answers(forked).at(-1)).toMatch(/apples.*walnuts/s);
        expect(answers(forked).at(-1)).not.toContain("cherries");
        expect(story(forked)).toEqual(["takes m3", "answers", "done", "takes m5", "answers", "done"]);
        expect(forked.native()).not.toBe(kept.native());
        expect(answers(kept).at(-1)).toMatch(/apples.*cherries/s);
        expect(answers(kept).at(-1)).not.toContain("walnuts");
      }),
    );

    it.live("says when it does not know a session, also one that it was told to forget", () =>
      Effect.gen(function* () {
        const kept = makeKept();
        const errors = yield* make((engine) =>
          Effect.gen(function* () {
            const lost = (native: string) =>
              Effect.flip(Effect.scoped(open(engine, makeKept(), { from: { _tag: "Resume", native } })));
            yield* inProcess(Effect.flatMap(open(engine, kept), ({ say }) => say("hello")));
            const never = yield* lost("nobody");
            yield* engine.forget(kept.native());
            yield* engine.forget(kept.native());
            return [never, yield* lost(kept.native())];
          }),
        );
        expect(errors).toMatchObject([{ _tag: "SessionLost" }, { _tag: "SessionLost" }]);
      }),
    );
  });
};
