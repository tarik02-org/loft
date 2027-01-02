import { turnOfRow } from "@loft/client/thread/find";
import type { TimelineInput } from "@loft/client/timeline/row";
import { changedKeys, idsAbout } from "@loft/client/timeline/rowsAbout";
import { timelineRows } from "@loft/client/timeline/makeTimeline";
import { linesIn, wayToSee } from "@loft/client/timeline/wayToSee";
import type { Moves, Way } from "@loft/client/timeline/wayToSee";
import type { ThreadView, ViewKey } from "@loft/domain/ThreadView";
import { isCalm } from "@loft/ui/appearance";
import { isInMiddle, isWellInSight, placeOnPage, ROOM_ABOVE, showWithin, sightOf, toMiddle } from "@loft/ui/intoSight";
import { useEffect, useEffectEvent, useState } from "react";
import type { RefObject } from "react";
import { flushSync } from "react-dom";

import { aimAfter, aimBefore, firstToGo, heirOf, turnsInSight } from "#/components/view/aim.ts";
import type { Aim } from "#/components/view/aim.ts";
import { glide, GLIDES } from "#/components/view/glide.ts";
import { makeViewStore, NO_MARKS } from "#/components/view/viewHere.ts";
import type { ViewStore } from "#/components/view/viewHere.ts";

// All in milliseconds.
/** So long somebody sees how it is without what they have chosen, before it is so. */
const SEEN_BEFORE = 380;
/** Longer where the thread has just gone elsewhere for it: first they have to find it there. */
export const FOUND_BEFORE = 520;
/** And so long what the change is about is marked once that is there. */
const SEEN_CHANGED = 900;
/** What is only there while an agent works is there for so long, where none does. */
const SEEN_NOW = 2600;
/** And so long it says that this is over. */
const SEEN_OVER = 1800;

/** The settings, or the menu of a step: under the hand of who chooses there nothing folds. */
export type MadeBy = "settings" | "step";
interface FollowedOptions {
  /** All that rows are made of now, but for the view. */
  readonly inputNow: () => Omit<TimelineInput, "look" | "expanded">;
  /** What is open in it. */
  readonly open: {
    readonly names: ReadonlySet<string>;
    readonly set: (change: (names: ReadonlySet<string>) => ReadonlySet<string>) => void;
  };
  /** What the rows are in. */
  readonly root: RefObject<HTMLElement | null>;
  /** Scrolls down by so many pixels, or up, and stays there at something. */
  readonly goBy: (by: number, held: Aim) => void;
  /** Keeps the scroller at its end when it was there already and what changed is still in sight. */
  readonly toEnd?: () => void;
  /** By what somebody who looks at it has changed it, if it was one of them. Any other change only comes. */
  readonly madeBy: () => MadeBy | undefined;
  /** Whether the thread is on its way to what the change is to be seen in: it waits for that. */
  readonly isOnWay?: boolean;
}
interface Followed {
  /** The one that rows are made by now, and which turn is shown as while it went on. */
  readonly view: ThreadView;
  readonly now: Way["now"];
  readonly here: ViewStore;
  /** Marks what a value is about. */
  readonly point: (key: ViewKey | undefined) => void;
}

/** From some names that are on to others, whatever else is by then. */
const going = (from: ReadonlySet<string>, to: ReadonlySet<string>) => (names: ReadonlySet<string>) =>
  new Set([
    ...[...names].filter((name) => to.has(name) || !from.has(name)),
    ...[...to].filter((name) => !from.has(name)),
  ]);
type GlideLines = Pick<Moves, "outOf" | "into"> | undefined;
const AT_END = 40;
const isAtEnd = (scroller: Element): boolean =>
  scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop < AT_END;
const isInSight = (scroller: Element, aim: Aim): boolean => {
  const { top: from, bottom: to } = sightOf(scroller);
  const { top, bottom } = placeOnPage(aim.element, aim.part);
  return bottom > from + ROOM_ABOVE && top < to - ROOM_ABOVE;
};
const areSame = (some: ReadonlySet<string>, others: ReadonlySet<string>) =>
  some.size === others.size && [...some].every((name) => others.has(name));

interface Shown {
  readonly view: ThreadView;
  /** The way of the last change, as long as its turn is shown as if it went on. */
  readonly during?: Way | undefined;
}

/**
 * Goes from one view to the next so that a person sees what it does. Where that is behind something it is opened first,
 * and stays so: they see how it is without what they have chosen, with what changes marked, and then how it is with it.
 */
export function useFollowedView(wanted: ThreadView, options: FollowedOptions): Followed {
  const { root, isOnWay = false } = options;
  const [{ view, during }, setShown] = useState<Shown>({ view: wanted });
  const now = during?.now;
  const [here] = useState(() => makeViewStore(wanted));
  const scrollerIn = () => root.current?.querySelector("[data-anchored-scroll]") ?? undefined;

  const findWay = useEffectEvent((by: MadeBy): Way | undefined => {
    const input = options.inputNow();
    const look = { view, answers: "written" } as const;
    const scroller = scrollerIn();
    return wayToSee(
      { ...input, look, expanded: options.open.names },
      wanted,
      options.open.names,
      scroller === undefined ? [] : turnsInSight(scroller, (anchor) => turnOfRow(input.turns, anchor)?.first),
      by === "settings",
    );
  });
  const nothingOf = useEffectEvent((keys: ReadonlyArray<ViewKey>) =>
    idsAbout(options.inputNow().turns, keys, view).size === 0 ? "none" : "same",
  );
  /** Draws a change at once, and has the rows glide to where they are then. `onThere` scrolls before that is seen. */
  const draw = useEffectEvent((change: () => void, lines: GlideLines, onThere: (scroller: Element) => void) => {
    const drawn = () => {
      flushSync(change);
    };
    const scroller = scrollerIn();
    if (root.current === null || scroller === undefined) {
      drawn();
      return;
    }
    glide(root.current, drawn, {
      lines,
      onThere: () => {
        onThere(scroller);
      },
    });
  });
  const toMiddleOf = useEffectEvent((scroller: Element, aim: Aim | undefined) => {
    if (aim !== undefined) {
      showWithin(scroller, aim.element);
      // Also where it is there already: it is held from now on, and not what is first in sight.
      options.goBy(toMiddle(scroller, aim.element, aim.part), aim);
    }
  });
  /** Opens the turn, and brings what is about to change to the middle. Answers whether anything moves for that. */
  const bring = useEffectEvent((way: Way): boolean => {
    const { names, set } = options.open;
    const scroller = scrollerIn();
    const atEnd = options.toEnd !== undefined && scroller !== undefined && isAtEnd(scroller);
    const isOpen = areSame(names, way.before) && way.now?.turn === now?.turn && way.now?.step === now?.step;
    const aim = scroller && aimBefore(scroller, way);
    const seen =
      aim === undefined ||
      (scroller !== undefined && (atEnd ? isInSight(scroller, aim) : isInMiddle(scroller, aim.element, aim.part)));
    if (scroller === undefined || (isOpen && seen)) {
      if (scroller !== undefined) {
        if (atEnd) {
          options.toEnd();
        } else {
          toMiddleOf(scroller, aim);
        }
      }
      return false;
    }
    draw(
      () => {
        set(going(names, way.before));
        here.setState({ moment: way.now !== undefined ? "during" : undefined });
        setShown({ view, during: way.now !== undefined ? way : undefined });
      },
      // They are behind the same lines then, which may open for it.
      { outOf: way.outOf, into: way.outOf },
      (within) => {
        const next = aimBefore(within, way);
        if (atEnd) {
          options.toEnd();
          if (next !== undefined && !isInSight(within, next)) {
            toMiddleOf(within, next);
          }
        } else {
          toMiddleOf(within, next);
        }
      },
    );
    return true;
  });

  /** Shows how it is before the change. Answers what is to come then, and how long to wait for that. */
  const begin = useEffectEvent(() => {
    const keys = changedKeys(view, wanted);
    const by = options.madeBy();
    const way = by === undefined ? undefined : findWay(by);
    here.setState({
      // Who chose it for a step sees at least which others it is about.
      changed: way?.ids ?? (by === "step" ? idsAbout(options.inputNow().turns, keys, view) : NO_MARKS.changed),
      nothing: by !== "settings" || way !== undefined ? undefined : nothingOf(keys),
    });
    if (way !== undefined && bring(way)) {
      return { way, wait: (isCalm() ? 0 : GLIDES) + FOUND_BEFORE };
    }
    return { way, wait: way !== undefined && way.ids.size > 0 && way.goes.size > 0 ? SEEN_BEFORE : 0 };
  });
  /**
   * Draws a change with all above it where it was. What goes leaves its place to what is next to it, and what has come is
   * brought to the middle if it is not well in sight there.
   */
  const show = useEffectEvent((moves: Moves | undefined, change: () => void) => {
    const scroller = scrollerIn();
    const atEnd = options.toEnd !== undefined && scroller !== undefined && isAtEnd(scroller);
    const aim = scroller && moves && (firstToGo(scroller, moves) ?? aimBefore(scroller, moves));
    const heir = !atEnd && scroller && moves && aim?.part === "all" ? heirOf(scroller, aim, moves) : undefined;
    draw(change, moves, (within) => {
      if (atEnd) {
        options.toEnd();
        const come = moves && aimAfter(within, moves, aim);
        if (come !== undefined && !isInSight(within, come)) {
          toMiddleOf(within, come);
        }
        return;
      }
      const held = heir?.();
      if (held !== undefined) {
        options.goBy(placeOnPage(held.element, held.part).top - held.top, held);
      }
      const come = moves && aimAfter(within, moves, aim);
      if (held === undefined || (come !== undefined && !isWellInSight(within, come.element))) {
        toMiddleOf(within, come);
      }
    });
  });
  const change = useEffectEvent((way: Way | undefined) => {
    const isNow = way?.now !== undefined;
    show(way, () => {
      if (way !== undefined) {
        options.open.set(going(way.before, way.after));
      }
      here.setState({ view: wanted, moment: isNow ? "during" : undefined });
      setShown({ view: wanted, during: isNow ? way : undefined });
    });
  });
  /** Shows a turn as it is again, and with it what becomes of that which was only there while it went on. */
  const end = useEffectEvent(({ rest, ids }: Way) => {
    show(rest, () => {
      here.setState(rest === undefined ? { moment: undefined } : { changed: ids, moment: "over" });
      setShown({ view });
    });
  });

  useEffect(() => {
    if (wanted === view || isOnWay) {
      return undefined;
    }
    // In steps of its own: nothing can be drawn at once while an effect runs.
    let timer = window.setTimeout(() => {
      const { way, wait } = begin();
      timer = window.setTimeout(() => {
        change(way);
      }, wait);
    });
    return () => {
      window.clearTimeout(timer);
    };
  }, [wanted, view, isOnWay]);
  useEffect(() => {
    if (wanted !== view) {
      return undefined;
    }
    const unmarked = window.setTimeout(() => {
      here.setState({ changed: NO_MARKS.changed });
    }, SEEN_CHANGED);
    const over = window.setTimeout(
      () => {
        if (during === undefined) {
          here.setState({ moment: undefined });
        } else {
          end(during);
        }
      },
      during === undefined ? SEEN_OVER : during.rest === undefined ? SEEN_CHANGED : SEEN_NOW,
    );
    return () => {
      window.clearTimeout(unmarked);
      window.clearTimeout(over);
    };
  }, [wanted, view, during, here]);
  return {
    view,
    now,
    here,
    point: (key) => {
      let pointed = key === undefined ? NO_MARKS.pointed : idsAbout(options.inputNow().turns, [key], view);
      if (key === "isTogether" && view.line === "hidden") {
        const look = { view: { ...view, isTogether: true }, answers: "written" } as const;
        const rows = timelineRows({ ...options.inputNow(), expanded: options.open.names, look });
        pointed = new Set([...pointed, ...linesIn(rows).keys()]);
      }
      here.setState({ pointed, nothing: key === undefined || pointed.size > 0 ? undefined : "none" });
    },
  };
}
