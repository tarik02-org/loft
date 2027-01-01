// @module-tag database
import { EngineId } from "@loft/domain/Engine";
import { ModelId } from "@loft/domain/Model";
import { PluginId } from "@loft/domain/Plugin";
import type { PluginInfo } from "@loft/domain/Plugin";
import type { ThreadId } from "@loft/domain/Thread";
import { stays, waitFor, waitUntil } from "@loft/domain/testing/waiting";
import { makeSimpleEngine } from "@loft/engine/testing/SimpleEngine";
import { Engines } from "@loft/plugin/server/Engines";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import { Setup, SetupFailed } from "@loft/plugin/server/Setup";
import * as Effect from "effect/Effect";
import * as Latch from "effect/Latch";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { expect, layer } from "@effect/vitest";

import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { Plugins } from "../src/plugins/Plugins.ts";
import { Threads } from "../src/threads/Threads.ts";
import { settled, start } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { itemsOf } from "./support/threads.ts";

const LATE = PluginId.make("late");
const store = new Map();
/** What the next look for the program comes to. */
let next: Effect.Effect<void, SetupFailed> = Effect.void;
/** Runs agents with a program that it gets by itself. */
const latePlugin = ServerPlugin.make({
  id: LATE,
  name: "Late",
  description: "",
  layer: Layer.effectDiscard(
    Effect.gen(function* () {
      const setup = yield* Setup;
      yield* setup
        .run((tell) =>
          Effect.andThen(
            Effect.andThen(
              tell(0.52),
              Effect.suspend(() => next),
            ),
            Engines.put(makeSimpleEngine({ id: LATE, store })),
          ),
        )
        .pipe(Effect.forkScoped({ startImmediately: true }));
    }),
  ),
});

const turn = (isOn: boolean) => Effect.flatMap(Plugins, ({ turn: turned }) => turned(LATE, isOn));
const until = Effect.fnUntraced(function* (what: string, isSo: (info: PluginInfo) => boolean) {
  const found = yield* (yield* Plugins).infos.pipe(
    Stream.flatMap((all) => Stream.fromIterable(all.filter(({ id }) => id === LATE))),
    Stream.filter(isSo),
    Stream.runHead,
    waitFor(what),
  );
  return yield* Effect.fromOption(found);
});
const tagsOf = (id: ThreadId) => Effect.map(itemsOf(id), (all) => all.map(({ content }) => content._tag));
const answered = (id: ThreadId, times: number) =>
  tagsOf(id).pipe(waitUntil(`answer ${times}`, (tags) => tags.filter((tag) => tag === "Assistant").length === times));

layer(LoftTest({ plugins: [latePlugin] }), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("says how far a plugin is with its program and why that failed, and has agents wait for it", () =>
    Effect.gen(function* () {
      const there = Latch.makeUnsafe();
      yield* until("the program to be there", ({ setup }) => setup === undefined);
      const { id } = yield* (yield* Threads).start("user", {
        place: { parentId: null, environmentIds: [] },
        engine: EngineId.make(LATE),
        model: ModelId.make("simple/echo"),
        effort: null,
        message: { text: "hello", attachmentIds: [] },
      });
      yield* (yield* AgentRunner).wake(id);
      // An answer that can be read is not the end of the turn, and without its engine that one fails.
      yield* settled(id, 0);
      const before = yield* tagsOf(id);
      yield* turn(false);
      next = Effect.fail(new SetupFailed({ detail: "The registry is away" }));
      yield* turn(true);
      const failed = yield* until("that it failed", ({ setup }) => setup?._tag === "Failed");
      next = there.await;
      yield* turn(true);
      const getting = yield* until("how far it is", ({ setup }) => setup?._tag === "Getting" && setup.part > 0);
      yield* start(id, "are you there?");
      const meanwhile = yield* tagsOf(id).pipe(stays(({ length }) => length === before.length));
      yield* there.open;
      const after = yield* answered(id, 2);
      const done = yield* until("that it is there", ({ setup }) => setup === undefined);
      const seen = { failed, getting, done, before, meanwhile, after };
      expect(seen.failed).toMatchObject({ state: { _tag: "Running" }, setup: { detail: "The registry is away" } });
      expect(seen.getting.setup).toEqual({ _tag: "Getting", part: 0.5 });
      expect(seen.done.state).toEqual({ _tag: "Running" });
      // Nothing of the message yet, and no failure either.
      expect(seen.meanwhile).toEqual(seen.before);
      expect(seen.after).toEqual(["User", "Assistant", "User", "Assistant"]);
    }),
  );
});
