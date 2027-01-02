import type { LoginToFill } from "@loft/plugin/server/Passwords";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";
import * as Schedule from "effect/Schedule";

import type { ApertureProblem } from "../Browser.ts";
import { holdKey } from "./devtools.ts";
import type { SessionRoutes } from "./session.ts";

/** How long the button of a site may take to be pressed. */
const HELD = "5 minutes";

interface KeyHeld {
  readonly routes: SessionRoutes;
  /** The tab, as the DevTools call it. */
  readonly target: string;
  readonly login: Pick<LoginToFill, "passkey" | "keepPasskey">;
}

/** Holds a key for passkeys in tabs, one in each, and keeps what sites change of it. Answers once it is there. */
export const makeHolding = Effect.fn("makeHolding")(function* () {
  const held = yield* FiberMap.make<string>();
  return Effect.fnUntraced(function* (tab: string, { routes, target, login }: KeyHeld) {
    const isThere = yield* Deferred.make<true, ApertureProblem>();
    const holding = Effect.gen(function* () {
      const { changed } = yield* holdKey(routes, target, login.passkey);
      yield* Deferred.succeed(isThere, true);
      yield* changed.pipe(
        Effect.flatMap((passkey) => (passkey === undefined ? Effect.void : login.keepPasskey(passkey))),
        Effect.repeat(Schedule.spaced("1 second")),
        Effect.timeoutOption(HELD),
      );
    });
    yield* FiberMap.run(
      held,
      tab,
      holding.pipe(
        Effect.scoped,
        Effect.catchTag("ApertureProblem", (problem) => Deferred.fail(isThere, problem)),
        Effect.ignore({ log: "Warn", message: "A passkey was not kept as a site has it now" }),
      ),
    );
    return yield* Deferred.await(isThere);
  });
});
