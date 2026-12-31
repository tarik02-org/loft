import type { Moves } from "@loft/client/timeline/wayToSee";
import { placeOnPage, sightOf } from "@loft/ui/intoSight";
import type { Part } from "@loft/ui/intoSight";

import { ROW, rowsIn, SCROLLER } from "#/components/view/glide.ts";

// Where on the page somebody is to look as the view changes.

/** On what goes by an ID and is no row, nor stands in a list: the price in the row of an answer. */
export const NAMED = "data-named";
export interface Aim {
  readonly element: Element;
  readonly part: Part;
}

const middleOf = ({ top, bottom }: { readonly top: number; readonly bottom: number }) => (top + bottom) / 2;
const nameOf = ({ dataset }: HTMLElement) => dataset["anchor"] ?? dataset["named"] ?? "";

const namedIn = (scroller: Element, ids: ReadonlySet<string>): ReadonlyArray<HTMLElement> =>
  [...scroller.querySelectorAll<HTMLElement>(`[data-anchor], [${NAMED}]`)].filter(
    (element) => element.offsetHeight > 0 && ids.has(nameOf(element)),
  );

/** Of those that go by one of these IDs the one that is nearest to the middle of what is in sight. */
function nearestOf(scroller: Element, ids: ReadonlySet<string>, part: Part): Aim | undefined {
  const middle = middleOf(sightOf(scroller));
  const [nearest] = namedIn(scroller, ids)
    .map((element) => ({ element, far: Math.abs(middleOf(placeOnPage(element, part)) - middle) }))
    .toSorted((one, other) => one.far - other.far);
  return nearest && { element: nearest.element, part };
}

/** What is about to change, or the place where something is to come. */
export const aimBefore = (scroller: Element, { goes, beside }: Moves): Aim | undefined =>
  nearestOf(scroller, goes, "all") ?? nearestOf(scroller, beside, "end");

/** The first thing in sight that goes or changes, also in the box that it may be in. */
export function firstToGo(scroller: Element, { goes }: Moves): Aim | undefined {
  const sight = sightOf(scroller);
  const element = namedIn(scroller, goes).find((one) => {
    const { top } = placeOnPage(one, "all");
    const box = one.parentElement?.closest(SCROLLER)?.getBoundingClientRect() ?? sight;
    return top >= Math.max(sight.top, box.top) - 1 && top < Math.min(sight.bottom, box.bottom);
  });
  return element && { element, part: "all" };
}

/** What there may be afterwards of something: itself, the steps that a line of them was, or the line of a step. */
function sameAs({ element }: Aim, { outOf, into }: Moves): ReadonlyArray<string> {
  const name = element instanceof HTMLElement ? nameOf(element) : "";
  return [name, ...[...outOf].flatMap(([step, line]) => (line === name ? [step] : [])), into.get(name) ?? ""];
}
/** What has come, and best what somebody has looked at before; nothing of what is gone. */
export function aimAfter(scroller: Element, moves: Moves, before: Aim | undefined): Aim | undefined {
  const same = before && sameAs(before, moves).find((name) => moves.comes.has(name));
  return (
    (same === undefined ? undefined : nearestOf(scroller, new Set([same]), "all")) ??
    nearestOf(scroller, moves.comes, "all")
  );
}

/** What takes the place of something that goes, as it is there afterwards. */
interface Heir extends Aim {
  /** Where that place is, from the top of the page. */
  readonly top: number;
}
const topOf = (element: Element) => placeOnPage(element, "all").top;

/** The first by these names that is there, and how many are before it. */
function firstBy(rows: ReadonlyArray<HTMLElement>, names: ReadonlyArray<string>) {
  const all = new Map(rows.flatMap((row, index) => (row.offsetHeight > 0 ? [[nameOf(row), index] as const] : [])));
  const index = names.map((name) => all.get(name)).find((one) => one !== undefined);
  const row = index === undefined ? undefined : rows[index];
  return index === undefined || row === undefined ? undefined : { row, index };
}

/**
 * The box that a step is in, if that scrolls by itself: it stays where one was, and scrolls until the step is as far down
 * in it as something was in that one.
 */
function boxFor({ element, part, top }: Heir, wasAt: number): Heir | undefined {
  const box = element.parentElement?.closest(SCROLLER);
  const row = box?.closest(ROW);
  if (!box || !row || box.scrollHeight <= box.clientHeight + 1) {
    return undefined;
  }
  box.scrollTop += placeOnPage(element, part).top - topOf(row) - (top - wasAt);
  return { element: row, part: "all", top: wasAt };
}

/**
 * Remembers where something is that goes or changes, so that all above it stays. What takes its place is the same thing,
 * if that is still there and has not gone elsewhere, or else what is next to it: what comes after it, or what is before
 * it, the nearest first. Answers with who finds the first of them that is there.
 */
export function heirOf(scroller: Element, aim: Aim, moves: Moves): () => Heir | undefined {
  const { element } = aim;
  const top = topOf(element);
  const rows = rowsIn(scroller);
  const names = rows.map(nameOf);
  const at = Math.max(
    0,
    rows.findIndex((one) => one.contains(element)),
  );
  const [above, below] = [names.slice(0, at).toReversed(), names.slice(at + 1)];
  const own = element.closest<HTMLElement>(ROW);
  const around = own === null || own === element ? undefined : { name: nameOf(own), top: topOf(own) };
  const isStep = rows[at] === element;

  return () => {
    const now = rowsIn(scroller);
    // What is only a part of a row, as the price is, goes with the rest of that.
    const rest = around === undefined || isStep ? undefined : firstBy(now, [around.name]);
    if (around !== undefined && rest !== undefined) {
      return { element: rest.row, part: "all", top: around.top };
    }
    const [before, after, same] = [firstBy(now, above), firstBy(now, below), firstBy(now, sameAs(aim, moves))];
    const isThere = same !== undefined && same.index > (before?.index ?? -1) && same.index < (after?.index ?? Infinity);
    const next = isThere ? same : after;
    const heir: Heir | undefined =
      next === undefined
        ? before && { element: before.row, part: "end", top }
        : { element: next.row, part: "all", top };
    return heir === undefined || around === undefined ? heir : (boxFor(heir, around.top) ?? heir);
  };
}

/** The turns that somebody sees now, first the one that is nearest to the middle, where the last change was seen. */
export function turnsInSight(scroller: Element, turnOf: (anchor: string) => number | undefined): ReadonlyArray<number> {
  const sight = sightOf(scroller);
  const middle = middleOf(sight);
  const seen = new Map<number, number>();
  for (const row of scroller.querySelectorAll<HTMLElement>(".timeline-row")) {
    const { top, bottom } = row.getBoundingClientRect();
    const turn = bottom > sight.top && top < sight.bottom && bottom > top ? turnOf(nameOf(row)) : undefined;
    if (turn !== undefined) {
      const far = Math.max(0, top - middle, middle - bottom);
      seen.set(turn, Math.min(seen.get(turn) ?? Infinity, far));
    }
  }
  return [...seen].toSorted(([, one], [, other]) => one - other).map(([turn]) => turn);
}
