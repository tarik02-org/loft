import { getClientRect, pointerWithin } from "@dnd-kit/core";
import type { Collision, CollisionDetection, DroppableContainer } from "@dnd-kit/core";
import { withPinAt } from "@loft/client/projects/pins";
import type { PinTarget } from "@loft/client/projects/pins";
import { ProjectId } from "@loft/domain/Project";
import type { Project } from "@loft/domain/Project";
import { byId, lineTo, whyNotInside } from "@loft/domain/projectTree";
import { inAColumn } from "@loft/ui/dragging";

// Where a project is let go of in the sidebar: in the middle of a row it goes inside of that, and at the edges of rows it
// is put in order. In a middle nothing moves, or the row would be gone from under the pointer.

export const THREADS = "threads";
export const PINNED = "pinned";
/** Where the section of pinned ones would be, while there is no other in it than what is dragged. */
export const FIRST = "first";
/** Out of what it is inside of, to the top. */
export const OUT = "out";
/** For a place that is none, so that what was over stays there. */
const NOWHERE = "nowhere";
const INTO = "into:";

export const into = (id: ProjectId): string => `${INTO}${id}`;
/** What it would be inside of; nothing for another place. */
export const goesInto = (place: string): ProjectId | undefined =>
  place.startsWith(INTO) ? ProjectId.make(place.slice(INTO.length)) : undefined;

/** Which of these is for what a drop does beside the order; nothing if it is only put in order. */
export const aimedAt = (collisions: ReadonlyArray<Collision> | null): string | undefined =>
  collisions?.map(({ id }) => String(id)).find((id) => id === OUT || goesInto(id) !== undefined);

interface Row {
  readonly id: ProjectId;
  readonly top: number;
  readonly bottom: number;
}

/** Count a folding branch as one row from the first frame, even when the pointer moves ahead of the fold. */
export function afterFold(element: Element, folding: Element | null, ignoreTransform = false) {
  const rect = getClientRect(element, { ignoreTransform });
  if (folding === null || folding.firstElementChild === null) {
    return rect;
  }
  if (folding.contains(element)) {
    return { ...rect, bottom: rect.top, height: 0 };
  }
  const { height } = folding.getBoundingClientRect();
  if (element.contains(folding)) {
    return { ...rect, height: rect.height - height, bottom: rect.bottom - height };
  }
  return (folding.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
    ? { ...rect, top: rect.top - height, bottom: rect.bottom - height }
    : rect;
}

const seenAt = ({ node }: DroppableContainer, folding: Element | null) =>
  node.current === null ? undefined : afterFold(node.current, folding);

/**
 * The pinned ones, each with all that is under it, where they are once those that give way are there. By where they are
 * seen on the way, what is under the pointer would change with each step of that, and with it who gives way.
 */
function blocksOf(
  { droppableRects }: Parameters<CollisionDetection>[0],
  { project, pins, drawnAt }: Dropping,
): ReadonlyArray<Row> | undefined {
  const rects = pins.flatMap((id) => droppableRects.get(id) ?? []);
  if (rects.length < pins.length) {
    return undefined;
  }
  const [activeIndex, overIndex] = [pins.indexOf(project.id), pins.findIndex((id) => id === drawnAt)];
  return pins.flatMap((id, index) => {
    const rect = rects[index];
    if (rect === undefined || rect.height === 0) {
      return [];
    }
    const top = rect.top + (inAColumn({ rects, activeNodeRect: null, activeIndex, overIndex, index })?.y ?? 0);
    return [{ id, top, bottom: top + rect.height }];
  });
}

/** The rows that others can be dragged onto, at the same places. */
const rowsOf = (
  all: ReadonlyArray<DroppableContainer>,
  blocks: ReadonlyArray<Row>,
  folding: Element | null,
): ReadonlyArray<Row> =>
  all.flatMap((one) => {
    const [id, seen] = [goesInto(String(one.id)), seenAt(one, folding)];
    if (id === undefined || seen === undefined || seen.height === 0) {
      return [];
    }
    const around = all.find(
      (other) => blocks.some((block) => block.id === other.id) && other.node.current?.contains(one.node.current),
    );
    const isOnItsWayBy =
      around === undefined
        ? 0
        : (blocks.find((block) => block.id === around.id)?.top ?? 0) - (seenAt(around, folding)?.top ?? 0);
    return [{ id, top: seen.top + isOnItsWayBy, bottom: seen.bottom + isOnItsWayBy }];
  });
const has = ({ top, bottom }: Row, y: number) => y >= top && y < bottom;
const isInTheMiddle = ({ top, bottom }: Row, y: number) => Math.abs(y - (top + bottom) / 2) < (bottom - top) / 4;

interface Dropping {
  readonly folding?: Element | null;
  readonly project: Project;
  readonly projects: ReadonlyArray<Project>;
  /** The pinned ones that are drawn, with what is dragged where it would be. */
  readonly pins: ReadonlyArray<ProjectId>;
  /** Whether nothing else is pinned. */
  readonly isAlone: boolean;
  /** What it was over before. */
  readonly last: string | undefined;
  /** The same, but its own place once it has just come among the pinned ones: it is drawn where it was put. */
  readonly drawnAt: string | undefined;
}

/** Whether it can go inside of another one, where it is not yet. A pinned one is seen there only from then on. */
const canGo = ({ project, projects }: Dropping, target: ProjectId): boolean =>
  (project.parentId !== target || project.pin !== null) && whyNotInside(projects, project.id, target) === undefined;

/** Whether what is under the pointer has nothing to do with what the project is inside of. */
function isOutside({ project, projects }: Dropping, rows: ReadonlyArray<Row>, y: number): boolean {
  const known = byId(projects);
  const topOf = (id: ProjectId) => lineTo(known, id)[0]?.id;
  const above = rows.filter(({ top }) => top <= y).toSorted((one, other) => other.top - one.top)[0];
  return above === undefined || topOf(above.id) !== topOf(project.id);
}

/** Before or after which pinned one; nothing over the place that is free for it already. */
export function pinUnder(
  blocks: ReadonlyArray<Row>,
  own: ProjectId,
  y: number,
): Exclude<PinTarget<ProjectId>, "end"> | undefined {
  if (blocks.some((block) => block.id === own && has(block, y))) {
    return undefined;
  }
  const others = blocks.filter(({ id }) => id !== own).toSorted((one, other) => one.top - other.top);
  const next = others.find(({ bottom }) => bottom > y) ?? others.at(-1);
  return next && { id: next.id, after: y > (next.top + next.bottom) / 2 };
}

export interface Found {
  readonly collisions: Array<Collision>;
  /** Where it comes to if it was not among the pinned ones. */
  readonly pin?: PinTarget<ProjectId>;
}
const at = (...ids: ReadonlyArray<string>): Found => ({ collisions: ids.map((id) => ({ id })) });

/** What the pointer is over: first the place that it is put in order in, then what a drop does beside that. */
export function placeUnder(options: Parameters<CollisionDetection>[0], dropping: Dropping): Found {
  const { droppableContainers, pointerCoordinates } = options;
  const { project, pins, isAlone, last = NOWHERE, drawnAt = NOWHERE } = dropping;
  const place = [isAlone ? FIRST : PINNED, THREADS].find(
    (id) =>
      pointerWithin({ ...options, droppableContainers: droppableContainers.filter((one) => one.id === id) }).length > 0,
  );
  if (place === undefined || pointerCoordinates === null) {
    return at();
  }
  if (place === FIRST) {
    return at(FIRST);
  }
  const { y } = pointerCoordinates;
  const blocks = blocksOf(options, dropping);
  if (blocks === undefined) {
    // One has just come among them, and nobody has measured where.
    return at(last);
  }
  const rows = rowsOf(droppableContainers, blocks, dropping.folding ?? null);
  const target = rows.find((row) => has(row, y) && isInTheMiddle(row, y));
  if (target !== undefined && canGo(dropping, target.id)) {
    return at(drawnAt, into(target.id));
  }
  if (place === THREADS) {
    const canLeave = project.parentId !== null && project.pin === null;
    return canLeave && isOutside(dropping, rows, y) ? at(THREADS, OUT) : at(THREADS);
  }
  const pin = pinUnder(blocks, project.id, y);
  if (pin === undefined) {
    return at(drawnAt);
  }
  // Among them already, it takes the place of the one that is there now.
  const taken = pins.includes(project.id) ? pins[withPinAt(pins, project.id, pin).indexOf(project.id)] : undefined;
  return { ...at(taken ?? pin.id), pin };
}
