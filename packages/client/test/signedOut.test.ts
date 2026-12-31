import { BranchId, ThreadId } from "@loft/domain/Thread";
import { stays, waitUntil } from "@loft/domain/testing/waiting";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";

import { setSignedIn } from "#/connection/client.ts";
import { forgetLast, keeping, keepLast } from "#/connection/lastRead.ts";
import { runIn } from "#/connection/place.ts";
import { placeOf, seenStorage } from "#/testing/place.ts";
import { turnOf, userAt } from "#/testing/turns.ts";
import { keptThread } from "#/thread/keptThread.ts";
import { advance, EMPTY } from "#/thread/threadView.ts";

const { kept, answers, keys } = seenStorage();
let leave = (): void => undefined;
runIn(
  placeOf({
    kept,
    onLeaving: (tell) => {
      leave = tell;
      return () => undefined;
    },
  }),
);

const view = advance(EMPTY, {
  _tag: "Turns",
  branchId: BranchId.make("main"),
  after: 0,
  turns: [turnOf([userAt(1, "When is high water?")])],
});
/** As the page does it: first it is known, and then all goes. */
const signOut = Effect.andThen(
  Effect.sync(() => {
    setSignedIn(false);
  }),
  forgetLast,
);

it.effect("keeps nothing of a thread that was about to be written for the first time", () =>
  Effect.gen(function* () {
    setSignedIn(true);
    answers.closeUnsafe();
    const writing = yield* Effect.forkChild(keptThread(ThreadId.make("tides")).write(view), {
      startImmediately: true,
    });
    yield* signOut;
    answers.openUnsafe();
    yield* Fiber.join(writing);
    expect(yield* keys).toEqual([]);
  }),
);

it.effect("keeps nothing that is told only afterwards, also as the page goes, and all again for who signs in", () =>
  Effect.gen(function* () {
    yield* Effect.forkScoped(keeping, { startImmediately: true });
    const tell = Effect.sync(() => {
      const thread = keptThread(ThreadId.make("ferries"));
      keepLast("thread/ferries", () => thread.write(view));
      leave();
    });
    yield* signOut;
    yield* tell;
    expect(yield* keys.pipe(stays((all) => all.length === 0))).toEqual([]);

    setSignedIn(true);
    yield* tell;
    yield* keys.pipe(waitUntil("the thread on the device", (all) => all.length > 0));
  }),
);
