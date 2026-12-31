import { expect, it } from "@effect/vitest";
import { ThreadId } from "@loft/domain/Thread";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";

import { runIn } from "#/connection/place.ts";
import { whileUnsent } from "#/message/unsent.ts";
import { makeDevice, placeOf } from "../testing/place.ts";

const device = makeDevice();
runIn(placeOf({ device }));

/** Sends a message whose answer comes as `end` says, and tells what is on the device before and after. */
const sending = Effect.fnUntraced(function* (
  newId: string,
  end: (answer: Deferred.Deferred<void, string>, fiber: Fiber.Fiber<void, string>) => Effect.Effect<unknown>,
) {
  const answer = yield* Deferred.make<void, string>();
  const unsent = {
    threadId: ThreadId.make("tides"),
    newId,
    message: { text: "Take the boat out", attachmentIds: [] },
    written: { document: null, files: [] },
    after: 0,
    isSteer: false,
    at: 0,
  };
  const fiber = yield* Deferred.await(answer).pipe(whileUnsent(unsent), Effect.forkChild({ startImmediately: true }));
  const isKept = () => device.keys().some((key) => key.endsWith(newId));
  const before = isKept();
  yield* end(answer, fiber);
  yield* Fiber.await(fiber);
  return { before, after: isKept() };
});

it.effect("keeps a message on the device until the server has said what became of it", () =>
  Effect.gen(function* () {
    const taken = yield* sending("taken", (answer) => Deferred.succeed(answer, undefined));
    const refused = yield* sending("refused", (answer) => Deferred.fail(answer, "No"));
    expect([taken, refused]).toEqual([
      { before: true, after: false },
      { before: true, after: false },
    ]);
  }),
);

it.effect("keeps one whose sending was interrupted, as nobody knows whether it arrived", () =>
  Effect.gen(function* () {
    expect(yield* sending("interrupted", (_, fiber) => Fiber.interrupt(fiber))).toEqual({ before: true, after: true });
  }),
);
