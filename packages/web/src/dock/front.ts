import type { Arrangement } from "#/dock/Arrangement.ts";
import { usualKindOf } from "#/dock/grid.ts";
import { showAgain } from "#/dock/opening.ts";

/** A tab as the history of the window keeps it. */
export interface Shown {
  readonly id: string;
  readonly component: string;
  readonly params: Readonly<Record<string, unknown>>;
}

/** The tabs that a person sees: the one in front in each part of the screen that is in sight. */
export const frontOf = ({ api }: Arrangement): ReadonlyArray<Shown> =>
  api.groups.flatMap(({ activePanel, api: { isVisible } }) =>
    isVisible && activePanel !== undefined
      ? [{ id: activePanel.id, component: activePanel.api.component, params: activePanel.params ?? {} }]
      : [],
  );

const isOpen = ({ api }: Arrangement, { id }: Shown) => api.getPanel(id) !== undefined;
/** What is only looked at gives its place to the next one, and nobody has closed it. */
const isLookedAt = ({ component, params }: Shown) => usualKindOf(component, params).isLookedAt;
export const canBeShown = (dock: Arrangement, shown: Shown): boolean => isOpen(dock, shown) || isLookedAt(shown);

/**
 * Whether the person has gone to something that came over what they saw: `before` was in front then, and `known` has the
 * tabs there were. Not so if it came beside that, was in sight already, or has come up as another one was closed.
 */
export function isStep(dock: Arrangement, before: ReadonlyArray<Shown>, known: ReadonlySet<string>): boolean {
  const { activePanel } = dock.api;
  if (activePanel === undefined || before.some(({ id }) => id === activePanel.id)) {
    return false;
  }
  const now = new Set(frontOf(dock).map(({ id }) => id));
  const isNew = !known.has(activePanel.id);
  return before.some((shown) => !now.has(shown.id) && (isOpen(dock, shown) || (isNew && isLookedAt(shown))));
}

/** Those of them that are not in front now, and can be. A side that is hidden stays so. */
const missingOf = (dock: Arrangement, front: ReadonlyArray<Shown>): ReadonlyArray<Shown> => {
  const now = new Set(frontOf(dock).map(({ id }) => id));
  return front.filter((shown) => {
    const group = dock.api.getPanel(shown.id)?.group;
    return !now.has(shown.id) && canBeShown(dock, shown) && (group === undefined || dock.isWanted(group));
  });
};

/** Whether anything would be another one if these were in front, and the person in the tab with this ID. */
export const isOther = (dock: Arrangement, id: string, front: ReadonlyArray<Shown>): boolean =>
  dock.api.activePanel?.id !== id || missingOf(dock, front).length > 0;

/** Brings them to the front again, each in its place. */
export function bringBack(dock: Arrangement, front: ReadonlyArray<Shown>): void {
  for (const shown of missingOf(dock, front)) {
    showAgain(dock, shown);
  }
}
