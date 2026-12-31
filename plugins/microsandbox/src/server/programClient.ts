import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as RpcClient from "effect/rpc/RpcClient";
import * as Socket from "effect/socket/Socket";

import { ProgramRpcs } from "../ProgramRpcs.ts";
import { layerMessagePack } from "./messagePack.ts";

/** Asks the program that called by this WebSocket, for as long as the scope is open. */
export const makeProgramClient = Effect.fnUntraced(function* (socket: Socket.Socket) {
  const closed = yield* Deferred.make<void>();
  const hooks = { onConnect: Effect.void, onDisconnect: Effect.asVoid(Deferred.succeed(closed, undefined)) };
  // It is the program that calls again, by a connection of its own.
  const protocol = RpcClient.layerProtocolSocket({ retryPolicy: Schedule.recurs(0) }).pipe(
    Layer.provide([
      layerMessagePack,
      Layer.succeed(Socket.Socket, socket),
      Layer.succeed(RpcClient.ConnectionHooks, hooks),
    ]),
  );
  const client = yield* RpcClient.make(ProgramRpcs).pipe(Effect.provideContext(yield* Layer.build(protocol)));
  return {
    client,
    /** Waits until it has hung up, or is silent. */
    closed: Deferred.await(closed),
  };
});
export type ProgramClient = Effect.Success<ReturnType<typeof makeProgramClient>>["client"];
