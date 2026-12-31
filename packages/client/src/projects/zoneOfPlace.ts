import type { Project } from "@loft/domain/Project";
import type { Thread } from "@loft/domain/Thread";
import type { Zone, ZoneId } from "@loft/domain/Zone";
import { isIn, isInNone } from "@loft/domain/Zones";
import type { Zones } from "@loft/domain/Zones";

import { waitingIn } from "#/projects/waiting.ts";

// A window may show one zone, or all. That is for the eye alone: what may be reached from where, zones say themselves.

/** Whether something is seen there. A thing that is in no zone is seen in each. Without a zone, all is shown. */
export const isShownIn = (shown: Pick<Zone, "id"> | undefined, zones: Zones): boolean =>
  shown === undefined || isInNone(zones) || isIn(zones, shown.id);

/** The zone of a new project where nobody says another one: the one that is shown, or else the usual one. */
export function zoneForNew(
  zones: ReadonlyArray<Pick<Zone, "id" | "isUsual">>,
  shown: Pick<Zone, "id"> | undefined,
): ZoneId {
  const zone = shown ?? zones.find(({ isUsual }) => isUsual);
  if (zone === undefined) {
    throw new Error("There is always a usual zone");
  }
  return zone.id;
}

interface Known {
  readonly projects: ReadonlyArray<Pick<Project, "id" | "zoneId">>;
  readonly threads: ReadonlyArray<Pick<Thread, "id" | "projectId">>;
}

/** A place in the app: its path, and what the address says of a project that something is to be begun in. */
interface Address {
  readonly pathname: string;
  readonly project?: string | null | undefined;
}
/** What it leads to: something of a zone, a page of its own, or what is gone. */
type Leads = { readonly _tag: "Project"; readonly zoneId: ZoneId } | { readonly _tag: "Page" | "Gone" };

export function leadsTo({ pathname, project: within = null }: Address, { projects, threads }: Known): Leads {
  const [, kind, id] = /^\/(threads|projects)\/([^/]+)/.exec(pathname) ?? [];
  const wanted =
    kind === "threads"
      ? threads.find((thread) => thread.id === id)?.projectId
      : (id ?? (pathname === "/" ? within : null));
  if (wanted === null) {
    return { _tag: "Page" };
  }
  const project = projects.find((one) => one.id === wanted);
  return project === undefined ? { _tag: "Gone" } : { _tag: "Project", zoneId: project.zoneId };
}

/** How many threads wait for the person in each zone. */
export function waitingByZone(
  lists: Parameters<typeof waitingIn>[0] & Pick<Known, "projects">,
): ReadonlyArray<{ readonly zoneId: ZoneId; readonly count: number }> {
  const zoneOf = new Map(lists.projects.map(({ id, zoneId }) => [id, zoneId]));
  const all = Map.groupBy(
    waitingIn(lists).flatMap(({ thread }) => zoneOf.get(thread.projectId) ?? []),
    (id) => id,
  );
  return [...all].map(([zoneId, { length: count }]) => ({ zoneId, count }));
}
