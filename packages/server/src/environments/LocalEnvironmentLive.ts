import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { Catalog } from "../catalog/Catalog.ts";
import { allowsLocal } from "../site/allowsLocal.ts";
import { isOnOwnComputer } from "../site/ownComputer.ts";
import { ENV, refOf } from "@loft/domain/Equipment";
import { NO_ZONE, onlyIn } from "@loft/domain/Zones";

const NAME = "local";
/** Of so many the first name that is free, as another environment may be called that. */
const NAMES = [NAME, ...Array.from({ length: 20 }, (_, at) => `${NAME}-${at + 2}`)];

/** Sees to it that there is an environment on the machine of the server, where whoever deploys Loft allows it. */
export const LocalEnvironmentLive = Layer.effectDiscard(
  Effect.gen(function* () {
    if (!(yield* allowsLocal)) {
      return;
    }
    const catalog = yield* Catalog;
    const isOwnComputer = yield* isOnOwnComputer;
    // Looked for each time: another server that starts now may have taken the name for the same.
    const make = Effect.fnUntraced(function* (name: string) {
      if ((yield* catalog.environments).some(({ target }) => target._tag === "Local")) {
        return;
      }
      if (isOwnComputer) {
        // Whoever has Loft on their own computer wants it to work there, and not to be asked for that in each thread.
        yield* catalog.changeSettings({ equipment: { [refOf(ENV, name)]: "on" } });
      }
      const [first] = yield* catalog.zones;
      yield* catalog.createEnvironment({
        name,
        target: { _tag: "Local" },
        zones: first === undefined ? NO_ZONE : onlyIn(first.id),
      });
    });
    yield* Effect.firstSuccessOf(NAMES.map(make));
  }),
);
