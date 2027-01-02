import { ThreadId } from "@loft/domain/Thread";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { makeStopCounts } from "./stopCounts.ts";

it.effect("keeps stops only until the last run or compaction that could see them ends", () =>
  Effect.gen(function* () {
    const counts = yield* makeStopCounts();
    const id = ThreadId.make("one");

    yield* Effect.scoped(
      Effect.gen(function* () {
        const run = yield* counts.watch(id);
        yield* counts.stop(id);
        yield* Effect.scoped(
          Effect.gen(function* () {
            const compact = yield* counts.watch(id);
            expect(compact()).toBe(1);
            yield* counts.stop(id);
            expect(compact()).toBe(2);
          }),
        );
        expect(run()).toBe(2);
      }),
    );
    expect((yield* counts.watch(id))()).toBe(0);

    const idle = ThreadId.make("idle");
    yield* counts.stop(idle);
    expect((yield* counts.watch(idle))()).toBe(0);
  }),
);
