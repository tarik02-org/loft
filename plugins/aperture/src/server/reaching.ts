import { Sessions } from "@aperture-browser/control-api/client";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";

import { ApertureProblem } from "../Browser.ts";
import type { Browser } from "../Browser.ts";
import type { ReachOptions } from "./Browsers.ts";
import { Servers } from "./Servers.ts";
import { stateOf } from "./sessionStates.ts";

/** How long a session may take to start. */
const PATIENCE = Duration.seconds(90);
const LOOK_AGAIN = Duration.millis(500);

/** Finds the way to a browser's session, and has it start if it sleeps. */
export const makeReaching = Effect.fn("makeReaching")(function* () {
  const servers = yield* Servers;

  const reach = Effect.fn("Browsers.reach")(function* (
    { serverId, sessionId }: Pick<Browser, "serverId" | "sessionId">,
    { threadId, resume = false, onResume }: ReachOptions = {},
  ) {
    const params = { id: sessionId };
    let wasAsked = false;
    const look = Effect.gen(function* () {
      const session = yield* servers.ask(serverId, () => Sessions.get({ params }), threadId);
      const state = stateOf(session);
      if (state === "failed" || state === "gone") {
        return yield* new ApertureProblem({
          reason: { _tag: state === "gone" ? "Missing" : "Refused" },
          detail:
            state === "gone"
              ? "Aperture has lost this session. Open another browser."
              : `The session failed${session.failure === null ? "" : `: ${session.failure}`}`,
        });
      }
      if (state === "suspended" && !resume && !wasAsked) {
        return yield* new ApertureProblem({ reason: { _tag: "Suspended" }, detail: "This browser is suspended" });
      }
      if ((state === "suspended" || state === "asleep") && !wasAsked) {
        wasAsked = true;
        yield* servers.ask(serverId, () => Sessions.resume({ params }), threadId);
      }
      return state === "running" ? session.path : null;
    });
    const path = yield* look.pipe(
      Effect.repeat({ until: (found) => found !== null, schedule: Schedule.spaced(LOOK_AGAIN) }),
      Effect.timeoutOrElse({
        duration: PATIENCE,
        orElse: () =>
          Effect.fail(
            new ApertureProblem({ reason: { _tag: "Unavailable" }, detail: "The browser took too long to start" }),
          ),
      }),
    );
    if (onResume !== undefined) {
      yield* Effect.when(
        onResume,
        Effect.sync(() => wasAsked),
      );
    }
    const { address, token } = yield* servers.open(serverId, threadId);
    return { url: `${address}${path ?? ""}`, token };
  });

  const awake = Effect.fn("Browsers.awake")(function* ({ serverId, sessionId }: Browser) {
    const session = yield* servers.ask(serverId, () => Sessions.get({ params: { id: sessionId } }));
    if (stateOf(session) !== "running") {
      return null;
    }
    const { address, token } = yield* servers.open(serverId);
    return { url: `${address}${session.path}`, token };
  });

  return { reach, awake };
});
