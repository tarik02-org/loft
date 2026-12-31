import { asked, orDieAway } from "@loft/database/Store";
import type { EnvironmentId } from "@loft/domain/Environment";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as SecureRandom from "effect/crypto/SecureRandom";

import { MachineStore } from "../environments/MachineStore.ts";

const CLAIM_SECONDS = 30;

/** Has only one of the processes on the database work on a machine. */
export const makeMachineClaims = Effect.fn("makeMachineClaims")(function* () {
  const store = yield* MachineStore;
  /** Names this process in rows it works on. */
  const ownName = yield* (yield* SecureRandom.SecureRandom).uuidV4();

  /**
   * Makes this process the only one that changes a machine, until the scope closes. Answers with what is said once
   * another one has it, or with nothing if one has it already.
   */
  const claim = Effect.fnUntraced(function* (id: EnvironmentId) {
    const take = store.claim(id, ownName, CLAIM_SECONDS);
    const isTaken = yield* Effect.acquireRelease(orDieAway(asked(take)), () =>
      Effect.ignore(store.release(id, ownName)),
    );
    if (!isTaken) {
      return undefined;
    }
    const lost = yield* Deferred.make<void>();
    yield* take.pipe(
      Effect.tap((isOurs) => (isOurs ? Effect.void : Deferred.succeed(lost, undefined))),
      // The database may be back before the claim runs out.
      Effect.ignore({ log: "Warn", message: "The claim on a machine was not renewed" }),
      Effect.repeat(Schedule.spaced(Duration.seconds(CLAIM_SECONDS / 3))),
      Effect.forkScoped,
    );
    return { lost };
  });

  return {
    /** Does it if no other process has the machine, and only for as long as that is so. */
    whileOurs: Effect.fnUntraced(function* <E, R>(id: EnvironmentId, work: Effect.Effect<void, E, R>) {
      const claimed = yield* claim(id);
      if (claimed !== undefined) {
        // Whoever has it now goes on with it: a step may be asked for again.
        yield* Effect.raceFirst(work, Deferred.await(claimed.lost));
      }
    }, Effect.scoped),
  };
});
