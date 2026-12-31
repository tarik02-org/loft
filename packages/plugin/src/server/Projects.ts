import type { EnvironmentId } from "@loft/domain/Environment";
import type { Project, ProjectId } from "@loft/domain/Project";
import type { Zone, ZoneId } from "@loft/domain/Zone";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";

interface Named {
  readonly id: ProjectId;
  readonly name: string;
}

/** Where the threads of a project are, for what a plugin knows of some places and not of others. */
export interface Whereabouts {
  readonly own: Named;
  /** What that is inside of, the nearest first. */
  readonly parents: ReadonlyArray<Named>;
  readonly zone: ZonePlaces;
}

export interface ZonePlaces {
  readonly id: ZoneId;
  /** Those that this project works in, the same for all addresses of one: `github.com/acme/app`. */
  readonly repositories: ReadonlyArray<string>;
  /** With those of what it is inside of, and of what is directly inside any of these: a new one has none of its own yet. */
  readonly allRepositories: ReadonlyArray<string>;
  /** Those that are attached. */
  readonly environments: ReadonlyArray<{ readonly id: EnvironmentId; readonly name: string }>;
}

export interface KnownRepository {
  readonly zoneId: ZoneId;
  readonly repository: string;
}

/** A place by itself, as `PlacedText` names it. */
export const place = {
  project: (id: ProjectId): string => `project ${id}`,
  zone: (id: ZoneId): string => `zone ${id}`,
  repository: (name: string): string => `repository ${name}`,
  environment: (id: EnvironmentId): string => `environment ${id}`,
};

/** All of these places. */
export const placesIn = ({ own, parents, zone }: Whereabouts): ReadonlyArray<string> => [
  ...[own, ...parents].map(({ id }) => place.project(id)),
  place.zone(zone.id),
  ...zone.allRepositories.map(place.repository),
  ...zone.environments.map(({ id }) => place.environment(id)),
];

/**
 * The projects and zones that there are, for a plugin that has a person choose one, keeps something for them, or knows
 * something of some places and not of others.
 */
export class Projects extends Context.Service<
  Projects,
  {
    /** Where the threads of a project are. Ask at every call: it changes as a thread works. */
    readonly whereabouts: (id: ProjectId) => Effect.Effect<Whereabouts>;
    /** The repositories that threads of each zone have worked in, for a person to choose from. */
    readonly repositories: Effect.Effect<ReadonlyArray<KnownRepository>>;
    readonly list: Effect.Effect<ReadonlyArray<Project>>;
    /** Those of these that are settled, so that nothing is to begin there by itself: see `Threads.putAway`. */
    readonly settled: (ids: ReadonlyArray<ProjectId>) => Effect.Effect<ReadonlySet<ProjectId>>;
    /**
     * Makes one at the top, without threads, for what the plugin begins in it. Without a zone it is in the usual one.
     * With the `newId` of a request it is the one that this has made before.
     */
    readonly make: (name: string, zoneId?: ZoneId, newId?: string) => Effect.Effect<Project>;
    readonly zones: Effect.Effect<ReadonlyArray<Zone>>;
    /** What is set of the plugin for a project, by the name that its `PlaceOption` has; nothing where nobody says it. */
    readonly option: (id: ProjectId, name: string) => Effect.Effect<Schema.Json | undefined>;
    /**
     * Whether agents there have what this plugin has for them: settings may turn it off in a place. `null` is for a
     * project that is still to begin at the top.
     */
    readonly hasPlugin: (id: ProjectId | null) => Effect.Effect<boolean>;
  }
>()("@loft/plugin/server/Projects") {}
