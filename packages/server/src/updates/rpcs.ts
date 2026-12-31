import { UpdateRpcs } from "@loft/domain/UpdateRpcs";
import * as Effect from "effect/Effect";

import { needsSession, SignedIn } from "../http/SignedIn.ts";
import { AllUpdates } from "./AllUpdates.ts";
import { OwnBuilds } from "./OwnBuilds.ts";
import { Updates } from "./Updates.ts";

export const updateRpcs = UpdateRpcs.middleware(SignedIn).toLayer(
  Effect.gen(function* () {
    const { state, restart } = yield* Updates;
    const all = yield* AllUpdates;
    const { goBack } = yield* OwnBuilds;
    return UpdateRpcs.of({
      "updates.state": () => state,
      "updates.list": () => all.now,
      "updates.check": () => all.check,
      "updates.start": ({ id, isNow }) => all.start(id, { isNow }),
      "updates.startAll": () => all.startAll,
      "updates.say": ({ kind, mode }) => all.say(kind, mode),
      "updates.restart": ({ server, mode }) => Effect.andThen(needsSession, restart(server, mode)),
      "updates.goBack": () => goBack,
    });
  }),
);
