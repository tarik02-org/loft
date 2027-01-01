import { atomically, throughOutages } from "@loft/database/statements";
import { orDieAway } from "@loft/database/Store";
import { environmentNameFrom } from "@loft/domain/Environment";
import type { EnvironmentId } from "@loft/domain/Environment";
import { isInNone, NO_ZONE, onlyIn } from "@loft/domain/Zones";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { Catalog } from "../catalog/Catalog.ts";
import { ComputerLinks } from "../environments/ComputerLinks.ts";
import type { Arrival } from "../environments/ComputerLinks.ts";
import { ComputerStore } from "../environments/ComputerStore.ts";

/** So many of one name, before a computer that a person has invited is sent away. */
const MOST_OF_A_NAME = 20;

/** Makes environments of computers that people have invited, and gives them to agents once there is something to see. */
export const ArrivalsLive = Layer.effectDiscard(
  Effect.gen(function* () {
    const catalog = yield* Catalog;
    const links = yield* ComputerLinks;
    const store = yield* ComputerStore;

    /** In no zone yet, so no thread can have it. */
    const add = (computer: Extract<Arrival, { readonly _tag: "Invited" }>, name: string) =>
      atomically(
        Effect.gen(function* () {
          const made = yield* catalog.createEnvironment({ name, zones: NO_ZONE, target: { _tag: "Computer" } });
          yield* store.add({ ...computer, environmentId: made.id });
          return made.id;
        }),
      );
    const invited = Effect.fnUntraced(function* (arrival: Extract<Arrival, { readonly _tag: "Invited" }>) {
      const name = environmentNameFrom(arrival.name);
      const names = [name, ...Array.from({ length: MOST_OF_A_NAME }, (_, at) => `${name}-${at + 2}`)];
      const id = yield* Effect.firstSuccessOf(names.map((one) => add(arrival, one)));
      yield* links.allowed(arrival.key, id);
    });
    const firstFolder = Effect.fnUntraced(function* (of: EnvironmentId) {
      const { id, ...environment } = yield* catalog.environment(of);
      const [first] = yield* catalog.zones;
      if (isInNone(environment.zones) && first !== undefined) {
        yield* catalog.updateEnvironment(id, { ...environment, zones: onlyIn(first.id) });
      }
    });
    // Nobody says it a second time that a computer has its first folder.
    const take = (arrival: Arrival) =>
      arrival._tag === "Invited" ? orDieAway(invited(arrival)) : throughOutages(orDieAway(firstFolder(arrival.id)));

    yield* links.arrival.pipe(
      Effect.flatMap((arrival) =>
        take(arrival).pipe(
          // BOUNDARY: A failed arrival must release its invitation and leave the listener ready for the next.
          Effect.catchCause((cause) =>
            Effect.andThen(
              Effect.logError("A computer could not be added", cause),
              arrival._tag === "Invited" ? links.deny(arrival.key) : Effect.void,
            ),
          ),
        ),
      ),
      Effect.forever,
      Effect.forkScoped,
    );
  }),
);
