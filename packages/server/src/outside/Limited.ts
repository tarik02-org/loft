import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as ErrorReporter from "effect/ErrorReporter";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as RpcMiddleware from "effect/rpc/RpcMiddleware";

import { Caller, outsiderOf } from "../auth/Auth.ts";
import type { Outsider } from "../auth/Auth.ts";
import { NOT_ALLOWED } from "../rpc/serveRpcs.ts";
import { openAs } from "./openRequests.ts";
import { Outside } from "./Outside.ts";

/** The access that a request is from. */
export class Asking extends Context.Service<Asking, Outsider>()("@loft/server/outside/Asking") {}

/** What is open to none is unknown to all of them. */
class NotAllowed extends Schema.TaggedError<NotAllowed>()("NotAllowed", {}) {
  override readonly message = NOT_ALLOWED;
  /** Nothing broke, so the log need not have it. */
  override readonly [ErrorReporter.ignore] = true;
}

/** Stands before every request of an access with limits, and refuses those that none of its levels goes as far as. */
export class Limited extends RpcMiddleware.Service<Limited, { provides: Asking }>()("@loft/server/outside/Limited") {}

export const LimitedLive = Layer.effect(
  Limited,
  Effect.map(
    Outside,
    (outside) =>
      (handler, { rpc }) =>
        Effect.gen(function* () {
          const caller = Option.getOrUndefined(yield* Effect.serviceOption(Caller));
          const who = outsiderOf(caller?.identity);
          const open = openAs(rpc);
          const isOpen = who !== undefined && (open === "read" || (open === "act" && (yield* outside.mayAct(who))));
          return yield* isOpen ? Effect.provideService(handler, Asking, who) : Effect.die(new NotAllowed());
        }),
  ),
);
