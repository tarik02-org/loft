import type { RpcClientError } from "effect/rpc/RpcClientError";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import { WINDOW } from "../ProgramRpcs.ts";
import type { MachineProblem, Printed, Received, StreamId } from "../ProgramRpcs.ts";
import type { MachineClient } from "./programClient.ts";

/** The most that goes out as one. What else is said has its turn after each. */
const PIECE = 256 * 1024;
/** What was read is told in parts of this size, and not with each piece. */
const PART = WINDOW / 8;

/**
 * One byte per piece, plus the start and end. A smaller limit could hold up other streams
 * on the program socket, which uses byte credits rather than RPC acknowledgments.
 */
export const AS_IT_COMES = { streamBufferSize: WINDOW + 2 };

/** Reads a stream of bytes, and tells the program how much was read, so that more comes. */
export const reading = <A extends Printed | Received, E, R>(
  client: Pick<MachineClient, "taken">,
  stream: StreamId,
  items: Stream.Stream<A, E, R>,
) =>
  Stream.unwrap(
    Effect.gen(function* () {
      const failed = yield* Deferred.make<never, MachineProblem | RpcClientError>();
      let read = 0;

      const incoming = Stream.interruptWhen(items, Deferred.await(failed));
      return Stream.tap(incoming, (item) => {
        switch (item._tag) {
          case "Started":
          case "Ended":
          case "Connected":
            return Effect.void;
          case "Stdout":
          case "Stderr":
          case "Bytes":
            read += item.bytes.length;
        }
        if (read < PART) {
          return Effect.void;
        }

        const all = read;
        read = 0;

        // The next piece is read meanwhile, or the way there and back would count for each part.
        return client.taken({ stream, bytes: all }).pipe(
          Effect.catchTag(["MachineProblem", "RpcClientError"], (error) => Deferred.fail(failed, error)),
          Effect.forkChild({ startImmediately: true }),
        );
      });
    }),
  );

/**
 * Writes to a stream in order. It returns once the bytes are on their way, and holds back whoever writes more than the
 * window has room for. After one that failed, all fail.
 */
export const makeWriting = Effect.fnUntraced(function* (client: Pick<MachineClient, "send" | "end">, stream: StreamId) {
  const room = yield* Semaphore.make(WINDOW);
  const scope = yield* Effect.scope;
  const lost = yield* Deferred.make<never, MachineProblem | RpcClientError>();
  let first: MachineProblem | RpcClientError | undefined;
  const writable = Effect.suspend(() => (first === undefined ? Effect.void : Effect.fail(first)));

  const remember = Effect.fnUntraced(function* (problem: MachineProblem | RpcClientError) {
    first ??= problem;

    // A program can stop reading stdin and still have output and an exit status to deliver.
    if (problem._tag === "RpcClientError" || problem.reason === "Unavailable") {
      yield* Deferred.fail(lost, problem);
    }
  });

  const send = (bytes: Uint8Array, permits: number) =>
    client
      .send({ stream, bytes })
      .pipe(
        Effect.catchTag(["MachineProblem", "RpcClientError"], remember),
        Effect.ensuring(Semaphore.release(room, permits)),
      );

  return {
    lost: Deferred.await(lost),
    remember,

    write: Effect.fnUntraced(function* (bytes: Uint8Array) {
      for (let at = 0; at < bytes.length; at += PIECE) {
        const piece = bytes.subarray(at, at + PIECE);

        // Tiny writes count for the fiber and the RPC too.
        const permits = Math.max(piece.length, 4096);
        yield* Effect.uninterruptibleMask((restore) =>
          restore(Semaphore.take(room, permits)).pipe(
            Effect.andThen(() => Effect.onError(writable, () => Semaphore.release(room, permits))),
            Effect.andThen(() =>
              Effect.forkIn(Effect.interruptible(send(piece, permits)), scope, { startImmediately: true }),
            ),
          ),
        );
      }
    }),

    /** After all that was written has arrived. */
    end: Semaphore.withPermits(room, WINDOW)(Effect.andThen(writable, () => client.end({ stream }))),
  };
});
