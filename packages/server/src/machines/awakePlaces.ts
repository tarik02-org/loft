import type { EnvironmentId } from "@loft/domain/Environment";
import type { AwakeShare } from "@loft/domain/Settings";
import type { MachineSize, ProviderId } from "@loft/domain/Template";
import type { AwakeLimits } from "@loft/plugin/server/EnvironmentProvider";

/** What is awake, or wants to be. */
export interface Sleeper extends Pick<MachineSize, "cpus" | "memoryMb"> {
  /** None before it is made. */
  readonly id: EnvironmentId | null;
  readonly provider: ProviderId;
  /** The IDs of its zone and of all projects that it is inside of. */
  readonly inside: ReadonlyArray<string>;
}
export interface Wish extends Sleeper {
  /** Of the places that it is inside of, where they have one. */
  readonly shares: ReadonlyArray<AwakeShare>;
}

/** Why one more has no place. */
export type Over = { readonly most: number; readonly all: number } & (
  | { readonly _tag: "Share"; readonly place: AwakeShare["place"] }
  | { readonly _tag: "Sandboxes" | "Cpus" | "Memory" | "UsualMemory" }
);

/** A person has set these for the sake of the server, so they hold for that person too. */
export const isFirm = ({ _tag }: Over): boolean => _tag === "Cpus" || _tag === "Memory";

const sum = (all: ReadonlyArray<Sleeper>, part: "cpus" | "memoryMb") => all.reduce((some, one) => some + one[part], 0);

/** All that is in the way of one beside those that have a place already. */
export function inTheWay(
  wish: Wish,
  taken: ReadonlyArray<Sleeper>,
  { sandboxes, cpus, memoryMb, usualMemoryMb }: AwakeLimits = {},
): ReadonlyArray<Over> {
  const others = taken.filter(({ id }) => id === null || id !== wish.id);
  const there = others.filter(({ provider }) => provider === wish.provider);
  const own = [...there, wish];
  const over = (_tag: Exclude<Over["_tag"], "Share">, all: number, most: number | undefined): ReadonlyArray<Over> =>
    most !== undefined && all > most ? [{ _tag, all, most }] : [];

  return [
    ...over("Cpus", sum(own, "cpus"), cpus),
    ...over("Memory", sum(own, "memoryMb"), memoryMb),
    ...over("Sandboxes", own.length, sandboxes),
    // Nobody has said that one that large may not be there at all.
    ...(there.length === 0 ? [] : over("UsualMemory", sum(own, "memoryMb"), usualMemoryMb)),
    ...wish.shares.flatMap(({ place, most }): ReadonlyArray<Over> => {
      const all = others.filter(({ inside }) => place.id !== null && inside.includes(place.id)).length + 1;
      return all > most ? [{ _tag: "Share", place, all, most }] : [];
    }),
  ];
}

/** Whether it has no place there even once all else sleeps. */
export const neverFits = (wish: Wish, limits: AwakeLimits | undefined): boolean =>
  inTheWay(wish, [], limits).some(isFirm);

/**
 * Who of those that wait has a place now, the first one first. One that waits for room on its server keeps others from that
 * room, or a large one would wait for ever behind small ones. One whose project has enough awake is in nobody's way.
 */
export function inLine<A extends { readonly wish: Wish }>(
  waits: ReadonlyArray<A>,
  awake: ReadonlyArray<Sleeper>,
  limitsOf: (provider: ProviderId) => AwakeLimits | undefined,
) {
  const taken = [...awake];
  const held = new Set<ProviderId>();
  const given: Array<A> = [];

  for (const wait of waits) {
    const { wish } = wait;
    const limits = limitsOf(wish.provider);
    // One that can never be there has its turn, to be told so.
    if (awake.some(({ id }) => id !== null && id === wish.id) || neverFits(wish, limits)) {
      given.push(wait);
      continue;
    }

    const over = inTheWay(wish, taken, limits);
    if (over.length === 0 && !held.has(wish.provider)) {
      taken.push(wish);
      given.push(wait);
    } else if (!over.some(({ _tag }) => _tag === "Share")) {
      held.add(wish.provider);
    }
  }
  return { taken, held, given };
}
