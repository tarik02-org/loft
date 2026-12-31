import { Asked, Asker } from "@loft/plugin/server/Asker";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { Caller, partyOf } from "../auth/Auth.ts";
import { standingOf } from "./standing.ts";

/** By who is signed in on the route: nobody else gets there. */
export const asked = Asked.of((handler) =>
  Effect.gen(function* () {
    const caller = yield* Effect.serviceOption(Caller);
    if (Option.isNone(caller) || caller.value.identity === undefined) {
      return yield* Effect.die(new Error("A request of nobody came through to a plugin"));
    }
    const party = partyOf(caller.value.identity);
    return yield* Effect.provideService(handler, Asker, {
      standing: yield* standingOf(party === undefined ? null : [party]),
    });
  }),
);
