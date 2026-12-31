import type { Project, ProjectId } from "@loft/domain/Project";
import { byId, lineTo } from "@loft/domain/projectTree";
import { Projects } from "@loft/plugin/server/Projects";
import * as Effect from "effect/Effect";

import type { MemoryScope } from "../Memory.ts";
import type { PlaceDream } from "./DreamStore.ts";
import type { Reach } from "./Memories.ts";
import { reaches } from "./reach.ts";

/** Where an agent works that is to see the memories of a place. */
export interface Host {
  /** What its project is inside of; none for one at the top. */
  readonly parentId: ProjectId | null;
  /** What that is called for people. */
  readonly name: string;
}

/** Finds projects from which places are seen. For one round: it remembers what it has looked at. */
export const makeHosts = Effect.fnUntraced(function* (dreams: ReadonlyArray<PlaceDream>) {
  const projects = yield* Projects;
  const all = yield* projects.list;
  const zones = yield* projects.zones;
  const known = byId(all);
  const depthOf = ({ id }: Project) => lineTo<ProjectId, Project>(known, id).length;
  const ofDreams = new Set(dreams.map(({ projectId }) => projectId));
  // The outermost has what most of the others have, and of these the one that somebody was in last.
  const inOrder = all
    .filter(({ id }) => !ofDreams.has(id))
    .toSorted((one, other) => depthOf(one) - depthOf(other) || other.touchedAt - one.touchedAt);
  const seen = new Map<ProjectId, Reach | undefined>();
  /** Nothing where agents have no memory. */
  const reachOf = Effect.fnUntraced(function* (id: ProjectId) {
    if (!seen.has(id)) {
      seen.set(id, (yield* projects.hasPlugin(id)) ? yield* projects.whereabouts(id) : undefined);
    }
    return seen.get(id);
  });
  const nameOf = (scope: MemoryScope, reach: Reach): string => {
    switch (scope._tag) {
      case "Global":
        return "everywhere";
      case "Zone":
        return zones.find(({ id }) => id === scope.zoneId)?.name ?? "zone";
      case "Project":
        return known.get(scope.projectId)?.name ?? "project";
      case "Repository":
        return scope.repository;
      case "Environment":
        return reach.zone.environments.find(({ id }) => id === scope.environmentId)?.name ?? "environment";
    }
  };

  return {
    known,
    /** Nothing for a place that no project sees any more, or only some without memory. */
    hostOf: Effect.fnUntraced(function* (scope: MemoryScope): Effect.fn.Return<Host | undefined> {
      if (scope._tag === "Global") {
        return (yield* projects.hasPlugin(null)) ? { parentId: null, name: "everywhere" } : undefined;
      }
      const fitting = inOrder.filter(({ id, zoneId }) =>
        scope._tag === "Project" ? id === scope.projectId : zoneId === scope.zoneId,
      );
      for (const { id } of fitting) {
        const reach = yield* reachOf(id);
        if (reach !== undefined && reaches(reach, scope)) {
          return { parentId: id, name: nameOf(scope, reach) };
        }
      }
      return undefined;
    }),
  };
});
export type Hosts = Effect.Success<ReturnType<typeof makeHosts>>;

/** What an agent is told of which memories are its. */
export const placeWords = (scope: MemoryScope, { name }: Host): string => {
  switch (scope._tag) {
    case "Global":
      return "all that are global";
    case "Zone":
      return "those with the scope `zone`";
    case "Project":
      return `those of the project ${name}, with the scope \`parent\``;
    case "Repository":
      return `those of the repository \`${name}\``;
    case "Environment":
      return `those of the environment \`${name}\``;
  }
};
