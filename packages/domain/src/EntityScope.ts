import * as Schema from "effect/Schema";

import { ProjectId } from "./ProjectId.ts";
import type { ZoneId } from "./ZoneId.ts";
import { ALL_ZONES, isIn, Zones } from "./Zones.ts";

/** A project with those inside it, or a choice of zones. Without either, all zones. */
export const EntityScope = Schema.Struct({
  projectId: Schema.optionalKey(ProjectId),
  zones: Schema.optionalKey(Zones),
});
export type EntityScope = typeof EntityScope.Type;

export const availableIn = (
  { projectId, zones }: EntityScope,
  zoneId: ZoneId,
  projects: ReadonlyArray<ProjectId>,
): boolean => (projectId === undefined ? isIn(zones ?? ALL_ZONES, zoneId) : projects.includes(projectId));
