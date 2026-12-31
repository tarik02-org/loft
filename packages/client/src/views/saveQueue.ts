import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";

/** Saved once nothing has changed for a moment, and now and then while something goes on changing. */
const QUIET = Duration.millis(500);
const LONGEST = Duration.seconds(5);
const AGAIN = Duration.seconds(2);

interface SaveQueueOptions<Item> {
  /** How many go together. */
  readonly most: number;
  /** Answers whether they are to be sent again. With `isLast` the page may be gone before it is answered. */
  readonly send: (items: ReadonlyArray<Item>, isLast: boolean) => Effect.Effect<boolean>;
  /** Told each time that some are not on their way any more, and whether they wait again. */
  readonly onSettled: (isLeft: boolean) => void;
  /** Nothing waits, and nothing is on its way. */
  readonly onIdle: () => void;
}

/** What is to be saved, in the order in which it changed. One may be on its way and wait again, as it has changed since. */
export function makeSaveQueue<Item>({ most, send, onSettled, onIdle }: SaveQueueOptions<Item>) {
  const waiting = new Set<Item>();
  /** How often each is on its way. */
  const onWay = new Map<Item, number>();
  let changes = 0;
  /** Ends the wait until it has been quiet for a moment, while there is one. */
  let endPause: (() => void) | undefined;

  const count = (items: ReadonlyArray<Item>, by: 1 | -1) => {
    for (const item of items) {
      const times = (onWay.get(item) ?? 0) + by;
      if (times === 0) {
        onWay.delete(item);
      } else {
        onWay.set(item, times);
      }
    }
  };
  const quiet = Effect.gen(function* () {
    const started = yield* Clock.currentTimeMillis;
    let before = -1;
    while (before !== changes && (yield* Clock.currentTimeMillis) - started < Duration.toMillis(LONGEST)) {
      before = changes;
      yield* Effect.sleep(QUIET);
    }
  });
  const sendNext = (isLast: boolean) => {
    const items = [...waiting].slice(0, most);
    items.forEach((item) => {
      waiting.delete(item);
    });
    count(items, 1);
    let isLeft = false;
    const sending = send(items, isLast).pipe(
      Effect.tap((isRefused) =>
        Effect.sync(() => {
          isLeft = isRefused;
          if (isLeft) {
            items.forEach((item) => {
              waiting.add(item);
            });
          }
        }),
      ),
      Effect.ensuring(
        Effect.sync(() => {
          count(items, -1);
          onSettled(isLeft);
        }),
      ),
      // It is not on its way any more by then: what is written meanwhile goes by itself.
      Effect.andThen(Effect.suspend(() => (isLeft ? Effect.sleep(AGAIN) : Effect.void))),
    );
    Effect.runCallback(sending, { onExit: goOn });
  };
  /** Sends what waits once it is quiet. */
  function goOn() {
    if (endPause !== undefined) {
      return;
    }
    if (waiting.size === 0) {
      if (onWay.size === 0) {
        onIdle();
      }
      return;
    }
    endPause = Effect.runCallback(quiet, {
      onExit: (exit) => {
        // Who sends all at once does not wait for it.
        if (Exit.isSuccess(exit)) {
          endPause = undefined;
          sendNext(false);
        }
      },
    });
  }

  return {
    goOn,
    add: (item: Item) => {
      changes += 1;
      waiting.add(item);
      goOn();
    },
    waits: (item: Item) => waiting.has(item),
    timesOnWay: (item: Item) => onWay.get(item) ?? 0,
    hasWaiting: () => waiting.size > 0,
    /** Those that wait, and then those that are on their way. */
    all: () => new Set([...waiting, ...onWay.keys()]),
    /** Has those wait again that are on their way, as what is answered then nobody would hear. */
    takeBack: (isMeant: (item: Item) => boolean) => {
      [...onWay.keys()].filter(isMeant).forEach((item) => {
        waiting.add(item);
      });
    },
    /** Sends all that waits, beside what is on its way: the server takes both in turn. */
    sendAll: () => {
      endPause?.();
      endPause = undefined;
      // Counted first, as what cannot be sent is back at once.
      for (let left = Math.ceil(waiting.size / most); left > 0; left -= 1) {
        sendNext(true);
      }
    },
  };
}
