import { fromPieces } from "@loft/domain/LivePiece";
import type * as Thread from "@loft/domain/Thread";
import { byItself } from "@loft/utils/byItself";
import { onEnded } from "@loft/utils/ending";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { useRef } from "react";
import { createStore, useStore } from "zustand";
import type { StoreApi } from "zustand";

import { forgetParts, keepSaid } from "#/thread/longParts.ts";
import { isAwayNow } from "#/connection/connection.ts";
import { keepLast } from "#/connection/lastRead.ts";
import { here } from "#/connection/place.ts";
import { following, isLost, loft } from "#/connection/rpc.ts";
import { isResting } from "#/connection/sight.ts";
import { showAsked } from "#/queries/lastLists.ts";
import { readRequests } from "#/queries/requests.ts";
import { knownNow } from "#/queries/together.ts";
import { log, measure } from "#/telemetry/log.ts";
import { dropThread, keptThread, noteOpened } from "#/thread/keptThread.ts";
import { makeRest, openRest } from "#/thread/rest.ts";
import { advance, cursorOf, EMPTY, gapAt, withoutRetry, withWindow } from "#/thread/threadView.ts";
import type { Gap, ThreadView } from "#/thread/threadView.ts";

/** A thread as it happens, for as long as somebody has it open. */
export interface OpenThread {
  readonly threadId: Thread.ThreadId;
  readonly view: Pick<StoreApi<ThreadView>, "getState" | "getInitialState" | "subscribe">;
  /** Reads what is in a gap at one of its edges, or around a position in it, unless something is read already. */
  readonly fill: (gap: Gap, at: "beginning" | "end" | number) => void;
  /** Reads what is around a position, unless that is here. */
  readonly goTo: (position: number) => void;
  /** Says where somebody is by now: what is near is read first. */
  readonly moveTo: (position: () => number) => void;
  /** Says where somebody reads it, or nothing for who is at its end: they see the same once it begins anew. */
  readonly stayAt: (position: number | undefined) => void;
  /** Calls it once that place is not in the thread any more, until what it answers is called. */
  readonly onPlaceGone: (go: () => void) => () => void;
  /** Hears of it for as long as the scope is there. For several who want that, the server is asked once. */
  readonly follow: Effect.Effect<void, never, Scope.Scope>;
  /** Whether all that was there when it was opened is here and was seen, so that what comes is new. */
  readonly isUpToDate: () => boolean;
}

const MISSED: ThreadView = { ...EMPTY, isMissed: true };
/**
 * So long, in milliseconds, the server may take to say what is new, before what this device has is shown without that. It
 * would be seen for a moment, and then all of it would move.
 */
const LONGEST_WAIT = 400;
/** So long after that, in milliseconds, what comes was there before too: some of it is asked for beside the thread. */
const OPENING = 400;
/** Between two tries to read what is around somebody. */
const PAUSE = "1 second";
/** Begins within the call, as whatever follows a press does. */
const AT_ONCE = { startImmediately: true } as const;

/** Positions go over all versions of a thread, so one further up by its number may be of another version. */
const isIn = (turns: ReadonlyArray<Thread.Turn>, at: number): boolean =>
  turns.some(({ items }) => items.some(({ position }) => position === at));

interface ThreadOptions {
  readonly threadId: Thread.ThreadId;
  readonly from: number | undefined;
  /** For what goes on to its end, whether somebody follows the thread by then or not. */
  readonly run: (effect: Effect.Effect<unknown>) => unknown;
  /** The server has no more of it. */
  readonly onGone: () => void;
}

/** What there is to know of one thread. It begins with the last turns, or further up with what somebody was reading. */
export function makeThread({ threadId, from, run, onGone }: ThreadOptions) {
  const view = createStore(() => EMPTY);
  const kept = keptThread(threadId);
  /** Keeps it as it is by then. What is just being said comes again. */
  const keep = () => {
    keepLast(`thread/${threadId}`, () => kept.write(view.getState(), isLive ? inLists()?.updatedAt : seenAt));
  };
  const rest = makeRest(view, (positions) =>
    Effect.tap(loft["threads.heads"]({ threadId, positions }), () => Effect.sync(keep)),
  );

  /** Where somebody wants to go while something else is read. */
  let wanted: number | undefined;
  let isReading = false;
  let readAt = from;
  const placeGone = new Set<() => void>();
  /** Since when all is here that the server had. */
  let upToDateAt: number | undefined;
  /** What this device has, where more has happened since: it is shown only if the server takes long to say what. */
  let older: ThreadView | undefined;
  const lastKnown = () => older ?? view.getState();
  const inLists = () => knownNow().threads.find(({ id }) => id === threadId);
  let isLive = false;
  /** When something had last happened in what is here, as the lists say it. */
  let seenAt: number | undefined;
  const isPassed = () => {
    const now = inLists();
    return !isLive && now !== undefined && (now.state === "running" || now.updatedAt !== seenAt);
  };
  const fill: OpenThread["fill"] = (gap, at) => {
    // Nobody knows where the thread ends before it was read for the first time.
    if (isReading || gap.upTo === Infinity) {
      return;
    }
    isReading = true;
    const ofDevice = at === "end" ? kept.before(gap.upTo) : Effect.undefined;
    const where = at === "end" ? { before: gap.upTo + 1 } : at === "beginning" ? { after: gap.after } : { around: at };
    run(
      ofDevice.pipe(
        Effect.filterOrElse(
          (window) => window !== undefined,
          () => loft["threads.window"]({ threadId, ...where }),
        ),
        Effect.tap((window) =>
          Effect.sync(() => {
            view.setState((known) => withWindow(known, gap, window), true);
            keep();
          }),
        ),
        // Without a connection it is asked for again when that is back, or by who scrolls on.
        Effect.ignore,
        Effect.ensuring(
          Effect.sync(() => {
            isReading = false;
            const next = wanted;
            wanted = undefined;
            if (next !== undefined) {
              goTo(next);
            }
          }),
        ),
      ),
    );
  };
  const goTo = (position: number) => {
    const gap = gapAt(view.getState(), position);
    if (gap === undefined) {
      return;
    }
    if (isReading || gap.upTo === Infinity) {
      wanted = position;
    } else {
      fill(gap, position);
    }
  };

  /** What this device has, with what was asked in it: a card that comes later would move all of it. */
  const ofDevice = Effect.map(
    Effect.all([kept.begin(from), showAsked(threadId)], { concurrency: "unbounded" }),
    ([last]) => last,
  );
  /** Unless something is there already. */
  const beginWith = (last: ThreadView | undefined): boolean => {
    if (last !== undefined && lastKnown().branchId === undefined) {
      seenAt = kept.at();
      if (isPassed() && !isAwayNow()) {
        older = last;
      } else {
        view.setState(last, true);
      }
    }
    return lastKnown().branchId !== undefined;
  };
  const showOlder = () => {
    if (older !== undefined) {
      const last = older;
      older = undefined;
      view.setState(last, true);
    }
  };

  /** Somebody may come back to it, and what was said meanwhile is not new. */
  const leave = () => {
    upToDateAt = undefined;
    if (isLive) {
      seenAt = inLists()?.updatedAt;
      isLive = false;
    }
  };

  /** Hears of it, once for all who follow it. */
  const live = Effect.gen(function* () {
    const { onceDrawn } = yield* here;
    const scope = yield* Effect.scope;
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        forgetParts(threadId);
        leave();
      }),
    );
    yield* Effect.forkScoped(byItself(Effect.andThen(Effect.sleep(LONGEST_WAIT), Effect.sync(showOlder))), AT_ONCE);
    run(noteOpened(threadId));
    yield* Effect.forkScoped(byItself(rest.run), AT_ONCE);
    yield* Effect.acquireRelease(
      Effect.sync(() => openRest(threadId, rest)),
      (close) => Effect.sync(close),
    );
    const askedAt = performance.now();
    /** What was last being said: the server takes it away before it tells of the item. */
    let seen: Thread.AssistantItem | null = null;
    /** What has come and is not shown. All that there is at first is told one after another, and what is live last. */
    let untold: ReadonlyArray<Thread.ThreadEvent> = [];
    let isWhole = false;
    const ask = () => {
      seen = null;
      untold = [];
      isWhole = false;
      if (isResting()) {
        leave();
        if (view.getState().branchId !== undefined) {
          view.setState({ isKept: true });
        }
      }
      return loft["threads.events"]({ threadId, after: cursorOf(lastKnown()), mayBeginAnew: true });
    };
    /** What is around the place where somebody is: the thread is shown once that is here too, or it would jump there. */
    let place: { readonly at: number; readonly window: Thread.Window } | undefined;
    let isPlaced = from === undefined || lastKnown().branchId !== undefined;
    /** Whether what was asked in it is here too, or takes long: its cards are to come with the rest. */
    let isAskedKnown = false;
    const heard = (known: ThreadView, event: Thread.ThreadEvent): ThreadView => {
      const next = advance(known, event);
      const gap = place === undefined ? undefined : gapAt(next, place.at);
      const placed = place === undefined || gap === undefined ? next : withWindow(next, gap, place.window);
      place = event._tag === "Turns" ? undefined : place;
      return placed;
    };
    const tell = () => {
      if (!isPlaced || !isAskedKnown || !isWhole || untold.length === 0) {
        return;
      }
      const events = untold;
      untold = [];
      const isNews = events.some(({ _tag }) => _tag === "Turns");
      for (const event of events) {
        if (event._tag === "Live") {
          seen = event.live.partial ?? seen;
        }
        if (event._tag === "Turns" && seen !== null) {
          const answer = event.turns.flatMap(({ items }) => items).find(({ content }) => content._tag === "Assistant");
          if (answer !== undefined) {
            keepSaid(threadId, answer, seen);
            seen = null;
          }
        }
      }
      if (isNews && view.getState().branchId === undefined) {
        onceDrawn(() => {
          measure("openThread", performance.now() - askedAt);
        });
      }
      const anew = events.find((event) => event._tag === "Turns" && event.isAnew === true);
      const isGone = anew?._tag === "Turns" && place === undefined && readAt !== undefined && !isIn(anew.turns, readAt);
      if (anew !== undefined) {
        kept.letGo();
      }
      const known = lastKnown();
      older = undefined;
      isLive = true;
      upToDateAt ??= performance.now();
      view.setState(events.reduce(heard, known), true);
      if (isGone) {
        placeGone.forEach((go) => {
          go();
        });
      }
      if (events.some(({ _tag }) => _tag !== "Live")) {
        keep();
      }
      if (isNews && wanted !== undefined) {
        const next = wanted;
        wanted = undefined;
        goTo(next);
      }
    };
    yield* Effect.forkScoped(
      readRequests(threadId).pipe(
        Effect.timeoutOption(LONGEST_WAIT),
        onEnded(() => {
          isAskedKnown = true;
          tell();
        }),
        byItself,
      ),
      AT_ONCE,
    );
    const findPlace = (position: number) =>
      loft["threads.window"]({ threadId, around: position }).pipe(
        Effect.map((window) => {
          place = { at: position, window };
        }),
        Effect.ignore,
        onEnded(() => {
          isPlaced = true;
          tell();
        }),
      );
    /**
     * Reads what is around the place where somebody is by then, for a thread that begins anew with these turns. What they
     * read stays until that is here. Nothing for who is at the end, or reads what the thread does not show any more.
     */
    const findReader = Effect.fnUntraced(function* (last: ReadonlyArray<Thread.Turn>) {
      for (let at = readAt; at !== undefined && !isIn(last, at); at = readAt) {
        const window = yield* loft["threads.window"]({ threadId, around: at }).pipe(
          Effect.retry({ while: isLost, schedule: Schedule.spaced(PAUSE) }),
          Effect.orElseSucceed(() => undefined),
        );
        const found = window !== undefined && isIn(window.turns, at) ? { at, window } : undefined;
        if (readAt === at || found === undefined) {
          return found;
        }
      }
      return undefined;
    });
    /** It is at once as it was last read here, and the server is asked for what is new since. */
    const beginHere = Effect.flatMap(ofDevice, (last) => {
      if (lastKnown().branchId !== undefined) {
        return Effect.void;
      }
      if (beginWith(last)) {
        isPlaced = true;
        return Effect.void;
      }
      if (isAwayNow()) {
        view.setState(MISSED, true);
      }
      return isPlaced || from === undefined ? Effect.void : Effect.forkIn(byItself(findPlace(from)), scope, AT_ONCE);
    });
    const events = following(
      () =>
        (lastKnown().branchId === undefined ? Stream.unwrap(Effect.map(beginHere, ask)) : ask()).pipe(
          Stream.tapError((error) =>
            // Nothing more comes to this one, also once its project is restored.
            error._tag === "NotFound" ? Effect.map(dropThread(threadId), onGone) : Effect.void,
          ),
          fromPieces,
          Stream.ensuring(
            Effect.sync(() => {
              isWhole = false;
              const { live: current } = view.getState();
              if (current.retry !== undefined) {
                view.setState({ live: withoutRetry(current) });
              }
            }),
          ),
          // Something is broken then, and `following` asks anew: the server begins with all of it.
          Stream.catchTag("PieceMissed", (missed) => {
            log.warn("A piece of an answer did not come");
            return Stream.die(missed);
          }),
        ),
      Effect.fnUntraced(function* (event) {
        if (event._tag === "Turns" && event.isAnew === true) {
          place = yield* findReader(event.turns);
        }
        untold = [...untold, event];
        isWhole ||= event._tag === "Live";
        tell();
      }),
    );
    yield* Effect.forkScoped(byItself(events), AT_ONCE);
  });

  return {
    threadId,
    view,
    fill,
    goTo,
    moveTo: rest.moveTo,
    stayAt: (position: number | undefined) => {
      readAt = position;
    },
    onPlaceGone: (go: () => void) => {
      placeGone.add(go);
      return () => {
        placeGone.delete(go);
      };
    },
    isUpToDate: () => upToDateAt !== undefined && performance.now() - upToDateAt > OPENING,
    live,
    /** All that is known of it, also where that is not shown yet. */
    lastKnown,
    /** Whether it can be shown: nothing has happened since, as far as this device knows, or nothing can be heard of that. */
    isReady: () => {
      const { branchId, isMissed } = view.getState();
      return isMissed === true || (branchId !== undefined && !isPassed());
    },
    /** Begins with what this device has, and asks nobody. Answers whether that is all that there is, as far as it knows. */
    begin: Effect.suspend(() =>
      lastKnown().branchId === undefined ? Effect.map(ofDevice, beginWith) : Effect.succeed(true),
    ).pipe(Effect.map((isThere) => isThere && !isPassed())),
  };
}

/**
 * A part of what is known of a thread: only another one of it is drawn again. One that is made anew each time it is
 * picked needs `isSame`, and stays the first one for as long as that holds.
 */
export function useThreadView<Value>(
  { view }: OpenThread,
  pick: (view: ThreadView) => Value,
  isSame: (before: Value, now: Value) => boolean = Object.is,
): Value {
  const last = useRef<{ readonly value: Value }>(undefined);
  return useStore(view, (now) => {
    const value = pick(now);
    if (last.current === undefined || !isSame(last.current.value, value)) {
      last.current = { value };
    }
    return last.current.value;
  });
}
