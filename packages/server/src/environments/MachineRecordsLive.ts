import { asked, orDieAway } from "@loft/database/Store";
import type { EnvironmentId } from "@loft/domain/Environment";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Stream from "effect/Stream";

import { MachineRecords } from "./MachineRecords.ts";
import { MachineStore } from "./MachineStore.ts";
import type { Decide, MachineRecord } from "./MachineStore.ts";
import { MachineStoreLive } from "./MachineStoreLive.ts";

/** Another process may have changed it, of which nothing is heard here. */
const LOOK_AGAIN = Duration.seconds(5);

export const makeMachineRecords = Effect.fn("makeMachineRecords")(function* () {
  const store = yield* MachineStore;
  const changes = yield* PubSub.unbounded<EnvironmentId>();

  const get = Effect.fn("MachineRecords.get")((id: EnvironmentId) => Effect.orDie(asked(store.get(id))));
  const tell = Effect.fn("MachineRecords.changed")((id: EnvironmentId) => PubSub.publish(changes, id));

  const alive = orDieAway(asked(store.alive));

  const changeInRecords = Effect.fn("MachineRecords.change")((id: EnvironmentId, decide: Decide) =>
    asked(
      store.change(id, (record) => {
        const change = decide(record);
        return change?.lastActiveAt === "now" && record.checkouts !== null ? { checkouts: null, ...change } : change;
      }),
    ).pipe(
      orDieAway,
      Effect.tap((change = {}) =>
        Object.keys(change).some((name) => name !== "lastActiveAt") ? tell(id) : Effect.void,
      ),
      Effect.map((change) => change !== undefined),
    ),
  );

  const until = Effect.fn("MachineRecords.until")(
    (id: EnvironmentId, isSo: (record: MachineRecord | undefined) => boolean) =>
      Effect.scoped(
        Effect.gen(function* () {
          // Before the first look, so nothing that changes in between is missed.
          const subscription = yield* PubSub.subscribe(changes);
          const news = Stream.fromSubscription(subscription).pipe(
            Stream.filter((changed) => changed === id),
            Stream.runHead,
            Effect.timeoutOption(LOOK_AGAIN),
          );
          let record = yield* get(id);
          while (!isSo(record)) {
            yield* news;
            record = yield* get(id);
          }
          return record;
        }),
      ),
  );

  return MachineRecords.of({ get, alive, change: changeInRecords, changed: tell, until });
});

export const MachineRecordsLive = Layer.effect(MachineRecords, makeMachineRecords()).pipe(
  Layer.provide(MachineStoreLive),
);
