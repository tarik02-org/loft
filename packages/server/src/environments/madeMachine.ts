import type { Environment } from "@loft/domain/Environment";
import * as Effect from "effect/Effect";

import { closedBecause } from "./door.ts";
import { EnvironmentProviders } from "./EnvironmentProviders.ts";
import { unavailable, unreachable } from "./failures.ts";
import { MachineRecords } from "./MachineRecords.ts";

/** Finds the machine of an environment that Loft made, if it is awake, and since when: reaching for it never wakes it. */
export const makeMadeMachine = Effect.fn("makeMadeMachine")(function* () {
  const records = yield* MachineRecords;
  const providers = yield* EnvironmentProviders;
  return Effect.fnUntraced(function* (environment: Environment) {
    const record = yield* records.get(environment.id);
    const closed = closedBecause(environment, record);
    if (closed !== undefined || record === undefined || record.ref === null) {
      return yield* closed ?? unavailable(environment, "Unreachable", "it has no name yet");
    }
    const provider = yield* Effect.catchTag(
      providers.get(record.spec.provider),
      "ProviderError",
      unreachable(environment),
    );
    return { provider, ref: record.ref, since: record.since };
  });
});
