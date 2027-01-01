import { Sessions } from "@aperture-browser/control-api/client";
import { ask } from "@loft/database/Store";
import { throughOutages } from "@loft/database/statements";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";

import type { BrowserId, ServerId } from "../Browser.ts";
import { BrowserStore } from "./BrowserStore.ts";
import { Servers } from "./Servers.ts";
import { isMissing } from "./sessionStates.ts";

/** How often sessions are deleted whose project is gone. */
const SWEEP = Duration.seconds(5);
/** After so long without its session, a browser was being made by a server that ended. */
const UNMADE = Duration.minutes(3);
/** Marks sessions that Loft makes at Aperture, with the ID they have here. */
export const TAG = "loft";

/** Lets go of browsers with their sessions, also of those that nobody asked to be deleted, for as long as the scope is there. */
export const makeLeftovers = Effect.gen(function* () {
  const store = yield* BrowserStore;
  const servers = yield* Servers;

  const deleteSession = (serverId: ServerId, sessionId: string) =>
    servers
      .ask(serverId, () => Sessions.delete({ params: { id: sessionId } }))
      .pipe(Effect.catchTag("ApertureProblem", (problem) => (isMissing(problem) ? Effect.void : Effect.fail(problem))));
  const forget = (id: BrowserId) => ask(store.forget(id));

  /** Deletes the sessions of projects that are gone, and those that were made while the server stopped. */
  const sweep = Effect.gen(function* () {
    const leftovers = yield* ask(store.leftovers(UNMADE));
    yield* Effect.forEach(
      leftovers,
      Effect.fnUntraced(
        function* ({ id, serverId, sessionId, goes }) {
          if (sessionId === null) {
            const lost = yield* servers.ask(serverId, () => Sessions.list.all({ query: { tag: `${TAG}=${id}` } }));
            yield* Effect.forEach(lost, (session) => deleteSession(serverId, session.id), { discard: true });
          } else if (goes) {
            yield* deleteSession(serverId, sessionId);
          }
          yield* forget(id);
        },
        (effect, { id }) =>
          Effect.catchTag(effect, "ApertureProblem", (error) =>
            Effect.logWarning("A session at Aperture was not deleted, and is tried again", { browser: id, error }),
          ),
      ),
      { discard: true },
    );
  });
  yield* throughOutages(sweep).pipe(
    Effect.catchDefect((defect) => Effect.logError("Sessions at Aperture were not looked at", { defect })),
    Effect.repeat(Schedule.spaced(SWEEP)),
    Effect.forkScoped,
  );

  return { deleteSession, forget };
});
