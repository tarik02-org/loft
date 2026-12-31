import { useBringThreads } from "@loft/client/queries/broughtThreads";
import { useProjects, useThreads, useZones } from "@loft/client/queries/lists";
import type { ByHand } from "@loft/domain/ByHand";
import type { Holding } from "@loft/domain/Policy";

type Place = ByHand["place"] | Holding;

/** Where something was said for, by the name of that. `places` are those that are asked for. */
export function usePlaceNames(places: ReadonlyArray<Place>) {
  useBringThreads(places.map((place) => (place._tag === "Thread" ? place.threadId : undefined)));
  const threads = useThreads();
  const projects = useProjects();
  const zones = useZones();
  return (place: Place): string => {
    switch (place._tag) {
      case "Thread":
        return threads.find(({ id }) => id === place.threadId)?.title ?? "A thread";
      case "Project":
        return projects.find(({ id }) => id === place.projectId)?.name ?? "A project";
      case "Zone":
        return zones.find(({ id }) => id === place.zoneId)?.name ?? "A zone";
      case "Everywhere":
        return "Everywhere";
    }
  };
}
