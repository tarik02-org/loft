import type { Vitals } from "@loft/domain/Vitals";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";

import type { ServerWord } from "./linkWords.ts";

/** How one computer does, as it says itself. All who ask before it has answered get the same answer. */
export const makeLinkVitals = (say: (word: ServerWord) => void) => {
  let asked: Deferred.Deferred<Vitals> | undefined;
  return {
    heard: (vitals: Vitals) =>
      Effect.suspend(() => {
        const one = asked;
        asked = undefined;
        return one === undefined ? Effect.void : Effect.asVoid(Deferred.succeed(one, vitals));
      }),
    measure: Effect.suspend(() => {
      if (asked === undefined) {
        asked = Deferred.makeUnsafe<Vitals>();
        say({ type: "measure" });
      }
      return Deferred.await(asked);
    }),
  };
};
