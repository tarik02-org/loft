// @module-tag database
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, layer } from "@effect/vitest";
import { DatabaseTest } from "@loft/database/testing/DatabaseTest";
import { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Latch from "effect/Latch";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import { joiningRunner, type RunnerServices } from "../../test/support/joiningRunner.ts";
import { threadOutput } from "./threads.ts";

layer(Layer.merge(DatabaseTest, NodeServices.layer), { excludeTestServices: true })((it) => {
  it.effect(
    "keeps following a thread when its shard moves to another runner",
    () =>
      Effect.gen(function* () {
        const id = ThreadId.make("one");
        const { before, after } = yield* joiningRunner(id);
        const start = Effect.fnUntraced(function* (services: RunnerServices) {
          return yield* threadOutput.pipe(Effect.provideContext(services), Effect.flatMap(Effect.fromNullishOr));
        });

        const first = yield* Effect.flatMap(before, start);
        const opened = yield* Latch.make();
        const frames = yield* first.follow(id).pipe(
          Stream.map((live) => live.startingSince),
          Stream.tap(() => opened.open),
          Stream.take(2),
          Stream.runCollect,
          Effect.forkChild,
        );
        yield* first.publish(id, { partial: null, tools: [], startingSince: 1 });

        yield* opened.await;
        const second = yield* Effect.flatMap(after, start);
        yield* second.publish(id, { partial: null, tools: [], startingSince: 2 });
        expect(yield* Fiber.join(frames)).toEqual([1, 2]);
      }),
    60000,
  );
});
