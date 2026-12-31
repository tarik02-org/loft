import * as Effect from "effect/Effect";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import { WINDOW } from "../ProgramRpcs.ts";
import type { MachineProblem, Printed, Received, StreamId } from "../ProgramRpcs.ts";
import type { ProgramClient } from "./programClient.ts";

/** The most that goes out as one. What else is said has its turn after each. */
const PIECE = 256 * 1024;
/** What was read is told in parts of this size, and not with each piece. */
const PART = WINDOW / 8;

/**
 * For `run` and `connect`: how much of a stream may come is counted by `WINDOW`. A smaller limit of pieces would hold up
 * all that comes by the same connection.
 */
export const AS_IT_COMES = { streamBufferSize: Number.POSITIVE_INFINITY };

/** Reads a stream of bytes, and tells the program how much was read, so that more comes. */
export const reading = <A extends Printed | Received, E, R>(
  client: ProgramClient,
  stream: StreamId,
  items: Stream.Stream<A, E, R>,
) => {
  let read = 0;
  return Stream.tap(items, (item) => {
    read += "bytes" in item ? item.bytes.length : 0;
    if (read < PART) {
      return Effect.void;
    }
    const all = read;
    read = 0;
    // The next piece is read meanwhile, or the way there and back would count for each part.
    return Effect.forkChild(client.taken({ stream, bytes: all }), { startImmediately: true });
  });
};

/**
 * Writes to a stream in order. It returns once the bytes are on their way, and holds back whoever writes more than the
 * window has room for. After one that failed, all fail.
 */
export const makeWriting = Effect.fnUntraced(function* (client: ProgramClient, stream: StreamId) {
  const room = yield* Semaphore.make(WINDOW);
  const scope = yield* Effect.scope;
  let failed: Effect.Effect<void, MachineProblem> = Effect.void;
  const send = (bytes: Uint8Array) =>
    client.send({ stream, bytes }).pipe(
      Effect.catchTag("MachineProblem", (problem) =>
        Effect.sync(() => {
          failed = Effect.fail(problem);
        }),
      ),
      Effect.ensuring(Semaphore.release(room, bytes.length)),
    );
  return {
    write: Effect.fnUntraced(function* (bytes: Uint8Array) {
      for (let at = 0; at < bytes.length; at += PIECE) {
        const piece = bytes.subarray(at, at + PIECE);
        yield* Semaphore.take(room, piece.length);
        yield* failed;
        yield* Effect.forkIn(send(piece), scope, { startImmediately: true });
      }
    }),
    /** After all that was written has arrived. */
    end: Semaphore.withPermits(room, WINDOW)(Effect.suspend(() => Effect.andThen(failed, client.end({ stream })))),
  };
});
