import { useFolds } from "#/finding/folds.ts";
import { useShownZone } from "#/finding/shownZone.ts";
import { beside, everyBranch, inOrder, isEmpty, membersOf, sectionsOf } from "#/projects/threadList.ts";
import type { Whereabouts } from "#/projects/threadList.ts";
import { isShownIn } from "#/projects/zoneOfPlace.ts";
import { useOfWork } from "#/queries/together.ts";
import { onlyIn } from "@loft/domain/Zones";

/** What there is around where the person is, as the sidebar has it, also while that is folded away. */
export function useStepping({ threadId, projectId }: Whereabouts, now: number) {
  const [folds] = useFolds();
  const zone = useShownZone();
  const { pinned, active, snoozed, settled } = useOfWork((lists) =>
    sectionsOf({ ...lists, projects: lists.projects.filter(({ zoneId }) => isShownIn(zone, onlyIn(zoneId))) }, now),
  );
  const listed = inOrder({ pinned, active }, folds);
  const current = everyBranch([...pinned, ...active, ...snoozed, ...settled]).find(
    (branch) => branch.project.id === projectId || membersOf(branch).some(({ id }) => id === threadId),
  );
  return {
    current,
    listed,
    previous: beside(listed, current, -1),
    next: beside(listed, current, 1),
    /**
     * The project that a new one is begun in: beside the one that is open. What nobody has written in yet is there to
     * have others inside.
     */
    around:
      current === undefined
        ? undefined
        : ((isEmpty(current) ? current.project.id : current.project.parentId) ?? undefined),
  };
}
