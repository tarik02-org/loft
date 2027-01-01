import { PortLost } from "@loft/plugin/server/PortConnection";
import type { PortConnection } from "@loft/plugin/server/PortConnection";
import * as Bytes from "effect/Bytes";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Latch from "effect/Latch";
import * as Queue from "effect/Queue";
import * as Sink from "effect/Sink";
import type * as Socket from "effect/socket/Socket";
import * as Stream from "effect/Stream";

import { Flag, Type } from "./frames.ts";

/** What each side may send of a stream before the other has taken any. The protocol says how much. */
const WINDOW = 256 * 1024;
/**
 * Streams take turns by pieces of this size. Aperture's end stops reading for all of them once eight pieces of one wait to
 * be read there, so a whole window has to be fewer than that.
 */
const PIECE = 64 * 1024;

const lost = (sending: Effect.Effect<void, Socket.SocketError>) =>
  Effect.catchTag(sending, "SocketError", (cause) => new PortLost({ cause }));

interface Speaking {
  /** Sends a frame of the stream, and waits until that is done. */
  readonly write: (
    type: number,
    flags: number,
    length: number,
    body?: Uint8Array,
  ) => Effect.Effect<void, Socket.SocketError>;
  /** Has one sent, without waiting. */
  readonly answer: (type: number, flags: number, length: number) => void;
}

/** One stream, as this side has it: what each may still send, and whether it has said all. */
export const makeCarried = Effect.fnUntraced(function* ({ write, answer }: Speaking) {
  const inbox = yield* Queue.unbounded<Uint8Array, PortLost | Cause.Done>();
  const hasCredit = Latch.makeUnsafe(true);
  /** What the other side may still send, and what may still be sent to it. */
  let window = WINDOW;
  let credit = WINDOW;
  /** What was taken, and the other end does not know yet. */
  let taken = 0;
  let hasHeardAll = false;
  let hasSaidAll = false;

  const isFull = () => credit === 0;
  const send = Effect.fnUntraced(function* (all: ReadonlyArray<Uint8Array>) {
    for (let rest: Uint8Array = Bytes.concat(all); rest.length > 0;) {
      while (isFull()) {
        hasCredit.closeUnsafe();
        yield* hasCredit.await;
      }
      const piece = rest.subarray(0, Math.min(credit, PIECE));
      credit -= piece.length;
      yield* write(Type.data, 0, piece.length, piece);
      rest = rest.subarray(piece.length);
    }
  });
  const end = Effect.suspend(() => {
    hasSaidAll = true;
    return write(Type.window, Flag.fin, 0);
  });
  const connection: PortConnection = {
    output: Stream.fromPull(
      Effect.succeed(
        Effect.suspend(() => {
          // Whoever asks for more is done with what they had.
          if (taken >= WINDOW / 2 && !hasHeardAll) {
            window += taken;
            answer(Type.window, 0, taken);
            taken = 0;
          }
          return Effect.map(Queue.takeAll(inbox), (all) => {
            taken += all.reduce((sum, { length }) => sum + length, 0);
            return all;
          });
        }),
      ),
    ),
    input: Sink.forEachArray((all: ReadonlyArray<Uint8Array>) => lost(send(all))).pipe(Sink.mapEffect(() => lost(end))),
  };

  return {
    connection,
    /** So many bytes are to come. Answers whether that is within the window. */
    expects: (length: number): boolean => {
      window -= length;
      return window >= 0;
    },
    hears: (bytes: Uint8Array) => {
      Queue.offerUnsafe(inbox, bytes);
    },
    /** The other end has taken so many bytes. */
    mayMore: (length: number) => {
      credit += length;
      hasCredit.openUnsafe();
    },
    /** What flags say of its end, once the bytes before that are there. */
    closes: (flags: number) => {
      if ((flags & Flag.rst) !== 0) {
        hasHeardAll = true;
        hasSaidAll = true;
        // Whoever waits to send more would wait for good.
        credit = Infinity;
        hasCredit.openUnsafe();
        Queue.failCauseUnsafe(inbox, Cause.fail(new PortLost({})));
      } else if ((flags & Flag.fin) !== 0) {
        hasHeardAll = true;
        Queue.endUnsafe(inbox);
      }
    },
    /** Whether both sides have said all. */
    isOver: () => hasHeardAll && hasSaidAll,
  };
});
export type Carried = Effect.Success<ReturnType<typeof makeCarried>>;
