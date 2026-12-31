import type { ProjectId } from "@loft/domain/Project";
import type { ZoneId } from "@loft/domain/Zone";
import type * as Effect from "effect/Effect";
import { Opening } from "../Opening.ts";

/** How much of something is kept for a project. */
export interface KeptInZone {
  readonly projectId: ProjectId;
  /**
   * The zone that the project was in then: what is kept there stays there when that goes to another one. None for what is a
   * part of the project itself, such as work that begins in it, and goes wherever that goes.
   */
  readonly zoneId: ZoneId | null;
  readonly count: number;
}

/**
 * What a plugin keeps for projects and by zones, such as notes that only agents of the same zone may read. Loft says how
 * much there is before a project is moved or deleted.
 */
export interface PluginBelongings {
  /** What people call one of it, and several: `note`, `notes`. */
  readonly one: string;
  readonly several: string;
  /** What there is for these, in each zone; what there is none of may be left out. */
  readonly of: (ids: ReadonlyArray<ProjectId>) => Effect.Effect<ReadonlyArray<KeptInZone>>;
}

/** Has people told of what the plugin keeps for projects before one is moved or deleted. */
export class Belongings extends Opening<Belongings, PluginBelongings>()("@loft/plugin/server/Belongings") {}
