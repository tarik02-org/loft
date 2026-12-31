import { throughOutages } from "@loft/database/statements";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";

import { Contacts } from "./Contacts.ts";

/** An account that somebody has just added is known soon, and a service is asked about each once in a day. */
const MYSELF_EVERY = Duration.minutes(2);
const ADDRESSES_EVERY = Duration.minutes(5);
const FORGET_EVERY = Duration.days(1);
/** The plugins of the services start at about the same time. */
const FIRST = Duration.seconds(5);

const again = (what: string, effect: Effect.Effect<void>, every: Duration.Duration) =>
  throughOutages(effect).pipe(
    Effect.catchDefect((defect) => Effect.logError(what, { defect })),
    Effect.repeat(Schedule.spaced(every)),
    Effect.delay(FIRST),
    Effect.forkScoped,
  );

/** What nobody asks for, for as long as the plugin runs. */
export const rounds = Layer.effectDiscard(
  Effect.gen(function* () {
    const { meetMyself, joinByAddress, forgetUnkept } = yield* Contacts;
    yield* again("It was not written down whom Loft is in services", meetMyself, MYSELF_EVERY);
    yield* again("Addresses of people were not compared", joinByAddress, ADDRESSES_EVERY);
    yield* again("People who were only seen long ago were not let go of", forgetUnkept, FORGET_EVERY);
  }),
);
