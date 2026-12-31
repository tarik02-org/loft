import { SessionNeeded } from "@loft/domain/Secret";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as RpcMiddleware from "effect/rpc/RpcMiddleware";

import { Caller, outsiderOf } from "../auth/Auth.ts";

export const needsSession = Effect.flatMap(Caller, ({ identity }) =>
  identity?._tag === "Session" ? Effect.void : Effect.fail(new SessionNeeded({})),
);

/**
 * Stands before every request over RPC: tells its handler whose it is, and refuses one of nobody, and one of an access
 * with limits, which has requests of its own: `outside/openRequests.ts`. None of those come through to here, so this
 * only counts if a route is ever opened by mistake.
 */
export class SignedIn extends RpcMiddleware.Service<SignedIn, { provides: Caller }>()("@loft/server/http/SignedIn") {}

export const SignedInLive = Layer.succeed(SignedIn, (handler) =>
  Effect.flatMap(Effect.serviceOption(Caller), (caller) =>
    Option.isSome(caller) && caller.value.identity !== undefined && outsiderOf(caller.value.identity) === undefined
      ? Effect.provideService(handler, Caller, caller.value)
      : Effect.die(new Error("A request of nobody, or of an access with limits, came through")),
  ),
);
