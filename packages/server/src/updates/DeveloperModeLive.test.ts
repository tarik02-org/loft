import type { News } from "@loft/domain/Change";
import { waitUntil } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Stream from "effect/Stream";
import { expect, layer } from "@effect/vitest";

import { OwnerStore } from "../auth/OwnerStore.ts";
import { OwnerStoreTest } from "../auth/OwnerStoreTest.ts";
import { Changes } from "../changes/Changes.ts";
import { makeDeveloperMode } from "./DeveloperModeLive.ts";

/** A server on this database, of a version that is signed or not. */
const serverOf = Effect.fnUntraced(function* (isSigned: boolean) {
  const told = yield* PubSub.unbounded<ReadonlyArray<News>>({ replay: Infinity });
  const mode = yield* makeDeveloperMode(isSigned).pipe(
    Effect.provide(Layer.mock(Changes, { server: "this one", topics: Stream.fromPubSub(told) })),
  );
  return { ...mode, tell: PubSub.publish(told, ["updates"]) };
});
const isOnIn = (isSigned: boolean) => Effect.flatMap(serverOf(isSigned), ({ isOn }) => isOn);

layer(OwnerStoreTest)("developer mode", (it) => {
  it.effect("is off at first in a signed version alone, and then as somebody has said it in any", () =>
    Effect.gen(function* () {
      yield* (yield* OwnerStore).setPassword("one");
      expect([yield* isOnIn(true), yield* isOnIn(false)]).toEqual([false, true]);
      yield* (yield* serverOf(true)).turn(true);
      expect([yield* isOnIn(true), yield* isOnIn(false)]).toEqual([true, true]);
      yield* (yield* serverOf(false)).turn(false);
      expect([yield* isOnIn(true), yield* isOnIn(false)]).toEqual([false, false]);
    }),
  );

  it.effect("is off on a server that is told so by another one, for whoever waits there too", () =>
    Effect.gen(function* () {
      yield* (yield* OwnerStore).setPassword("one");
      const [here, there] = [yield* serverOf(true), yield* serverOf(true)];
      yield* here.turn(true);
      yield* there.tell;
      yield* there.isOn.pipe(waitUntil("the mode to be on there", (isOn) => isOn));
      const waiting = yield* Effect.forkChild(there.untilOff);
      yield* here.turn(false);
      expect(waiting.pollUnsafe()).toBeUndefined();
      yield* there.tell;
      yield* Fiber.join(waiting);
      expect(yield* there.isOn).toBe(false);
    }),
  );
});
