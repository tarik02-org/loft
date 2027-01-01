// @module-tag database
import type * as Thread from "@loft/domain/Thread";
import { EngineId } from "@loft/domain/Engine";
import { ModelId } from "@loft/domain/Model";
import { claudePlugin } from "@loft/plugin-claude/server/plugin";
import { hasProgram } from "@loft/plugin-claude/testing/hasProgram";
import { makeStandIn } from "@loft/plugin-claude/testing/standIn";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { describe, expect, layer } from "@effect/vitest";

import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { Threads } from "../src/threads/Threads.ts";
import { beating, beatsOn } from "./support/beating.ts";
import { forFile } from "./support/forFile.ts";
import { CLAUDE, turnOnClaude } from "./support/kits/claude.ts";
import { kettlePlugin } from "./support/kits/kettle.ts";
import { makeLeapingClock } from "@loft/domain/testing/leapingClock";
import { environment, leftCall, outcomeIn, settled, start, zone } from "./support/loft/acting.ts";
import { LoftThatStops, onServer, restart } from "./support/loft/loftTest.ts";
import { call, make, resultOf } from "./support/plain.ts";

/** In place of Anthropic. */
const api = await forFile(makeStandIn());
const plugins = [claudePlugin, kettlePlugin];
const PI = { engine: EngineId.make("pi"), model: ModelId.make("demo/echo") };

/** An idle thread with an environment. */
const threadOn = Effect.fnUntraced(function* (on: typeof PI) {
  const { id: zoneId } = yield* zone;
  const env = yield* environment(zoneId);
  const { id } = yield* (yield* Threads).start("user", {
    place: { parentId: null, environmentIds: [env.id], zoneId },
    ...on,
    effort: null,
    message: { text: "hello", attachmentIds: [] },
  });
  yield* (yield* AgentRunner).wake(id);
  const position = (yield* settled(id, 0)).at(-1)?.position ?? 0;
  return { id, env, position, beats: `${env.cwd}/beats`, go: `${env.cwd}/go` };
});
const leftIn = Effect.fnUntraced(function* (id: Thread.ThreadId) {
  return (yield* (yield* Threads).get(id)).leftCalls;
});
/** A server on whose clock minutes pass as its tests want. */
const onOwnClock = () => {
  const { clock, pass } = makeLeapingClock();
  const Loft = LoftThatStops({ plugins, clock }).pipe(
    Layer.tap((loft) => Effect.provideContext(onServer(turnOnClaude(api.url)), loft)),
  );
  return { clock, pass, Loft };
};
const LIMITS = { excludeTestServices: true, timeout: "1 minute" } as const;

// What else is left, and when, is in `bench.test.ts`. Here it is a command, an engine, and the time that the history keeps.
const onEngine = (on: typeof PI) => {
  const one = onOwnClock();
  layer(
    one.Loft,
    LIMITS,
  )((it) => {
    it.effect("has an agent go on after ten minutes without a command that prints all the time", () =>
      onServer(
        Effect.gen(function* () {
          const made = yield* threadOn(on);
          yield* start(made.id, call("bash", { at: made.env.name, command: beating(made) }));
          yield* beatsOn(made);
          yield* one.pass("6 minutes");
          yield* beatsOn(made);
          const early = yield* leftIn(made.id);
          yield* one.pass("5 minutes");
          yield* leftCall(made.id);
          const items = yield* settled(made.id, made.position);
          yield* make(made.go);
          const outcome = yield* outcomeIn(made.id);
          const told = resultOf(items);
          expect(early).toBeUndefined();
          expect(told).toMatchObject({ name: "bash", left: "goesOn", isError: false });
          expect(told?.text).toMatch(/as call-1: it has run for 1[01] minutes, and has not ended[^]*beat \d+$/);
          expect(items.at(-1)?.content._tag).toBe("Assistant");
          expect(outcome).toMatchObject({ call: "call-1", state: "done", text: expect.stringMatching(/tested$/) });
        }),
      ),
    );

    it.effect("has an agent go on at once without a command that is to run in the background", () =>
      onServer(
        Effect.gen(function* () {
          const made = yield* threadOn(on);
          yield* start(made.id, call("bash", { at: made.env.name, command: beating(made), background: true }));
          yield* leftCall(made.id);
          const items = yield* settled(made.id, made.position);
          yield* beatsOn(made);
          yield* make(made.go);
          const outcome = yield* outcomeIn(made.id);
          const told = resultOf(items);
          expect(told).toMatchObject({ name: "bash", left: "goesOn", isError: false });
          expect(told?.text).toMatch(/^This goes on beside you as call-1, and has not ended\. What/);
          expect(outcome).toMatchObject({ call: "call-1", state: "done", text: expect.stringMatching(/tested$/) });
        }),
      ),
    );
  });
};
describe("on pi", () => {
  onEngine(PI);
});
describe.skipIf(!hasProgram)("on claude", { tags: ["slow"] }, () => {
  onEngine(CLAUDE);
});

// With a clock of its own, which leaps beside no other test.
const over = onOwnClock();
layer(
  over.Loft,
  LIMITS,
)((it) => {
  it.effect("counts what it waited for a command before a restart", () =>
    Effect.gen(function* () {
      const made = yield* onServer(
        Effect.gen(function* () {
          const before = yield* threadOn(PI);
          yield* start(before.id, call("bash", { at: before.env.name, command: beating(before) }));
          yield* beatsOn(before);
          yield* over.pass("6 minutes");
          return before;
        }),
      );
      yield* restart({ plugins, clock: over.clock });
      const seen = yield* onServer(
        Effect.gen(function* () {
          yield* beatsOn(made);
          const early = yield* leftIn(made.id);
          yield* over.pass("5 minutes");
          yield* leftCall(made.id);
          const items = yield* settled(made.id, made.position);
          yield* make(made.go);
          return { early, items, outcome: yield* outcomeIn(made.id) };
        }),
      );
      expect(seen.early).toBeUndefined();
      expect(resultOf(seen.items)?.text).toMatch(/as call-1: it has run for 1[01] minutes/);
      expect(seen.outcome).toMatchObject({ state: "done", text: expect.stringMatching(/tested$/) });
    }),
  );
});
