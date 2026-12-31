import { ask } from "@loft/database/Store";
import { NotFound, Rejected } from "@loft/domain/error";
import type { ProjectId } from "@loft/domain/Project";
import type { ZoneId } from "@loft/domain/Zone";
import * as Effect from "effect/Effect";

import { Catalog } from "../catalog/Catalog.ts";
import { ProjectStore } from "./ProjectStore.ts";
import type { Obstacle } from "./ProjectStore.ts";

const outside = (detail: string) => new Rejected({ reason: "OutsideZone", detail });

const inWords = (obstacles: ReadonlyArray<Obstacle>): string =>
  [...new Map(obstacles.map((one) => [`${one.name} ${one.what}`, one])).values()]
    .map(({ name, what }) => `“${name}” has ${what}`)
    .join(", ");

/** All projects within each other are in one zone. Everything here is within a transaction, alone. */
export const makeZoneRules = Effect.fn("makeZoneRules")(function* () {
  const store = yield* ProjectStore;
  const catalog = yield* Catalog;

  return {
    /** The zone of a new one: the one that is said, that of what it is inside of, or the usual one. */
    zoneFor: Effect.fnUntraced(function* (said: ZoneId | undefined, inherited: ZoneId | undefined) {
      if (said === undefined || said === inherited) {
        return inherited ?? (yield* catalog.usualZone).id;
      }
      if (inherited !== undefined) {
        return yield* outside("All that is inside a project is in the zone of that");
      }
      return (yield* catalog.zones).some(({ id }) => id === said)
        ? said
        : yield* new NotFound({ entity: "Zone", id: said });
    }),

    /** Refuses what a project has now, or what comes with it, if that is not in its zone. */
    mustFit: Effect.fnUntraced(function* (id: ProjectId, zoneId: ZoneId, others: ReadonlyArray<ZoneId> = []) {
      const inTheWay = yield* ask(store.obstacles([id], zoneId));
      if (inTheWay.length > 0) {
        return yield* outside(`This belongs to another zone than the project: ${inWords(inTheWay)}`);
      }
      return others.every((other) => other === zoneId)
        ? undefined
        : yield* outside("This belongs to another zone than the project");
    }),

    /** Takes these from one zone to another. */
    cross: Effect.fnUntraced(function* (ids: ReadonlyArray<ProjectId>, from: ZoneId, to: ZoneId) {
      if (from === to) {
        return undefined;
      }
      const inTheWay = [...(yield* ask(store.obstacles(ids, to))), ...(yield* ask(store.sandboxes(ids)))];
      if (inTheWay.length > 0) {
        const zone = (yield* catalog.zones).find(({ id }) => id === to);
        return yield* outside(`This can't be in the zone ${zone?.name ?? "it would move to"}: ${inWords(inTheWay)}`);
      }
      return yield* ask(store.enter(ids, to));
    }),
  };
});
