import * as Effect from "effect/Effect";
import { createStore } from "zustand";

// When a card opens beside what somebody points at, goes along with them, and closes. Whoever draws it says where the
// pointer is, and over what.

/** So long the pointer rests on something until its card is there. */
export const RESTS = 300;
/** So long until it counts as one that is meant, and what its card needs is asked for. */
export const SETTLES = 80;
/** So long after one has closed the next one still comes at once. */
const WARM = 400;
/** So long the pointer may be outside of both, on its way from the one to the other. */
const GRACE = 180;
/** So long it may rest on another one on its way to the card. */
const ON_THE_WAY = 110;
/** So long it rests in the card until that unfolds. */
const STAYS = 600;

interface Point {
  readonly x: number;
  readonly y: number;
}
interface Box {
  readonly left: number;
  readonly top: number;
  readonly bottom: number;
}

export interface Hovered<Thing> {
  readonly thing: Thing;
  /** Who has opened it: what the keyboard has opened no pointer closes that lies somewhere. */
  readonly by: "pointer" | "keys";
  /** Whether it goes along from another one, or is there anew. */
  readonly goesAlong: boolean;
  readonly isUnfolded: boolean;
}

type Timer = "coming" | "opening" | "closing" | "turning" | "unfolding";

interface HoveringOptions<Thing> {
  readonly isSame: (one: Thing, other: Thing) => boolean;
  /** Where the card is, if it lies to the right of what it is about. */
  readonly card: () => Box | undefined;
  readonly now?: () => number;
  /** Runs it later, until what it answers is called. */
  readonly later?: (milliseconds: number, run: () => void) => () => void;
}

const laterHere = (milliseconds: number, run: () => void): (() => void) =>
  Effect.runCallback(Effect.delay(Effect.sync(run), milliseconds));

export function makeHovering<Thing>({
  isSame,
  card,
  now = () => performance.now(),
  later = laterHere,
}: HoveringOptions<Thing>) {
  const store = createStore<{
    readonly open: Hovered<Thing> | undefined;
    /** What has its card in a moment, as it seems. */
    readonly coming: Thing | undefined;
  }>(() => ({ open: undefined, coming: undefined }));
  /** What the pointer is over. */
  let over: Thing | undefined;
  /** What has none until the pointer has left it, as it was closed there. */
  let quiet: Thing | undefined;
  let closedAt = -Infinity;
  let trail: ReadonlyArray<Point & { readonly at: number }> = [];
  const timers = new Map<Timer, () => void>();
  const stop = (...names: ReadonlyArray<Timer>) => {
    for (const name of names) {
      timers.get(name)?.();
      timers.delete(name);
    }
  };
  /** Who is about to have one. The page moves the focus by itself, and a pointer that lies somewhere may be nudged. */
  let wantedBy: Hovered<Thing>["by"] | undefined;
  /** It does not come after all. */
  const stay = () => {
    stop("coming", "opening");
    if (store.getState().coming !== undefined) {
      store.setState({ coming: undefined });
    }
  };
  const start = (name: Timer, milliseconds: number, run: () => void) => {
    if (!timers.has(name)) {
      timers.set(
        name,
        later(milliseconds, () => {
          timers.delete(name);
          run();
        }),
      );
    }
  };
  const isAt = (thing: Thing | undefined, other: Thing | undefined) =>
    thing !== undefined && other !== undefined && isSame(thing, other);

  const show = (thing: Thing, by: Hovered<Thing>["by"]) => {
    stop("coming", "opening", "closing", "turning", "unfolding");
    const { open } = store.getState();
    store.setState({
      coming: undefined,
      open: { thing, by, goesAlong: open !== undefined, isUnfolded: open?.isUnfolded === true },
    });
  };
  const close = (isForGood: boolean) => {
    stay();
    stop("closing", "turning", "unfolding");
    if (store.getState().open !== undefined) {
      closedAt = isForGood ? -Infinity : now();
      store.setState({ open: undefined });
    }
  };
  const want = (thing: Thing, by: Hovered<Thing>["by"]) => {
    stay();
    wantedBy = by;
    if (now() - closedAt < WARM) {
      show(thing, by);
    } else {
      start("coming", SETTLES, () => {
        store.setState({ coming: thing });
      });
      start("opening", RESTS, () => {
        show(thing, by);
      });
    }
  };
  /**
   * Whether it goes on to the card: by the line from where it was a moment ago, or as it goes rather aside than up or
   * down, as nobody goes there in a straight line.
   */
  const isOnItsWay = ({ x, y }: Point): boolean => {
    const box = card();
    const from = trail.find(({ at }) => now() - at < 90) ?? trail.at(-1);
    if (box === undefined || from === undefined || x - from.x < 3) {
      return false;
    }
    const [aside, down] = [x - from.x, y - from.y];
    const meets = y + (down / aside) * (box.left - x);
    return Math.abs(down) <= aside || (meets > box.top - 16 && meets < box.bottom + 16);
  };

  return {
    store,
    /** The pointer is over something that has a card, or over nothing of that kind. */
    point: (thing: Thing | undefined, at: Point): void => {
      const { open } = store.getState();
      stop("unfolding");
      if (!isAt(thing, quiet)) {
        quiet = undefined;
      }
      if (thing === undefined) {
        if (wantedBy === "pointer") {
          stay();
        }
        stop("turning");
        if (open?.by === "pointer") {
          start("closing", GRACE, () => {
            close(false);
          });
        }
      } else if (quiet === undefined) {
        stop("closing");
        if (open === undefined) {
          if (!isAt(thing, over)) {
            want(thing, "pointer");
          }
        } else if (isAt(thing, open.thing)) {
          stop("turning");
        } else if (isOnItsWay(at)) {
          stop("turning");
          start("turning", ON_THE_WAY, () => {
            show(thing, "pointer");
          });
        } else {
          show(thing, "pointer");
        }
      }
      over = thing;
      trail = [...trail.filter((one) => now() - one.at < 120), { ...at, at: now() }];
    },
    /** It is over the card itself. */
    enter: (): void => {
      stay();
      stop("closing", "turning");
      over = undefined;
      trail = [];
      if (store.getState().open?.isUnfolded === false) {
        start("unfolding", STAYS, () => {
          store.setState(({ open }) => ({ open: open && { ...open, isUnfolded: true } }));
        });
      }
    },
    /** The keyboard has come to something, or gone from all of it. */
    focus: (thing: Thing | undefined): void => {
      const { open } = store.getState();
      if (thing === undefined) {
        if (wantedBy === "keys") {
          stay();
        }
        if (open?.by === "keys") {
          close(false);
        }
      } else if (!isAt(thing, quiet) && !isAt(thing, open?.thing)) {
        if (open === undefined) {
          want(thing, "keys");
        } else {
          show(thing, "keys");
        }
      }
    },
    /** What it is about was pressed, scrolled away or covered, or somebody wants none. */
    dismiss: (): void => {
      quiet = store.getState().open?.thing ?? over;
      close(true);
    },
    unfold: (isUnfolded: boolean): void => {
      stop("unfolding");
      store.setState(({ open }) => ({ open: open && { ...open, isUnfolded } }));
    },
  };
}
export type Hovering<Thing> = ReturnType<typeof makeHovering<Thing>>;
