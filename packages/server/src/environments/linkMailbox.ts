import { makeRelayQueue } from "@loft/plugin/server/Programs";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Socket from "effect/socket/Socket";
import * as Stream from "effect/Stream";

/** A synchronous producer cannot wait for space. Stop the whole channel rather than drop a frame. */
const producer = Effect.fnUntraced(function* <A, E>(offerUnsafe: (frame: A) => boolean, failure: E) {
  const full = yield* Deferred.make<never, E>();

  return {
    overflow: Deferred.await(full),
    offer: (frame: A) => {
      if (!offerUnsafe(frame)) {
        Deferred.doneUnsafe(full, Effect.fail(failure));
      }
    },
  };
});

export const linkMailbox = Effect.fnUntraced(function* <A, E>(failure: E) {
  const queue = yield* Effect.acquireRelease(Queue.bounded<A>(256), Queue.shutdown);
  return { queue, ...(yield* producer((frame: A) => Queue.offerUnsafe(queue, frame), failure)) };
});

export const relayMailbox = Effect.fnUntraced(function* <A extends string | Uint8Array, E>(failure: E) {
  const queue = yield* makeRelayQueue<A>(256);
  return { pull: queue.pull, takeAll: queue.takeAll, ...(yield* producer(queue.offerUnsafe, failure)) };
});

export const makeRelayWriter = Effect.fn("makeRelayWriter")(function* () {
  const outgoing = yield* makeRelayQueue<string | Uint8Array>(16);
  const send = Effect.fnUntraced(function* (frame: string | Uint8Array) {
    if (!(yield* outgoing.offer(frame))) {
      return yield* new Socket.SocketError({
        reason: new Socket.SocketWriteError({ cause: "Loft Link relay rejected a frame" }),
      });
    }
  });

  const writer: Socket.Writer = {
    write: (frame) => (Socket.isCloseEvent(frame) ? outgoing.end : send(frame)),
    writeAll: (frames) => Effect.forEach(frames, send, { discard: true }),
  };
  return { writer, output: Stream.fromPull(Effect.succeed(outgoing.takeAll)) };
});

export const writeToLink = (write: Effect.Effect<void, Socket.SocketError>) =>
  Effect.timeoutOrElse(write, {
    duration: "15 seconds",
    orElse: () =>
      Effect.fail(
        new Socket.SocketError({ reason: new Socket.SocketWriteError({ cause: "Loft Link write timed out" }) }),
      ),
  });
