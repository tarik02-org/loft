import { makeSteps } from "#/motion/foldMotion.ts";
import { isCalm } from "#/page/appearance.ts";
import type { Rows } from "#/scroll/anchor.ts";
import { makeEndGlide } from "#/scroll/endGlide.ts";
import { makeLastMark } from "#/scroll/lastMark.ts";
import type { Room } from "#/scroll/room.ts";
import type { ScrollPlace } from "#/scroll/scrollPlace.ts";

/** What is there so soon after it was seen first was there before, and is not followed but shown. */
const OPENING = 500;

export interface FollowOptions {
  readonly scroller: Element;
  readonly content: Element;
  readonly place: ScrollPlace;
  readonly rows: () => Rows;
  /** Where what gets shorter at once at the end leaves room, until all has gone down softly. */
  readonly room: Room;
  /** Whether what comes now was there before, and is only read later. */
  readonly isOpening: () => boolean;
  /** Told when a person scrolls away. */
  readonly onTaken: () => void;
}

/**
 * Goes after the end as more comes there: softly, unless all of it is new. What is last stays where it is, whatever comes
 * and goes above it. What gets shorter at the end takes the rest down with it, so that nothing stays empty.
 */
export function makeEndFollow({ scroller, content, place, rows, room, isOpening, onTaken }: FollowOptions) {
  const mark = makeLastMark(rows, scroller);
  const glide = makeEndGlide({ place, room, onTaken });
  const { stop } = glide;
  const steps = makeSteps(content);
  let seenAt = performance.now();
  /** Whether nobody sees it, as a page that is drawn behind the one that is shown. */
  const isBehind = () =>
    document.hidden || !scroller.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  /** The width in which lines break as they do. */
  let width = content.clientWidth;
  let height = place.height();
  const toEnd = () => {
    stop();
    room.clear();
    place.put(place.now() + place.toContentEnd());
    mark.set();
  };
  return {
    /** Stays where it is for now. */
    pause: stop,
    begin: () => {
      if (!mark.isSet()) {
        mark.set();
      }
    },
    leave: () => {
      stop();
      mark.forget();
    },
    /** To where the end is by now. */
    go: () => {
      if (isBehind()) {
        seenAt = performance.now();
      }
      const isNew = performance.now() - seenAt < OPENING || isOpening() || content.clientWidth !== width;
      const lower = height - place.height();
      width = content.clientWidth;
      height = place.height();
      const { grown, isShrinking } = steps();
      const moved = mark.moved();
      if (isNew || moved === undefined || isCalm()) {
        toEnd();
        return;
      }
      if (place.isPastEnd()) {
        stop();
        return;
      }
      // A frame that got higher has taken it down by no more than that, and more may have come in the same moment.
      const cut = place.expected() - place.now();
      const isCut = cut > 0 && (cut < 1 - lower || place.end() - place.now() < 1);
      const from = (isCut ? place.expected() : place.now()) + moved;
      const left = place.toContentEnd(from);
      // What gets higher step by step is a motion already, as are the steps of a frame such as over a keyboard that comes:
      // so all goes along with those. And while something folds above, a part of that is the way to the end, or all
      // would go down first and up again.
      const along = grown + (glide.left() > 0 ? Math.max(0, lower) : 0) + Math.max(0, -moved) / 2;
      const by = left > 0 ? Math.min(left, along) : Math.min(0, left + (isShrinking ? room.left() : room.most(moved)));
      const top = Math.max(0, from + (Math.abs(by) < 1 ? 0 : by));
      room.fit(top, moved);
      // From far away only the last of the way is gone.
      place.put(top + Math.max(0, place.toContentEnd(top) - height));
      glide.go();
      mark.set();
    },
  };
}
