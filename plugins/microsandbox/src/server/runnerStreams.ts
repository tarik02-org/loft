import { makeRelaySessions, makeRelayQueue, type ProgramCall, relayFrameBytes } from "@loft/plugin/server/Programs";
import * as Deferred from "effect/Deferred";
import * as Predicate from "effect/Predicate";
import * as Socket from "effect/socket/Socket";
import * as Effect from "effect/Effect";
import type { RpcClientError } from "effect/rpc/RpcClientError";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { MachineProblem, Printed, Received, type StreamId } from "../ProgramRpcs.ts";
import type { Servers } from "./Servers.ts";
import type { MachineClient } from "./programClient.ts";

export const Batch = Schema.NullOr(Schema.Array(Schema.Union([Printed, Received])));

// These causes are local; none are fields in the RPC schemas.
export class Disconnected extends MachineProblem {
  override cause: RpcClientError | undefined = undefined;

  static lost(cause?: RpcClientError) {
    const problem = new Disconnected({ reason: "Unavailable", detail: "The sandbox server is not connected" });
    problem.cause = cause;
    return problem;
  }
}

const outputBytes = (item: Printed | Received) =>
  item._tag === "Stdout" || item._tag === "Stderr" || item._tag === "Bytes" ? relayFrameBytes(item.bytes) : 0;

type Sessions = ReturnType<typeof makeRelaySessions<StreamId, Printed | Received, Uint8Array | null, MachineProblem>>;
export const makeSessions: Sessions = makeRelaySessions<
  StreamId,
  Printed | Received,
  Uint8Array | null,
  MachineProblem
>(Disconnected.lost(), {
  output: outputBytes,
  input: (bytes) => (bytes === null ? 0 : relayFrameBytes(bytes)),
});

export const machineEndpoint = (
  client: Pick<MachineClient, "send" | "taken" | "end">,
  stream: StreamId,
  output: Stream.Stream<Printed | Received, MachineProblem | RpcClientError>,
) =>
  Effect.succeed({
    // Credits stay on this side of the relay. The next pull acknowledges the outstanding batch.
    output: output.pipe(
      Stream.mapArrayEffect((batch) => {
        const bytes = batch.reduce((sum, item) => sum + outputBytes(item), 0);
        return bytes === 0 ? Effect.succeed(batch) : Effect.as(client.taken({ stream, bytes }), batch);
      }),
      Stream.catchTag("RpcClientError", (cause) => Stream.fail(Disconnected.lost(cause))),
    ),
    send: (bytes: Uint8Array | null) =>
      (bytes === null ? client.end({ stream }) : client.send({ stream, bytes })).pipe(
        Effect.catchTag("RpcClientError", (cause) => Effect.fail(Disconnected.lost(cause))),
      ),
  });

export const hearEndpoint = Effect.fnUntraced(function* (
  hear: Servers["Service"]["hear"],
  call: Pick<ProgramCall, "origin" | "pin">,
) {
  const incoming = yield* makeRelayQueue<Uint8Array>(16);
  const outgoing = yield* makeRelayQueue<Uint8Array>(16);
  const ending = yield* Deferred.make<void>();

  const send = (frame: Uint8Array | string | Socket.CloseEvent) => {
    if (Socket.isCloseEvent(frame)) {
      return outgoing.end;
    }

    const bytes = Predicate.isString(frame) ? new TextEncoder().encode(frame) : frame;
    return outgoing.offer(bytes).pipe(
      Effect.flatMap((sent) =>
        sent
          ? Effect.void
          : Effect.fail(
              new Socket.SocketError({
                reason: new Socket.SocketWriteError({ cause: Disconnected.lost() }),
              }),
            ),
      ),
    );
  };

  const socket = Socket.make({
    reader: Effect.succeed({
      pull: incoming.takeAll.pipe(
        Effect.catchTag("Done", (cause) =>
          Effect.fail(new Socket.SocketError({ reason: new Socket.SocketReadError({ cause }) })),
        ),
      ),
      upgrade: Socket.SocketUpgradeError.unsupported,
    }),
    writer: Effect.succeed({
      write: send,
      writeAll: (frames) => Effect.forEach(frames, send, { discard: true }),
    }),
  });

  return {
    output: Stream.fromPull(Effect.succeed(outgoing.takeAll)).pipe(
      Stream.interruptWhen(Effect.scoped(hear({ ...call, socket, ending: Deferred.await(ending) }))),
      Stream.map((bytes) => ({ _tag: "Bytes" as const, bytes })),
      Stream.ensuring(Effect.andThen(incoming.shutdown, outgoing.shutdown)),
    ),
    send: (bytes: Uint8Array | null) =>
      bytes === null
        ? Effect.asVoid(Deferred.succeed(ending, undefined))
        : Effect.flatMap(incoming.offer(bytes), (sent) => (sent ? Effect.void : Effect.fail(Disconnected.lost()))),
  };
});
