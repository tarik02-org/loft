import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { KeyLeaves } from "./KeyLeaves.ts";
import type { KeyLeave, KeyWish } from "./KeyLeaves.ts";

export const KeyLeavesLive = Layer.effect(
  KeyLeaves,
  Effect.gen(function* () {
    const decider = yield* Deferred.make<(wish: KeyWish) => Effect.Effect<KeyLeave>>();
    return KeyLeaves.of({
      ask: (wish) => Effect.flatMap(Deferred.await(decider), (decide) => decide(wish)),
      decideBy: (decide) => Effect.asVoid(Deferred.succeed(decider, decide)),
    });
  }),
);
