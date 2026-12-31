import { useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

import { cn } from "#/base/utils.ts";
import { ShownMark } from "#/settings/ShownThing.tsx";

// Rows of a long list are drawn as they come near what is in sight. Until then each has only its name, at about the
// height of a row, so the browser still finds it on the page and whoever comes for it is led there.

/** Shorter lists are drawn at once. */
export const LONG = 50;
/** And so many of a long one: they are what is in sight when it opens. */
export const AT_ONCE = 20;

const scrollerOf = (element: Element): Element | null => {
  let around = element.parentElement;
  while (around !== null && !/auto|scroll/.test(getComputedStyle(around).overflowY)) {
    around = around.parentElement;
  }
  return around;
};

/** Has the others be as high as those before this one, which are drawn. */
const measureBefore = (element: Element) => {
  const rows = [...(element.parentElement?.children ?? [])];
  const heights = rows.slice(0, rows.indexOf(element)).map((row) => row.getBoundingClientRect().height);
  const sum = heights.reduce((all, height) => all + height, 0);
  if (sum > 0) {
    element.parentElement?.style.setProperty("--row-height", `${sum / heights.length}px`);
  }
};

type Watch = (element: Element, onNear: () => void) => () => void;

/** Tells rows of one list once they are less than what is in sight away. */
const makeWatch = (): Watch => {
  const waiting = new Map<Element, () => void>();
  let observer: IntersectionObserver | undefined;
  const observe = (element: Element) => {
    if (observer === undefined) {
      measureBefore(element);
      observer = new IntersectionObserver(
        (entries) => {
          for (const { target, isIntersecting } of entries) {
            if (isIntersecting) {
              waiting.get(target)?.();
            }
          }
        },
        { root: scrollerOf(element), rootMargin: "100% 0px" },
      );
    }
    observer.observe(element);
  };
  return (element, onNear) => {
    waiting.set(element, onNear);
    observe(element);
    return () => {
      waiting.delete(element);
      observer?.unobserve(element);
      if (waiting.size === 0) {
        observer?.disconnect();
        observer = undefined;
      }
    };
  };
};
export const useWatch = (): Watch => useState(makeWatch)[0];

interface NearRowProps {
  /** The key of its thing. */
  readonly id: string;
  readonly title: string;
  readonly isAtOnce: boolean;
  readonly watch: Watch;
  /** Of what stands for it. */
  readonly className?: string | undefined;
  /** Draws it. */
  readonly children: () => ReactNode;
}

export function NearRow({ id, title, isAtOnce, watch, className, children }: NearRowProps) {
  const [isNear, setNear] = useState(false);
  const element = useRef<HTMLDivElement>(null);
  const isDrawn = isAtOnce || isNear;
  useLayoutEffect(
    () =>
      isDrawn || element.current === null
        ? undefined
        : watch(element.current, () => {
            setNear(true);
          }),
    [isDrawn, watch],
  );
  return isDrawn ? (
    children()
  ) : (
    <div
      ref={element}
      data-setting={id}
      className={cn("relative h-(--row-height,4.5rem) overflow-hidden px-3 py-3.5 sm:px-4", className)}
    >
      <ShownMark id={id} />
      <h3 className="truncate text-sm font-medium max-md:text-base max-md:font-normal">{title}</h3>
    </div>
  );
}
