import { expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";

import { makeSpeaking } from "./computerCalls.ts";

for (const overrun of [true, false]) {
  it.effect(
    overrun
      ? "stops a blocked computer writer when other channels overrun it"
      : "times out a blocked computer write even with no other traffic",
    () =>
      Effect.gen(function* () {
        const writing = yield* Deferred.make<void>();
        const { send, speaking } = yield* makeSpeaking({
          write: () => Effect.andThen(Deferred.succeed(writing, undefined), Effect.never),
          writeAll: () => expect.unreachable("unused"),
        });
        const fiber = yield* Effect.forkScoped(Effect.flip(speaking));
        const bytes = new Uint8Array(32);
        send(1, bytes);
        yield* Deferred.await(writing);

        if (overrun) {
          for (let i = 0; i < 2048; i++) {
            send(2, bytes);
          }
        }

        yield* TestClock.adjust(overrun ? "1 second" : "30 seconds");
        expect(fiber.pollUnsafe()).toBeDefined();
        expect((yield* Fiber.join(fiber)).reason._tag).toBe("SocketWriteError");
      }),
  );
}
