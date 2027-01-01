import { useFolds } from "#/finding/folds.ts";
import { useShownZone } from "#/finding/shownZone.ts";
import { activeAncestorsOf, beside, everyBranch, inOrder, membersOf, sectionsOf } from "#/projects/threadList.ts";
import type { Whereabouts } from "#/projects/threadList.ts";
import { isShownIn } from "#/projects/zoneOfPlace.ts";
import { useGroups, useProjects, useThreads } from "#/queries/lists.ts";
import { useOfWork } from "#/queries/together.ts";
import { byId, lineTo } from "@loft/domain/projectTree";
import { onlyIn } from "@loft/domain/Zones";

/** What there is around where the person is, as the sidebar has it, also while that is folded away. */
export function useStepping({ threadId, projectId }: Whereabouts, now: number) {
  const [folds] = useFolds();
  const zone = useShownZone();
  const { pinned, active, snoozed, settled } = useOfWork((lists) =>
    sectionsOf(
      zone === undefined
        ? lists
        : { ...lists, projects: lists.projects.filter(({ zoneId }) => isShownIn(zone, onlyIn(zoneId))) },
      now,
    ),
  );
  const groups = useGroups();
  const projects = useProjects();
  const threads = useThreads();
  const { ancestors } = activeAncestorsOf(projects, threads, { threadId, projectId });
  const listed = inOrder({ pinned, active }, folds, ancestors);
  const current = everyBranch([...pinned, ...active, ...snoozed, ...settled]).find(
    (branch) => branch.project.id === projectId || membersOf(branch).some(({ id }) => id === threadId),
  );
  return {
    current,
    listed,
    previous: beside(listed, current, -1),
    next: beside(listed, current, 1),
    /** The project that a new thread is begun in: the nearest one around where the person is. */
    around: lineTo(byId(projects), current?.project.id ?? null).findLast((one) => groups.includes(one))?.id,
  };
}
