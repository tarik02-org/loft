import { isCalm } from "@loft/ui/appearance";
import { motionOf } from "@loft/ui/foldMotion";
import { useEffect } from "react";
import type { RefObject } from "react";

import { startsOf } from "#/components/dock/tabSteps.ts";
import type { Stood } from "#/components/dock/tabSteps.ts";

const TAB = "dv-tab";
const STRIP = "dv-tabs-container";
/** In milliseconds. */
const FRAME = 16;

const isTab = (node: Node): node is HTMLElement => node instanceof HTMLElement && node.classList.contains(TAB);
const tabsIn = (strip: Element) => [...strip.children].filter((child) => isTab(child));

interface Seen {
  readonly tabs: ReadonlyMap<Element, Stood>;
  /** Where the strip ends. */
  readonly end: number;
}
function look(strip: Element): Seen {
  const { left, width } = strip.getBoundingClientRect();
  return {
    tabs: new Map(
      tabsIn(strip).map((tab) => {
        const place = tab.getBoundingClientRect();
        return [tab, { left: place.left - left, width: place.width }];
      }),
    ),
    end: width,
  };
}

/**
 * Dockview adds and takes away tabs at once. All of the strip then go from where they were seen to where they are, also
 * those that get wider by it, and the "+" behind them. Not those it begins with.
 */
export function useSlidingTabs(dock: RefObject<HTMLElement | null>, isReady: boolean) {
  useEffect(() => {
    const element = dock.current;
    if (element === null || !isReady) {
      return undefined;
    }
    /** What a person saw last of each strip. */
    const seen = new WeakMap<Element, Seen>();
    const moving = new Map<Element, { readonly animations: ReadonlyArray<Animation>; at: number }>();
    /** What came and went since then, until the next frame. */
    let news: { readonly strips: Set<Element>; readonly came: Set<Node>; readonly gone: Set<Node> } | undefined;
    let frame = 0;

    const note = (strip: Element) => {
      if (news === undefined) {
        seen.set(strip, look(strip));
      }
    };
    const sizes = new ResizeObserver((entries) => {
      const strips = entries.flatMap(({ target }) => target.closest(`.${STRIP}`) ?? []);
      new Set(strips).forEach(note);
    });
    const watch = (strip: Element) => {
      for (const one of [strip, ...tabsIn(strip)]) {
        sizes.observe(one);
      }
    };
    const onScroll = ({ target }: Event) => {
      if (target instanceof Element && target.classList.contains(STRIP)) {
        note(target);
      }
    };

    const slide = (strip: Element) => {
      const before = seen.get(strip);
      moving.get(strip)?.animations.forEach((animation) => {
        animation.cancel();
      });
      moving.delete(strip);
      const tabs = tabsIn(strip);
      const { end } = look(strip);
      if (before === undefined || before.tabs.size === 0 || before.end === 0 || end === 0 || isCalm()) {
        return;
      }
      const motion = motionOf(strip);
      const starts = startsOf(
        tabs.map((tab) => before.tabs.get(tab)),
        { end: before.end, scrolled: strip.scrollLeft },
      );
      const widths = tabs.map((tab) => tab.getBoundingClientRect().width);
      const animations = tabs.flatMap((tab, index) => {
        const start = starts[index];
        const isNew = !before.tabs.has(tab);
        return start === undefined
          ? []
          : [
              tab.animate(
                {
                  flex: [`0 0 ${start.width}px`, `0 0 ${widths[index]}px`],
                  marginLeft: [`${start.before}px`, "0px"],
                  marginRight: [`${start.behind}px`, "0px"],
                  // It comes out of nothing, narrower than it may be otherwise.
                  ...(isNew ? { minWidth: ["0px", "0px"], overflow: ["clip", "clip"], opacity: ["0", "1"] } : {}),
                },
                motion,
              ),
            ];
      });
      moving.set(strip, { animations, at: 0 });
    };
    /** Where they are on their way counts too, for a tab that is closed meanwhile. */
    const follow = () => {
      for (const [strip, way] of moving) {
        const { animations } = way;
        const now = Number(animations[0]?.currentTime ?? 0);
        // To draw the page of the tab that comes up takes longer than a frame: that part of the way is not skipped.
        const isLate = now - way.at > 2 * FRAME;
        way.at = isLate ? way.at + FRAME : now;
        if (isLate) {
          animations.forEach((animation) => {
            animation.currentTime = way.at;
          });
        }
        note(strip);
        if (!strip.isConnected || animations.every(({ playState }) => playState !== "running")) {
          moving.delete(strip);
        }
      }
      frame = moving.size === 0 ? 0 : window.requestAnimationFrame(follow);
    };
    // With the frame in which they are drawn: only then a new one has its title, and `holdTabs` lets go of the others.
    const onFrame = () => {
      const { strips, came, gone } = news ?? {
        strips: new Set<Element>(),
        came: new Set<Node>(),
        gone: new Set<Node>(),
      };
      news = undefined;
      // One that is dragged elsewhere goes and comes, and is under the pointer. One in the place of another is there.
      const isSliding = came.size === 0 || gone.size === 0;
      for (const strip of strips) {
        if (strip.isConnected) {
          watch(strip);
          if (isSliding) {
            slide(strip);
          }
          note(strip);
        }
      }
      if (frame === 0 && moving.size > 0) {
        frame = window.requestAnimationFrame(follow);
      }
    };

    const changes = new MutationObserver((records) => {
      const found = records.map(({ target, addedNodes, removedNodes }) => ({
        target,
        came: [...addedNodes].filter((node) => isTab(node)),
        gone: [...removedNodes].filter((node) => isTab(node)),
      }));
      for (const { target, came, gone } of found) {
        if (target instanceof Element && came.length + gone.length > 0) {
          if (news === undefined) {
            news = { strips: new Set(), came: new Set(), gone: new Set() };
            window.requestAnimationFrame(onFrame);
          }
          news.strips.add(target);
          came.forEach((tab) => {
            news?.came.add(tab);
          });
          gone.forEach((tab) => {
            news?.gone.add(tab);
          });
        }
      }
    });
    for (const strip of element.getElementsByClassName(STRIP)) {
      watch(strip);
    }
    changes.observe(element, { childList: true, subtree: true });
    element.addEventListener("scroll", onScroll, { capture: true, passive: true });
    return () => {
      changes.disconnect();
      sizes.disconnect();
      element.removeEventListener("scroll", onScroll, { capture: true });
      window.cancelAnimationFrame(frame);
    };
  }, [dock, isReady]);
}
