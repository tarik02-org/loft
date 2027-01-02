import { asked, orDieAway } from "@loft/database/Store";
import type { TerminalId } from "@loft/domain/Terminal";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";

import { Changes } from "../changes/Changes.ts";
import { Stopping } from "../site/Stopping.ts";
import type { TerminalHolds } from "./terminalHolds.ts";
import { TerminalStore } from "./TerminalStore.ts";

/** Often enough for a hold not to run out, and for what a server leaves that is gone without a word. */
const LOOK_AGAIN = Duration.seconds(3);
/** For so long the server that follows a terminal is given to let it go, before it is asked again. */
const ASK_AGAIN = Duration.seconds(1);

/**
 * Has each terminal that runs followed by one server: those that nobody follows by this one, and none that another server
 * wants or has by now. Terminals of the server before are followed once this returns.
 */
export const makeTerminalOwnership = Effect.fn("makeTerminalOwnership")(function* (
  holds: TerminalHolds,
  {
    follow,
    unfollow,
  }: {
    /** Follows it in the background, unless another server does. Returns once it was reached, or could not be. */
    readonly follow: (id: TerminalId) => Effect.Effect<{ readonly reached: Effect.Effect<void> }>;
    /** Lets go of it here, and says so to the others. */
    readonly unfollow: (id: TerminalId) => Effect.Effect<void>;
  },
) {
  const store = yield* TerminalStore;
  const stopping = yield* Stopping;
  const { signal, signals } = yield* Changes;

  // Those that were stopped, and had not been reached when the last server stopped: nobody follows them now.
  yield* orDieAway(asked(store.forgetGiven));
  const followRest = Effect.flatMap(
    asked(store.unfollowed),
    Effect.forEach(({ id }) => follow(id), { discard: true }),
  );
  // Those that ran when the last server stopped.
  yield* orDieAway(followRest);
  // Those that another server let go. One that stops itself takes none.
  const followLeft = Effect.suspend(() => (stopping.isStopping() ? Effect.void : followRest));
  yield* Effect.flatMap(holds.renew, Effect.forEach(unfollow, { discard: true })).pipe(
    Effect.andThen(followLeft),
    Effect.ignore({ log: "Debug", message: "Which terminals to follow is not known for now" }),
    Effect.repeat(Schedule.spaced(LOOK_AGAIN)),
    Effect.delay(LOOK_AGAIN),
    Effect.forkScoped,
  );
  const { next } = yield* signals;
  yield* next.pipe(
    Effect.flatMap((said) => {
      switch (said.kind) {
        case "terminalWanted":
          return unfollow(said.id);
        case "terminalFree":
          return Effect.ignore(followLeft);
        case "free":
        case "retry":
        case "wake":
        case "ordered":
        case "obeyed":
        case "signedOut":
        case "limited":
        case "pluginTurned":
        case "pluginUpdated":
          return Effect.void;
      }
    }),
    Effect.forever,
    Effect.forkScoped,
  );

  return {
    /** Has the server that follows it let it go, and follows it here. It returns too when it does not run any more. */
    takeOver: Effect.fnUntraced(function* (id: TerminalId) {
      // Heard from before it is asked, so that no answer is missed.
      const heard = yield* signals;
      const isFree = Effect.repeat(heard.next, { until: (said) => said.kind === "terminalFree" && said.id === id });
      const take = Effect.gen(function* () {
        if ((yield* orDieAway(asked(store.get(id))))?.state !== "running") {
          return true;
        }
        yield* (yield* follow(id)).reached;
        return holds.isHere(id);
      });
      while (!(yield* take)) {
        yield* signal({ kind: "terminalWanted", id });
        yield* Effect.timeoutOption(isFree, ASK_AGAIN);
      }
    }, Effect.scoped),
  };
});
