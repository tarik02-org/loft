import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Latch from "effect/Latch";
import * as Layer from "effect/Layer";

/** Whether this server was told to stop. It goes on for a while then, and begins nothing that it would not end. */
export class Stopping extends Context.Service<
  Stopping,
  {
    readonly isStopping: () => boolean;
    readonly begin: Effect.Effect<void>;
    /** The same where another server is there already, which answers at the same address. */
    readonly giveOver: Effect.Effect<void>;
    /** Whether that is so. */
    readonly isReplaced: () => boolean;
    /** Waits until that. */
    readonly begun: Effect.Effect<void>;
    /** Whether pages are to go to another server now, which goes on for longer than this one. */
    readonly lead: (isAway: boolean) => Effect.Effect<void>;
    readonly leadsAway: () => boolean;
    /** Waits until they are. */
    readonly ledAway: Effect.Effect<void>;
    /** Has the end wait for something, until what this answers is called. It does not answer once it is too late for that. */
    readonly hold: Effect.Effect<() => void>;
    /** Waits until nothing holds the end up. From then on nothing does any more. */
    readonly free: Effect.Effect<void>;
  }
>()("@loft/server/site/Stopping") {}

const makeStopping = () => {
  /** Whoever waited until nothing holds it up may be closing all already. */
  let isTooLate = false;
  let isReplaced = false;
  const holds = new Set<symbol>();
  const free = Latch.makeUnsafe(true);
  const begun = Latch.makeUnsafe(false);
  const away = Latch.makeUnsafe(false);
  return Stopping.of({
    isStopping: () => begun.isOpen(),
    begin: Effect.suspend(() => {
      isReplaced = false;
      return Effect.asVoid(begun.open);
    }),
    giveOver: Effect.suspend(() => {
      isReplaced = true;
      return Effect.asVoid(begun.open);
    }),
    isReplaced: () => isReplaced,
    begun: begun.await,
    lead: (isAway) => Effect.asVoid(isAway ? away.open : away.close),
    leadsAway: () => away.isOpen(),
    ledAway: away.await,
    hold: Effect.suspend(() => {
      if (isTooLate) {
        return Effect.never;
      }
      const own = Symbol("hold");
      holds.add(own);
      free.closeUnsafe();
      return Effect.succeed(() => {
        holds.delete(own);
        if (holds.size === 0) {
          free.openUnsafe();
        }
      });
    }),
    free: Effect.gen(function* () {
      // Another one may begin between the last end and this fiber's turn.
      while (holds.size > 0) {
        yield* free.await;
      }
      isTooLate = true;
    }),
  });
};

export const StoppingLive = Layer.sync(Stopping, makeStopping);
