import { useEffectEvent, useImperativeHandle, useLayoutEffect, useRef } from "react";
import type { ComponentProps, Ref } from "react";

import { anchorAt } from "#/scroll/anchor.ts";
import type { Anchor, Place, Rows } from "#/scroll/anchor.ts";
import { holdAnchor } from "#/scroll/holdAnchor.ts";
import type { Hold, HoldOptions } from "#/scroll/holdAnchor.ts";
import { overTop, placeOnPage, ROOM_ABOVE, showWithin, topFor } from "#/scroll/intoSight.ts";
import type { Part } from "#/scroll/intoSight.ts";
import { leftToGlide } from "#/motion/glideRow.ts";
import type { Kept } from "#/page/kept.ts";
import { cn } from "#/base/utils.ts";

const SCROLLER = "data-anchored-scroll";

/**
 * The rows in an element, which are those with `data-anchor`, an ID that stays the same. They may be in each other. The
 * children of what has `data-anchor-parts` are the blocks of the row they are in.
 */
function rowsIn(scroller: HTMLElement, content: HTMLElement): Rows {
  const isOwn = (element: Element) => element.closest(`[${SCROLLER}]`) === scroller;
  const elements = [...content.querySelectorAll<HTMLElement>("[data-anchor]")].filter(isOwn);
  const start = scroller.getBoundingClientRect().top - scroller.scrollTop;
  const placeOf = (element: Element): Place => {
    const { top, height } = element.getBoundingClientRect();
    return { top: top - start - leftToGlide(element), height };
  };
  const idAt = (index: number) => elements[index]?.dataset["anchor"] ?? "";
  return {
    count: elements.length,
    width: content.clientWidth,
    idAt,
    indexOf: (id) => {
      const find = (name: string) => elements.findIndex((element) => element.dataset[name] === id);
      const known = find("anchor");
      // Something that is written gets its own ID only once it is stored.
      const index = known === -1 ? find("anchorWas") : known;
      return index === -1 ? undefined : index;
    },
    placeAt: (index) => {
      const element = elements[index];
      return element === undefined ? undefined : placeOf(element);
    },
    elementAt: (index) => elements[index],
    partsAt: (index) =>
      [...(elements[index]?.querySelectorAll("[data-anchor-parts]") ?? [])]
        .filter((parts) => isOwn(parts) && parts.closest("[data-anchor]") === elements[index])
        .flatMap(({ children }) => Array.from(children))
        .map((part) => () => placeOf(part)),
  };
}

export interface AnchoredScrollHandle extends Pick<Hold, "toEnd" | "settle"> {
  /** Brings something in it into sight, through boxes that scroll by themselves. Answers whether it could: a tab in the
   * back has no sizes. */
  readonly show: (target: Element | Range) => boolean;
  /** Goes down by so many pixels, or up, and stays there at something, whatever comes and goes around that. */
  readonly goBy: (by: number, held: Element, part: Part) => void;
  /** Brings something to the top edge, or what is so far below its beginning. Answers as `show` does. */
  readonly showTop: (target: Element, below?: number) => boolean;
  /** Stays at what is in sight now, also at the end, whatever comes below. */
  readonly stay: () => void;
  readonly toStart: () => void;
  /** The ID of the first row in sight. */
  readonly firstInSight: () => string | undefined;
}

interface AnchoredScrollProps extends Omit<ComponentProps<"div">, "ref"> {
  readonly kept: Kept<Anchor | undefined>;
  readonly follow?: HoldOptions["follow"];
  readonly isOpening?: () => boolean;
  readonly onEnd?: (isAtEnd: boolean) => void;
  readonly contentClassName?: string;
  readonly handle?: Ref<AnchoredScrollHandle>;
}

/** Scrolls, and stays at the row a person scrolled to; `kept` has it for the next time. */
export function AnchoredScroll({
  kept,
  follow,
  isOpening,
  onEnd,
  handle,
  className,
  contentClassName,
  children,
  ...props
}: AnchoredScrollProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const floor = useRef<HTMLDivElement>(null);
  const held = useRef<Hold>(undefined);
  const tellEnd = useEffectEvent((isAtEnd: boolean) => onEnd?.(isAtEnd));
  const askOpening = useEffectEvent(() => isOpening?.() === true);
  useLayoutEffect(() => {
    const [outer, inner, under] = [scroller.current, content.current, floor.current];
    if (outer === null || inner === null || under === null) {
      return undefined;
    }
    const hold = holdAnchor({
      scroller: outer,
      content: inner,
      floor: under,
      rows: () => rowsIn(outer, inner),
      kept,
      follow,
      isOpening: askOpening,
      onEnd: tellEnd,
    });
    held.current = hold;
    return hold.stop;
  }, [kept, follow]);
  useLayoutEffect(() => {
    held.current?.settle();
  });
  useImperativeHandle(
    handle,
    () => ({
      toEnd: (isAtOnce) => held.current?.toEnd(isAtOnce),
      settle: () => held.current?.settle(),
      stay: () => {
        const top = scroller.current?.scrollTop ?? 0;
        held.current?.goTo(top, top);
      },
      toStart: () => {
        held.current?.goTo(0, 0);
      },
      show: (target) => {
        const outer = scroller.current;
        if (outer === null || outer.clientHeight === 0) {
          return false;
        }
        showWithin(outer, target);
        const line = target.getBoundingClientRect().top - outer.getBoundingClientRect().top + outer.scrollTop;
        held.current?.goTo(topFor(outer, target) ?? outer.scrollTop, line);
        return true;
      },
      goBy: (by, element, part) => {
        const outer = scroller.current;
        if (outer !== null && outer.clientHeight > 0) {
          const { top } = placeOnPage(element, part);
          // The end of a row is a part of it, and where the next one begins is none.
          const line = top - (part === "end" ? 1 : 0) - outer.getBoundingClientRect().top + outer.scrollTop;
          held.current?.goTo(outer.scrollTop + by, line);
        }
      },
      showTop: (target, below = 0) => {
        const outer = scroller.current;
        if (outer === null || outer.clientHeight === 0) {
          return false;
        }
        const line = target.getBoundingClientRect().top - outer.getBoundingClientRect().top + outer.scrollTop + below;
        held.current?.goTo(Math.max(0, line - ROOM_ABOVE - overTop(outer)), line);
        return true;
      },
      firstInSight: () => {
        const [outer, inner] = [scroller.current, content.current];
        return outer === null || inner === null ? undefined : anchorAt(rowsIn(outer, inner), outer.scrollTop)?.id;
      },
    }),
    [],
  );
  return (
    <div {...props} {...{ [SCROLLER]: "" }} ref={scroller} className={cn("relative", className)}>
      <div ref={content} className={contentClassName}>
        {children}
      </div>
      <div ref={floor} aria-hidden className="pointer-events-none invisible absolute top-0 left-0 w-px" />
    </div>
  );
}
