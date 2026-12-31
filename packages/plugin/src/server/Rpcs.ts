import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Scope from "effect/Scope";
import type * as Rpc from "effect/rpc/Rpc";
import type * as RpcGroup from "effect/rpc/RpcGroup";

import { Self } from "../Self.ts";

/** Answers for plugins. It is no opening, as what a group needs is said by the group. */
export class Rpcs extends Context.Service<
  Rpcs,
  {
    readonly answer: <Group extends Rpc.Any>(
      group: RpcGroup.RpcGroup<Group>,
      by: Self["Service"],
    ) => Effect.Effect<
      void,
      never,
      Scope.Scope | Rpc.ToHandler<Group> | Rpc.Middleware<Group> | Rpc.ServicesServer<Group>
    >;
  }
>()("@loft/plugin/server/Rpcs") {}

/**
 * Answers what the plugin's half in the app asks, over a WebSocket, and scripts by a `POST` each. Whoever asks is signed
 * in, and may do all that a person can.
 */
export const answers = <Group extends Rpc.Any>(group: RpcGroup.RpcGroup<Group>) =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      yield* (yield* Rpcs).answer(group, yield* Self);
    }),
  );
