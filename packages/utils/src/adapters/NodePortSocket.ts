import { Socket } from "node:net";
import type * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FiberSet from "effect/FiberSet";
import * as Latch from "effect/Latch";
import * as Queue from "effect/Queue";
import * as Scope from "effect/Scope";
import type * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";

/** A connection to a port, as bytes both ways, however it leads there. */
interface Connected<Lost extends Error> {
  readonly output: Stream.Stream<Uint8Array, Lost>;
  readonly input: Sink.Sink<void, Uint8Array, never, Lost>;
}

/** A connection to a port of an environment as Node's clients take one. It has no handle of the system. */
class PortSocket extends Socket {
  readonly #wanted = Latch.makeUnsafe(false);
  readonly #written: Queue.Queue<Uint8Array, Cause.Done>;
  readonly #ended: () => void;

  constructor(written: Queue.Queue<Uint8Array, Cause.Done>, ended: () => void) {
    super({ allowHalfOpen: true });
    this.#written = written;
    this.#ended = ended;
  }

  /** Takes a piece once whoever reads has room for it. */
  readonly hand = (bytes: Uint8Array) =>
    Effect.suspend(() => {
      this.#wanted.closeUnsafe();
      return this.push(bytes) ? Effect.void : this.#wanted.await;
    });

  #send(bytes: Uint8Array, done: (error?: Error | null) => void) {
    Effect.runFork(Queue.offer(this.#written, bytes)).addObserver((exit) => {
      done(Exit.isSuccess(exit) && exit.value ? null : new Error("The connection is closed"));
    });
  }

  override _read() {
    this.#wanted.openUnsafe();
  }
  override _write(chunk: Uint8Array | string, encoding: BufferEncoding, done: (error?: Error | null) => void) {
    this.#send(typeof chunk === "string" ? Buffer.from(chunk, encoding) : chunk, done);
  }
  override _writev(
    chunks: ReadonlyArray<{ readonly chunk: Uint8Array | string; readonly encoding: BufferEncoding }>,
    done: (error?: Error | null) => void,
  ) {
    const all = chunks.map(({ chunk, encoding }) => (typeof chunk === "string" ? Buffer.from(chunk, encoding) : chunk));
    this.#send(Buffer.concat(all), done);
  }
  override _final(done: (error?: Error | null) => void) {
    Queue.endUnsafe(this.#written);
    done();
  }
  override _destroy(error: Error | null, done: (error?: Error | null) => void) {
    this.#ended();
    // oxlint-disable-next-line no-underscore-dangle -- that is what Node calls it, and only it says that a socket is closed
    super._destroy(error, done);
  }
}

/** Makes sockets of connections to ports. Each has its connection until it is closed, or the scope is. */
export const makePortSockets = Effect.fn("makePortSockets")(function* () {
  // What closes before these may still connect, to say that it ends: in a scope of its own that is open until then.
  const around = yield* Scope.fork(yield* Effect.scope);
  const run = yield* FiberSet.makeRuntime();
  return Effect.fnUntraced(function* <E, Lost extends Error>(connect: Effect.Effect<Connected<Lost>, E, Scope.Scope>) {
    const own = yield* Scope.fork(around);
    const connection = yield* connect.pipe(
      Scope.provide(own),
      Effect.onError(() => Scope.close(own, Exit.void)),
    );
    const written = yield* Queue.bounded<Uint8Array, Cause.Done>(1);
    const socket = new PortSocket(written, () => {
      run(Scope.close(own, Exit.void));
    });
    // Whoever has the socket waits for its end.
    yield* Scope.addFinalizer(
      own,
      Effect.sync(() => {
        socket.destroy();
      }),
    );
    const lose = (error: Lost) =>
      Effect.sync(() => {
        socket.destroy(error);
      });
    yield* Stream.fromQueue(written).pipe(
      Stream.run(connection.input),
      // BOUNDARY: Any write failure of the supplied transport must destroy the Node socket with its original error.
      Effect.catch(lose),
      Effect.forkIn(own),
    );
    yield* connection.output.pipe(
      Stream.runForEach(socket.hand),
      Effect.andThen(
        Effect.sync(() => {
          socket.push(null);
        }),
      ),
      // BOUNDARY: Any read failure of the supplied transport must destroy the Node socket with its original error.
      Effect.catch(lose),
      Effect.forkIn(own),
    );
    return socket;
  });
});
