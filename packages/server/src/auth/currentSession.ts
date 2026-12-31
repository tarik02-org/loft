import * as Effect from "effect/Effect";

import { Caller } from "./Auth.ts";

/** The guard lets nobody else to routes that ask for it. */
export const currentSession = Effect.flatMap(Caller, ({ identity }) =>
  identity?._tag === "Session" ? Effect.succeed(identity.id) : Effect.die(new Error("The route needs a session")),
);
