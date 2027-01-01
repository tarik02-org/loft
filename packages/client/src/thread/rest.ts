import type * as Thread from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Latch from "effect/Latch";
import type { StoreApi } from "zustand";

import { withHeads } from "#/thread/threadView.ts";
import type { ThreadView } from "#/thread/threadView.ts";

// The agent's work comes in brief, and the rest of it a moment later: what somebody opens at once, and then what is
// around the place where they are, the nearest first, while nothing else goes on.

/** How many items are read at once. */
const MOST = 100;
/** How far from where somebody is it reads by itself: each time the thread is drawn again. */
const REACH = 1000;
/** How long nobody has scrolled, and nothing has come, before what nobody asked for is read. */
const QUIET = "300 millis";
/** For so long what is opened together is gathered, as by a link that unfolds several rows. */
const TOGETHER = "5 millis";
/** Without an answer it is asked for again: the row of what was opened stays as it is until then. */
const PAUSE = "1 second";

interface Rest {
  /** Reads the rest of an item now. */
  readonly want: (position: number) => void;
  /** Where somebody is by now. */
  readonly moveTo: (position: () => number) => void;
  /** Goes on for as long as somebody has the thread open. */
  readonly run: Effect.Effect<never>;
}

const briefIn = ({ turns }: ThreadView): ReadonlyArray<number> =>
  turns.flatMap(({ items }) => items.flatMap(({ position, isBrief }) => (isBrief === true ? [position] : [])));

/** Those of the threads that are open. */
const open = new Map<Thread.ThreadId, Set<Rest>>();

/** Lets `wantRest` find it for as long as the thread is open. */
export const openRest = (threadId: Thread.ThreadId, rest: Rest): (() => void) => {
  const all = open.get(threadId) ?? new Set();
  open.set(threadId, all.add(rest));
  return () => {
    all.delete(rest);
    if (all.size === 0) {
      open.delete(threadId);
    }
  };
};

/** Reads the rest of an item of an open thread now, which then has it. */
export const wantRest = (threadId: Thread.ThreadId, position: number): void => {
  for (const rest of open.get(threadId) ?? []) {
    rest.want(position);
  }
};

/** Before anybody has scrolled. */
const atEnd = () => Infinity;

export function makeRest<E>(
  view: Pick<StoreApi<ThreadView>, "getState" | "setState" | "subscribe">,
  read: (positions: ReadonlyArray<number>) => Effect.Effect<ReadonlyArray<Thread.ItemHead>, E>,
): Rest {
  const wanted = new Set<number>();
  /** What the server has nothing of, as another version of the thread is shown there by now. */
  const gone = new Set<number>();
  /** Open while there may be something to do that nobody waits for. */
  const more = Latch.makeUnsafe();
  /** Open while somebody waits. */
  const now = Latch.makeUnsafe();
  let near = atEnd;
  /** How often somebody has scrolled, or something has come. */
  let stirs = 0;

  /** Those to read next, by who waits for them, or else by how near they are. */
  const next = (): ReadonlyArray<number> => {
    const brief = briefIn(view.getState()).filter((position) => !gone.has(position));
    const asked = brief.filter((position) => wanted.has(position));
    if (asked.length > 0) {
      return asked.slice(0, MOST);
    }
    // What is not stored yet has no place, and is behind all that is.
    const from = Math.min(near(), view.getState().turns.at(-1)?.items.at(-1)?.position ?? 0);
    const distance = (position: number) => Math.abs(position - from);
    return brief
      .filter((position) => distance(position) <= REACH)
      .toSorted((one, other) => distance(one) - distance(other))
      .slice(0, MOST);
  };

  const quiet = Effect.gen(function* () {
    let before = -1;
    while (before !== stirs) {
      before = stirs;
      yield* Effect.sleep(QUIET);
    }
  });

  const step = Effect.gen(function* () {
    yield* more.await;
    yield* Effect.raceFirst(Effect.andThen(now.await, Effect.sleep(TOGETHER)), quiet);
    now.closeUnsafe();
    const positions = next();
    if (positions.length === 0) {
      more.closeUnsafe();
      return;
    }
    const heads = yield* read(positions);
    view.setState((known) => withHeads(known, heads), true);
    const found = new Set(heads.map(({ position }) => position));
    for (const position of positions) {
      wanted.delete(position);
      if (!found.has(position)) {
        gone.add(position);
      }
    }
    if (wanted.size > 0) {
      now.openUnsafe();
    }
  });

  return {
    want: (position) => {
      wanted.add(position);
      more.openUnsafe();
      now.openUnsafe();
    },
    moveTo: (position) => {
      near = position;
      stirs += 1;
      more.openUnsafe();
    },
    run: Effect.gen(function* () {
      const stop = view.subscribe((is, was) => {
        if (is.turns !== was.turns) {
          stirs += 1;
          more.openUnsafe();
        }
      });
      yield* Effect.addFinalizer(() => Effect.sync(stop));
      more.openUnsafe();
      return yield* step.pipe(
        // BOUNDARY: The caller supplies the error type; every failed background read leaves its positions pending for retry.
        Effect.catch(() => Effect.sleep(PAUSE)),
        Effect.forever,
      );
    }).pipe(Effect.scoped),
  };
}
