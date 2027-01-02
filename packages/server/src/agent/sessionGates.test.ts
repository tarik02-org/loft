import { ThreadId } from "@loft/domain/Thread";
import { expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";

import { makeSessionGates, pauseSession } from "./sessionGates.ts";

const id = ThreadId.make("00000000-0000-4000-8000-000000000001");

it.effect("keeps a new message behind the last step and the change, even if the change fails", () =>
  Effect.gen(function* () {
    const gates = yield* makeSessionGates();
    const step = yield* Deferred.make<void>();
    const pausing = yield* Deferred.make<void>();
    let file = "before";

    const change = gates.changing(
      [id],
      Effect.gen(function* () {
        yield* pauseSession({
          over: Effect.never,
          callsEnd: Effect.void,
          pause: Effect.andThen(Deferred.succeed(pausing, undefined), Deferred.await(step)),
        });
        expect(file).toBe("written");
        file = "rolled back";
        return yield* Effect.fail("could not copy");
      }),
    );
    const result = yield* Effect.forkChild(Effect.flip(change));
    yield* Deferred.await(pausing);
    const next = yield* Effect.forkChild(
      gates.opening(
        id,
        Effect.sync(() => file),
      ),
      { startImmediately: true },
    );
    file = "written";
    yield* Deferred.succeed(step, undefined);

    expect(yield* Fiber.join(result)).toBe("could not copy");
    expect(yield* Fiber.join(next)).toBe("rolled back");
  }),
);

it.effect("waits for calls of a harness without pause", () =>
  Effect.gen(function* () {
    const call = yield* Deferred.make<void>();
    const started = yield* Deferred.make<void>();
    const callsEnd = Effect.andThen(Deferred.succeed(started, undefined), Deferred.await(call));
    const paused = yield* Effect.forkChild(pauseSession({ over: Effect.never, callsEnd }));
    yield* Deferred.await(started);
    expect(paused.pollUnsafe()).toBeUndefined();
    yield* Deferred.succeed(call, undefined);
    yield* Fiber.join(paused);
  }),
);
