import { Component, createRef } from "react";
import type { ReactNode, RefObject } from "react";

import { copyOf } from "#/motion/flight.ts";
import { FOLDING, motionOf } from "#/motion/foldMotion.ts";
import { isCalm } from "#/page/appearance.ts";

const ROW = "data-slides";
/** On each row of a list that is in `Slides`, and on each heading: a name that stays, wherever in the list it goes. */
export const slides = (name: string) => ({ [ROW]: name });

/** A row goes further than what folds, and takes a little longer. */
const LONGER = 1.25;
/** What comes so soon after the page is there, or in front again, is only read by now, and has not changed. */
const SETTLES = 1000;

let inFrontSince = 0;
if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    inFrontSince = performance.now();
  });
}

interface Seen {
  readonly element: HTMLElement;
  readonly top: number;
}
interface Before {
  readonly rows: ReadonlyMap<string, Seen>;
  /** What has the focus, by its row, and which one it is of those there that can have it. */
  readonly focused: { readonly name: string; readonly index: number } | undefined;
}

/** What is on its way. Its own place is where it goes to. */
const moving = new WeakMap<HTMLElement, Animation>();
const shiftOf = (row: HTMLElement): number =>
  moving.get(row)?.playState === "running" ? new DOMMatrix(getComputedStyle(row).transform).m42 : 0;

const canFocus = (row: HTMLElement) => [...row.querySelectorAll<HTMLElement>("a, button")];

/** Where a row comes from or goes to that is in something folded: the innermost that is there. */
const homeAmong = <Row,>(rows: ReadonlyMap<string, Row>, homes: ReadonlyArray<string> = []): Row | undefined =>
  homes.flatMap((home) => rows.get(home) ?? [])[0];

interface SlidesProps {
  /** What scrolls the rows. It has to be positioned. */
  readonly list: RefObject<HTMLElement | null>;
  /**
   * What a row is in, by names, from the inside out: it comes out of that or goes into it where that is folded. Nothing
   * for one that is not known, which is new or gone.
   */
  readonly homesOf: (name: string) => ReadonlyArray<string> | undefined;
  readonly children: ReactNode;
}

/**
 * Has rows go to their places, whatever has given them others: from where they are seen, also if they are on their way.
 * They are there at once for whoever presses or goes on with the keyboard, as only what is drawn moves.
 *
 * React tells a class alone of the moment before it changes the page, which is the last at which it is known where each
 * row was.
 */
export class Slides extends Component<SlidesProps> {
  private readonly since = performance.now();
  private readonly layer = createRef<HTMLDivElement>();

  private rows(): ReadonlyMap<string, HTMLElement> {
    const rows = this.props.list.current?.querySelectorAll<HTMLElement>(`[${ROW}]`) ?? [];
    return new Map(
      [...rows].flatMap((row) =>
        // What unfolds moves with that, and what is hidden is nowhere.
        row.closest(`[${FOLDING}], [hidden]`) === null ? [[row.getAttribute(ROW) ?? "", row] as const] : [],
      ),
    );
  }

  override getSnapshotBeforeUpdate(): Before | null {
    if (isCalm() || document.hidden || performance.now() - Math.max(this.since, inFrontSince) < SETTLES) {
      return null;
    }
    const rows = this.rows();
    const { activeElement } = document;
    const [name, row] = activeElement === null ? [] : ([...rows].find(([, one]) => one.contains(activeElement)) ?? []);
    return {
      rows: new Map([...rows].map(([one, element]) => [one, { element, top: element.getBoundingClientRect().top }])),
      focused:
        name === undefined || row === undefined || !(activeElement instanceof HTMLElement)
          ? undefined
          : { name, index: canFocus(row).indexOf(activeElement) },
    };
  }

  override componentDidUpdate(last: SlidesProps, _state: unknown, before: Before | null) {
    const list = this.props.list.current;
    if (before === null || list === null) {
      return;
    }
    const now = this.rows();
    const bounds = list.getBoundingClientRect();
    const hasMoved = (name: string) => last.homesOf(name)?.join("\n") !== this.props.homesOf(name)?.join("\n");
    const seen = [...now].map(([name, row]) => {
      const { top, height } = row.getBoundingClientRect();
      return { name, row, height, shift: shiftOf(row), top };
    });
    for (const { name, row, height, shift, top } of seen) {
      const was = before.rows.get(name);
      const home = was === undefined && hasMoved(name) ? homeAmong(before.rows, last.homesOf(name)) : undefined;
      const from = (was ?? home)?.top;
      const to = top - shift;
      // One that is on its way to the same place goes on.
      if (from === undefined ? last.homesOf(name) === undefined : Math.abs(from - top) >= 1) {
        this.move(row, from, { to, height, bounds, fades: was === undefined });
      }
    }
    for (const [name, { element, top }] of before.rows) {
      const home =
        now.has(name) || element.isConnected || !hasMoved(name) ? undefined : homeAmong(now, this.props.homesOf(name));
      if (home !== undefined) {
        this.leave(element, top, home, bounds);
      }
    }
    const { focused } = before;
    if (focused !== undefined && document.activeElement === document.body) {
      const row = now.get(focused.name);
      (row === undefined ? undefined : canFocus(row)[focused.index])?.focus({ preventScroll: true });
    }
  }

  private move(
    row: HTMLElement,
    from: number | undefined,
    {
      to,
      height,
      bounds,
      fades,
    }: { readonly to: number; readonly height: number; readonly bounds: DOMRect; readonly fades: boolean },
  ) {
    moving.get(row)?.cancel();
    const isOut = (top: number) => top + height <= bounds.top || top >= bounds.bottom;
    if (isOut(to) && (from === undefined || isOut(from))) {
      return;
    }
    // What comes from far away comes from the edge of what is in sight.
    const start = from === undefined ? to : Math.min(Math.max(from, bounds.top - height), bounds.bottom);
    const { duration, easing } = motionOf(row);
    const animation = row.animate(
      { transform: [`translateY(${start - to}px)`, "none"], ...(fades ? { opacity: ["0", "1"] } : {}) },
      { duration: duration * LONGER, easing },
    );
    moving.set(row, animation);
  }

  /** A copy of what is gone goes into what has it now. */
  private leave(row: HTMLElement, top: number, home: HTMLElement, bounds: DOMRect) {
    const { left, width, top: to, height } = home.getBoundingClientRect();
    const list = this.props.list.current;
    if (list === null || top >= bounds.bottom || top + height <= bounds.top) {
      return;
    }
    const copy = copyOf(row);
    copy.removeAttribute(ROW);
    Object.assign(copy.style, {
      position: "absolute",
      left: `${left - bounds.left}px`,
      top: `${top - bounds.top + list.scrollTop}px`,
      width: `${width}px`,
    });
    this.layer.current?.append(copy);
    const { duration, easing } = motionOf(home);
    const animation = copy.animate(
      {
        transform: ["none", `translateY(${Math.min(to - shiftOf(home), bounds.bottom) - top}px)`],
        opacity: ["1", "0"],
      },
      { duration: duration * LONGER, easing, fill: "forwards" },
    );
    animation.onfinish = () => {
      copy.remove();
    };
  }

  override render() {
    return (
      <>
        {this.props.children}
        <div ref={this.layer} aria-hidden inert className="pointer-events-none absolute inset-x-0 top-0" />
      </>
    );
  }
}
