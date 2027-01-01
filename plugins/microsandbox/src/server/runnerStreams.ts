import { makeRelaySessions } from "@loft/plugin/server/Programs";
import * as Effect from "effect/Effect";
import type { RpcClientError } from "effect/rpc/RpcClientError";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { MachineProblem, Printed, Received, type StreamId } from "../ProgramRpcs.ts";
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

type Sessions = ReturnType<typeof makeRelaySessions<StreamId, Printed | Received, Uint8Array | null, MachineProblem>>;
export const makeSessions: Sessions = makeRelaySessions<
  StreamId,
  Printed | Received,
  Uint8Array | null,
  MachineProblem
>(Disconnected.lost());

export const machineEndpoint = (
  client: Pick<MachineClient, "send" | "taken" | "end">,
  stream: StreamId,
  output: Stream.Stream<Printed | Received, MachineProblem | RpcClientError>,
) =>
  Effect.succeed({
    // Credits stay on this side of the relay. The next pull acknowledges the outstanding batch.
    output: output.pipe(
      Stream.mapArrayEffect((batch) => {
        let bytes = 0;
        for (const item of batch) {
          if (item._tag === "Stdout" || item._tag === "Stderr" || item._tag === "Bytes") {
            bytes += item.bytes.length;
          }
        }
        return bytes === 0 ? Effect.succeed(batch) : Effect.as(client.taken({ stream, bytes }), batch);
      }),
      Stream.catchTag("RpcClientError", (cause) => Stream.fail(Disconnected.lost(cause))),
    ),
    send: (bytes: Uint8Array | null) =>
      (bytes === null ? client.end({ stream }) : client.send({ stream, bytes })).pipe(
        Effect.catchTag("RpcClientError", (cause) => Effect.fail(Disconnected.lost(cause))),
      ),
  });
