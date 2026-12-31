import * as Schema from "effect/Schema";

import { ZoneId } from "./ZoneId.ts";

/**
 * In which zones something may be used: in all, also in those that are made later, but for some; or only in these. Only
 * in none is what Loft uses by itself, and no agent sees it.
 */
export const Zones = Schema.Union([
  Schema.TaggedStruct("All", { except: Schema.Array(ZoneId) }),
  Schema.TaggedStruct("Only", { zoneIds: Schema.Array(ZoneId) }),
]);
export type Zones = typeof Zones.Type;

const all = (except: ReadonlyArray<ZoneId>): Zones => ({ _tag: "All", except });
export const onlyIn = (...zoneIds: ReadonlyArray<ZoneId>): Zones => ({ _tag: "Only", zoneIds });
export const ALL_ZONES = all([]);
export const NO_ZONE = onlyIn();

/** The zones that are named: what is excepted, or all there are. */
export const namedIn = (zones: Zones): ReadonlyArray<ZoneId> => (zones._tag === "All" ? zones.except : zones.zoneIds);

export const isIn = (zones: Zones, zoneId: ZoneId): boolean =>
  zones._tag === "All" ? !zones.except.includes(zoneId) : zones.zoneIds.includes(zoneId);

/** Whether it is in no zone, and in none that is made later. */
export const isInNone = (zones: Zones): boolean => zones._tag === "Only" && zones.zoneIds.length === 0;

const without = (some: ReadonlyArray<ZoneId>, others: ReadonlyArray<ZoneId>) =>
  some.filter((id) => !others.includes(id));
const together = (some: ReadonlyArray<ZoneId>, others: ReadonlyArray<ZoneId>) => [...new Set([...some, ...others])];

/** Where the first is and the second is not: in no zone, if the second is wherever the first is. */
export function lackedBy(wanted: Zones, had: Zones): Zones {
  if (wanted._tag === "All") {
    return had._tag === "All"
      ? onlyIn(...without(had.except, wanted.except))
      : all(together(wanted.except, had.zoneIds));
  }
  return onlyIn(...wanted.zoneIds.filter((id) => !isIn(had, id)));
}

/** Whether the second is wherever the first is. */
export const isWithin = (wanted: Zones, had: Zones): boolean => isInNone(lackedBy(wanted, had));

/** Those of the wanted zones for which a key may not be used. One in no zone is there for the server alone, and so for all. */
export const zonesWithoutKey = (key: Zones, wanted: Zones): Zones => (isInNone(key) ? NO_ZONE : lackedBy(wanted, key));

/** Where at least one of them is. */
export function eitherOf(one: Zones, other: Zones): Zones {
  if (one._tag === "Only") {
    return other._tag === "Only" ? onlyIn(...together(one.zoneIds, other.zoneIds)) : eitherOf(other, one);
  }
  return all(one.except.filter((id) => !isIn(other, id)));
}

/** Whether there is a zone that both are in, or can be. */
export const areBothSomewhere = (one: Zones, other: Zones): boolean =>
  !isInNone(lackedBy(one, lackedBy(ALL_ZONES, other)));

export const areSame = (one: Zones, other: Zones): boolean => isWithin(one, other) && isWithin(other, one);

/** For a row of a list: `All zones`, `All except Work`, `Personal, Work` or `No zone`. */
export function zonesSaid(zones: Zones, known: ReadonlyArray<{ readonly id: ZoneId; readonly name: string }>): string {
  const names = known.filter(({ id }) => namedIn(zones).includes(id)).map(({ name }) => name);
  if (zones._tag === "Only") {
    return names.join(", ") || "No zone";
  }
  return names.length === 0 ? "All zones" : `All except ${names.join(", ")}`;
}

/** The same where there are several zones to tell apart. */
export const zonesInRow = (zones: Zones, known: Parameters<typeof zonesSaid>[1]): ReadonlyArray<string> =>
  known.length < 2 ? [] : [zonesSaid(zones, known)];

/** For something that would have to be in more zones: in which it is lacking. */
export const notForSaid = (lacking: Zones, known: Parameters<typeof zonesSaid>[1]): string | undefined =>
  isInNone(lacking)
    ? undefined
    : lacking._tag === "All"
      ? "Not available in all zones"
      : `Not available in ${zonesSaid(lacking, known)}`;
