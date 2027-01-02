import { useTitlesOf } from "@loft/client/queries/broughtThreads";
import { useProjects, useZones } from "@loft/client/queries/lists";
import type { Thing } from "@loft/domain/Permission";

/** The ID that a rule about looking or sending beyond the family is for. */
const idIn = (thing: Thing): string | undefined =>
  thing._tag === "Own" && thing.what.startsWith("thread.") ? thing.target : undefined;

/** The same things, for people: with the names of zones, projects and threads in the place of their IDs. */
export function useNamedThings(things: ReadonlyArray<Thing>): ReadonlyArray<Thing> {
  const places = [...useZones(), ...useProjects()];
  const names = things.map((thing) => places.find(({ id }) => id === idIn(thing))?.name);
  const titles = useTitlesOf(things.map((thing, index) => (names[index] === undefined ? (idIn(thing) ?? null) : null)));
  return things.map((thing, index) => {
    const name = names[index] || titles[index];
    return thing._tag === "Own" && name !== undefined ? { ...thing, target: name } : thing;
  });
}
