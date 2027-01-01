import type { ProjectId } from "@loft/domain/Project";
import type { Zone } from "@loft/domain/Zone";
import { onlyIn } from "@loft/domain/Zones";

import { pinnedAs } from "#/projects/pins.ts";
import { activeAncestorsIn, sectionsOf } from "#/projects/threadList.ts";
import type { Branch, Sections, Whereabouts } from "#/projects/threadList.ts";
import { isShownIn } from "#/projects/zoneOfPlace.ts";

interface Position {
  readonly project: { readonly id: ProjectId };
  readonly children: ReadonlyArray<Position>;
  readonly done: ReadonlyArray<Position>;
}

export type Outline = { readonly [K in keyof Sections]: ReadonlyArray<Position> };

const positions = new WeakMap<Branch, Position>();
function position(branch: Branch): Position {
  const known = positions.get(branch);
  if (known !== undefined) {
    return known;
  }

  const made = {
    project: { id: branch.project.id },
    children: branch.children.map(position),
    done: branch.done.map(position),
  };
  positions.set(branch, made);
  return made;
}

/** Only what determines the order, folding and slide destinations, without the content of any row. */
export function sidebarOrder(sections: Sections, at: Whereabouts) {
  const { activeId, ancestors } = activeAncestorsIn(sections, at);
  const outline: Outline = {
    pinned: sections.pinned.map(position),
    active: sections.active.map(position),
    settled: sections.settled.map(position),
    snoozed: sections.snoozed.map(position),
  };
  return { outline, activeId, ancestors: [...ancestors] };
}

type Work = Parameters<typeof sectionsOf>[0];

/** Each window has its own zone and may have an optimistic order while dragging. */
export function sidebarTree(
  zone: Pick<Zone, "id"> | undefined,
  pins: ReadonlyArray<ProjectId>,
  begun: ReadonlySet<string | null>,
  now: number,
) {
  const visible = new WeakMap<Work["projects"], Work["projects"]>();
  return (lists: Work) => {
    let projects = visible.get(lists.projects);
    if (projects === undefined) {
      const inSight =
        zone === undefined ? lists.projects : lists.projects.filter(({ zoneId }) => isShownIn(zone, onlyIn(zoneId)));
      projects = pinnedAs(inSight, pins);
      visible.set(lists.projects, projects);
    }
    return sectionsOf({ ...lists, projects, begun }, now);
  };
}
