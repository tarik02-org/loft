import type { Mention } from "@loft/domain/Mention";
import { carrying } from "@loft/plugin/kit/carried";

import { TAKES_TABS } from "#/dock/tabMentions.ts";

interface Point {
  readonly x: number;
  readonly y: number;
}

/**
 * Has message fields take a row of the sidebar as what the browser drags itself, such as the rows of Files. The sidebar
 * moves its rows by the pointer alone, of which a message field hears nothing.
 */
export function makeCarrier(mention: Mention) {
  const transfer = new DataTransfer();
  carrying(mention)(transfer);
  /** What the pointer is over in a message field. */
  let over: Element | undefined;
  /** Answers whether somebody took it. Over a tab that says nothing before the drop: the dock takes all until then. */
  const tell = (type: "dragover" | "dragleave" | "drop", on: Element, { x, y }: Point, to: Element | null = null) =>
    !on.dispatchEvent(
      new DragEvent(type, {
        bubbles: true,
        cancelable: true,
        composed: true,
        clientX: x,
        clientY: y,
        dataTransfer: transfer,
        relatedTarget: to,
      }),
    );
  const leave = (at: Point, to?: Element) => {
    if (over !== undefined && over !== to) {
      tell("dragleave", over, at, to);
    }
    over = to;
  };
  return {
    moveTo: (at: Point): void => {
      // The copy that flies is above all else.
      const next = document.elementsFromPoint(at.x, at.y).find((one) => one.closest(`[${TAKES_TABS}]`) !== null);
      leave(at, next);
      if (next !== undefined) {
        tell("dragover", next, at);
      }
    },
    /** Answers whether it is in a message now. */
    letGo: (at: Point): boolean => over !== undefined && tell("drop", over, at),
    leave,
  };
}
