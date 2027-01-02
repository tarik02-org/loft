import { oncePerMoment } from "@loft/database/Moment";
import { NotFound } from "@loft/domain/error";
import type { Instance } from "@loft/domain/Instance";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { Instances } from "./Instances.ts";
import type { InstanceSource } from "./Instances.ts";
import { TurnedOff } from "./TurnedOff.ts";

export const makeInstances = Effect.fn("makeInstances")(function* () {
  const turnedOff = yield* TurnedOff;
  const sources = new Set<InstanceSource>();
  const told = Effect.suspend(() =>
    Effect.forEach([...sources], (source) => Effect.map(source.list, (list) => ({ source, list }))),
  );
  const all = oncePerMoment(() =>
    Effect.zipWith(told, turnedOff.list, (lists, off) =>
      lists
        .flatMap(({ source, list }) =>
          list.map((one) => ({
            plugin: source.plugin,
            instance: off.some(({ page, row }) => page === one.place.page && row === one.place.row)
              ? Object.assign({ isTurnedOff: true as const }, one)
              : one,
          })),
        )
        .toSorted((one, other) => (one.instance.ref < other.instance.ref ? -1 : 1)),
    ),
  );

  const register = Effect.fn("Instances.register")((source: InstanceSource) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        sources.add(source);
      }),
      () => Effect.sync(() => sources.delete(source)),
    ),
  );

  const listInInstances = Effect.map(all(undefined), (items) => items.map(({ instance }) => instance));

  const provided = all(undefined);

  const rename = Effect.fn("Instances.rename")(function* (instance: Instance, name: string) {
    const owner = (yield* told).find(({ list }) => list.some(({ ref }) => ref === instance.ref));
    yield* owner?.source.rename?.(instance, name) ?? new NotFound({ entity: "Equipment", id: instance.ref });
  });

  return Instances.of({ register, list: listInInstances, provided, rename });
});

export const InstancesLive = Layer.effect(Instances, makeInstances());
