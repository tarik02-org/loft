import type { ByHand } from "@loft/domain/ByHand";
import type { Saying } from "@loft/domain/Permission";
import type { Project } from "@loft/domain/Project";

/**
 * What the person has said by hand never to happen in a project. All else that they said so was for the agent as they had
 * it work, and is for nobody else.
 */
export const neverIn = (
  all: ReadonlyArray<ByHand>,
  { own, parents }: { readonly own: Project; readonly parents: ReadonlyArray<Project> },
): ReadonlyArray<Saying> => {
  const line = new Set([...parents, own].map(({ id }) => id));
  const holds = (place: ByHand["place"]) =>
    place._tag === "Everywhere" ||
    (place._tag === "Zone" && place.zoneId === own.zoneId) ||
    (place._tag === "Project" && line.has(place.projectId));
  return all
    .filter(({ word, place }) => word === "never" && holds(place))
    .map(({ thing, word }) => ({ by: { kind: "hand", name: "" }, lines: [{ thing, word }] }));
};
