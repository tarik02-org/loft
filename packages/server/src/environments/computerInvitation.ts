import type { Invitation } from "@loft/domain/Computer";
import type { EnvironmentId } from "@loft/domain/Environment";
import { strangersName } from "@loft/domain/hiddenText";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Hex from "effect/encoding/Hex";

import type { Hello } from "./linkWords.ts";

/** How long a word is good, which is long enough to walk to another computer. */
const INVITED = Duration.minutes(10);

interface Invited {
  readonly word: string;
  readonly until: number;
  used?: Omit<Extract<Invitation, { readonly _tag: "Used" }>, "_tag" | "environmentId"> & {
    readonly key: string;
    environmentId?: EnvironmentId;
  };
}

/** The word that a person was given for one computer, and what has come of it. There is one at a time. */
export const makeComputerInvitation = Effect.fn("makeComputerInvitation")(function* (tell: Effect.Effect<void>) {
  const random = yield* SecureRandom.SecureRandom;
  let invited: Invited | undefined;
  return {
    /** A new word, which takes the place of the one before. */
    make: Effect.gen(function* () {
      // 128 bits, which nobody guesses in any time. It is copied and never typed, so it may be long.
      const word = Hex.encode(yield* random.randomBytes(16));
      const until = (yield* Clock.currentTimeMillis) + Duration.toMillis(INVITED);
      invited = { word, until };
      yield* tell;
      return { word, until };
    }),
    end: Effect.andThen(
      Effect.sync(() => {
        invited = undefined;
      }),
      tell,
    ),
    now: Effect.map(Clock.currentTimeMillis, (now): Invitation => {
      if (invited?.used?.environmentId !== undefined) {
        const { name, system, address, environmentId } = invited.used;
        return { _tag: "Used", environmentId, name, system, address };
      }
      return invited === undefined || invited.until <= now
        ? { _tag: "None" }
        : { _tag: "Waiting", until: invited.until };
    }),
    /** Whether a computer has the word, which nobody else can use from then on. */
    spend: ({ invitation, name, system }: Hello, key: string, address: string) =>
      Effect.map(Clock.currentTimeMillis, (now): boolean => {
        if (invited === undefined || invited.used !== undefined || invited.until <= now) {
          return false;
        }
        if (invited.word !== invitation) {
          return false;
        }
        invited.used = { key, name: strangersName(name), system, address };
        return true;
      }),
    /** The computer that has used it is this environment now. */
    became: (key: string, id: EnvironmentId): void => {
      if (invited?.used?.key === key) {
        invited.used.environmentId = id;
      }
    },
  };
});
export type ComputerInvitation = Effect.Success<ReturnType<typeof makeComputerInvitation>>;
