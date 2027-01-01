import type { RpcClientError } from "effect/rpc/RpcClientError";
import type * as Stream from "effect/Stream";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as RpcClient from "effect/rpc/RpcClient";
import * as Socket from "effect/socket/Socket";

import type { MachineProblem } from "../ProgramRpcs.ts";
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

/** Only what a provider can do after the server has signed in. */
export const MachineRpcs = ProgramRpcs.omit(
  "hello",
  "welcome",
  "refuse",
  "nextKey",
  "keyTaken",
  "another",
  "update",
  "leave",
  "limits",
);

type Request = "create" | "wake" | "sleep" | "resize" | "destroy" | "list" | "vitals" | "send" | "end" | "taken";

type Reading = "run" | "connect" | "reach";

export type MachineClient = {
  readonly [Call in Request]: (
    payload: Parameters<ProgramClient[Call]>[0],
  ) => Effect.Effect<Effect.Success<ReturnType<ProgramClient[Call]>>, RpcClientError | MachineProblem>;
} & {
  readonly [Call in Reading]: (
    payload: Parameters<ProgramClient[Call]>[0],
    options: { readonly streamBufferSize: number },
  ) => Stream.Stream<Stream.Success<ReturnType<ProgramClient[Call]>>, RpcClientError | MachineProblem>;
};
