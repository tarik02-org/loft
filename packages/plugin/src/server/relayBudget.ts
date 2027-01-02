import * as Arr from "effect/Array";
import type * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Queue from "effect/Queue";

const capacity = (limit: number) => {
  let free = limit;

  return (size: number) => {
    if (!Number.isSafeInteger(size) || size < 0 || size > free) {
      return undefined;
    }
    free -= size;
    let held = size;
    return () => {
      free += held;
      held = 0;
    };
  };
};

export const makeRelayBudget = ({ channels, bytes }: { readonly channels: number; readonly bytes: number }) => ({
  channel: capacity(channels),
  reserve: capacity(bytes),
});

export const RelayBudget = Context.Reference<ReturnType<typeof makeRelayBudget>>("@loft/plugin/server/RelayBudget", {
  defaultValue: () => makeRelayBudget({ channels: 256, bytes: 128 * 1024 * 1024 }),
});

export const relayFrameBytes = (frame: Uint8Array | string) =>
  Predicate.isString(frame) ? frame.length * 2 : frame.byteLength;

type Release = () => void;

export const makeRelayQueue = Effect.fnUntraced(function* <A extends Uint8Array | string>(limit: number) {
  const budget = yield* RelayBudget;
  const queue = yield* Queue.bounded<{ frame: A; release: Release }, Cause.Done>(limit);
  const held = new Set<Release>();

  const release = (ticket: Release) => {
    held.delete(ticket);
    ticket();
  };

  const shutdown = Effect.sync(() => {
    Queue.shutdownUnsafe(queue);
    for (const ticket of held) {
      ticket();
    }
    held.clear();
  });
  yield* Effect.addFinalizer(() => shutdown);

  const offerUnsafe = (frame: A) => {
    const ticket = budget.reserve(relayFrameBytes(frame));
    if (!ticket) {
      return false;
    }
    held.add(ticket);
    if (Queue.offerUnsafe(queue, { frame, release: ticket })) {
      return true;
    }
    release(ticket);
    return false;
  };

  const offer = (frame: A) =>
    Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const ticket = budget.reserve(relayFrameBytes(frame));
        if (!ticket) {
          return false;
        }
        held.add(ticket);
        return yield* restore(Queue.offer(queue, { frame, release: ticket })).pipe(
          Effect.onExit((exit) =>
            Effect.sync(() => {
              if (exit._tag === "Failure" || !exit.value) {
                release(ticket);
              }
            }),
          ),
        );
      }),
    );

  const takeAll = Effect.map(Queue.takeAll(queue), (items) =>
    Arr.map(items, (item) => {
      release(item.release);
      return item.frame;
    }),
  );

  // A serial consumer accepts the last batch by asking for the next one.
  let pending: ReadonlyArray<Release> = [];
  const pull = Effect.suspend(() => {
    for (const ticket of pending) {
      release(ticket);
    }
    pending = [];
    return Effect.map(Queue.takeAll(queue), (items) => {
      pending = items.map((item) => item.release);
      return Arr.map(items, (item) => item.frame);
    });
  });

  return { offer, offerUnsafe, takeAll, pull, shutdown, end: Effect.asVoid(Queue.end(queue)) };
});
