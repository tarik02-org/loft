import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Socket from "effect/socket/Socket";

/** A synchronous producer cannot wait for space. Stop the whole channel rather than drop a frame. */
export const linkMailbox = Effect.fnUntraced(function* <A, E>(failure: E) {
  const queue = yield* Effect.acquireRelease(Queue.bounded<A>(256), Queue.shutdown);
  const full = yield* Deferred.make<never, E>();

  return {
    queue,
    overflow: Deferred.await(full),
    offer: (frame: A) => {
      if (!Queue.offerUnsafe(queue, frame)) {
        Deferred.doneUnsafe(full, Effect.fail(failure));
      }
    },
  };
});

export const writeToLink = (write: Effect.Effect<void, Socket.SocketError>) =>
  Effect.timeoutOrElse(write, {
    duration: "15 seconds",
    orElse: () =>
      Effect.fail(
        new Socket.SocketError({ reason: new Socket.SocketWriteError({ cause: "Loft Link write timed out" }) }),
      ),
  });
