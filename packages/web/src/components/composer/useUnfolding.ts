import { isCalm } from "@loft/ui/appearance";
import { easeHeight, motionOf } from "@loft/ui/foldMotion";
import { useLayoutEffect, useRef } from "react";
import type { RefObject } from "react";

/** On what has another place in one line than in the open field. */
export const MOVES = "data-moves";
/** The parts of the model's button one by one, as its name is there only in the open field. */
const MOVING = `[${MOVES}], [data-model] > *`;

interface Place {
  readonly left: number;
  /** From the lower end of the card, which stays where it is. */
  readonly top: number;
}
interface Look {
  readonly isLine: boolean;
  readonly height: number;
  readonly places: ReadonlyMap<Element, Place>;
}

const placesIn = (card: HTMLElement): Look["places"] => {
  const { left, bottom } = card.getBoundingClientRect();
  return new Map(
    [...card.querySelectorAll(MOVING)].flatMap((part) => {
      const box = part.getBoundingClientRect();
      return box.width === 0 ? [] : [[part, { left: box.left - left, top: box.top - bottom }] as const];
    }),
  );
};

/**
 * Moves the message field of a phone between one line and all of it: the card gets its height, what is in both goes to
 * its new place, and what comes appears. What it answers is to be called before it may become the other.
 */
export function useUnfolding(card: RefObject<HTMLElement | null>, isLine: boolean): () => void {
  const before = useRef<Look>(undefined);
  const moving = useRef<ReadonlyArray<Animation>>([]);
  useLayoutEffect(() => {
    const was = before.current;
    before.current = undefined;
    if (card.current === null || was === undefined || was.isLine === isLine || isCalm()) {
      return;
    }
    for (const animation of moving.current) {
      animation.cancel();
    }
    const motion = motionOf(card.current);
    moving.current = [...placesIn(card.current)].flatMap(([part, now]) => {
      const from = was.places.get(part);
      if (from === undefined) {
        // Not before what goes away from there has made room.
        return [part.animate({ opacity: [0, 0, 1] }, motion)];
      }
      const [x, y] = [from.left - now.left, from.top - now.top];
      return x === 0 && y === 0 ? [] : [part.animate({ translate: [`${x}px ${y}px`, "0 0"] }, motion)];
    });
    easeHeight(card.current, was.height);
  });
  return () => {
    if (card.current !== null) {
      before.current = { isLine, height: card.current.offsetHeight, places: placesIn(card.current) };
    }
  };
}
