import type { PortConnection, PortLost } from "@loft/plugin/server/PortConnection";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FiberSet from "effect/FiberSet";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Socket from "effect/socket/Socket";

import { makeCarried } from "./carried.ts";
import type { Carried } from "./carried.ts";
import { Flag, frame, makeFrames, Type } from "./frames.ts";
import type { Header } from "./frames.ts";

// yamux carries many streams of bytes in one, each with a window of its own. Here is the end that is asked for streams and
// opens none.

/** More at once are refused. A browser has no more connections than this. */
const MOST_STREAMS = 256;
/** Answers that wait to be sent. Whoever asks for more and takes none is up to no good. */
const MOST_ANSWERS = 4096;
const BEAT = Duration.seconds(20);
/** So long without a word, not even an answer to a beat, and the other end is taken for gone. */
const SILENCE = Duration.toMillis(Duration.seconds(60));

/** The other end is gone, or does not speak yamux as it should. */
export class YamuxBroken extends Schema.TaggedError<YamuxBroken>()("YamuxBroken", { detail: Schema.String }) {
  override get message(): string {
    return this.detail;
  }
}

const broken = (detail: string) => new YamuxBroken({ detail });

/** Serves each stream that the other end opens, until that leaves. What it is served by ends with the stream. */
export const serveYamux = Effect.fn("serveYamux")(function* <R>(
  socket: Socket.Socket,
  serve: (stream: PortConnection) => Effect.Effect<void, PortLost, R>,
  onOpen: Effect.Effect<unknown> = Effect.void,
) {
  const pull = yield* Socket.readerBytes(socket);
  yield* onOpen;
  const { write } = yield* socket.writer;
  const streams = new Map<number, Carried>();
  const serving = yield* FiberSet.make();
  /** They go out by themselves, as reading must never wait for the other end to read. */
  const answers = yield* Queue.unbounded<Uint8Array>();
  const answer = (type: number, flags: number, id: number, length: number) => {
    Queue.offerUnsafe(answers, frame(type, flags, id, length));
  };

  const open = Effect.fnUntraced(function* (id: number) {
    if (streams.has(id)) {
      return yield* broken(`The stream ${id} was opened twice`);
    }
    if (streams.size >= MOST_STREAMS) {
      answer(Type.window, Flag.rst, id, 0);
      return;
    }
    const carried = yield* makeCarried({
      write: (type, flags, length, body) => write(frame(type, flags, id, length, body)),
      answer: (type, flags, length) => {
        answer(type, flags, id, length);
      },
    });
    streams.set(id, carried);
    answer(Type.window, Flag.ack, id, 0);
    yield* serve(carried.connection).pipe(
      Effect.catchTag("PortLost", (error) => Effect.logDebug("A connection through a tunnel broke off", { error })),
      Effect.ensuring(
        Effect.sync(() => {
          streams.delete(id);
          if (!carried.isOver()) {
            answer(Type.window, Flag.rst, id, 0);
          }
        }),
      ),
      FiberSet.run(serving),
    );
  });

  const heard = Effect.fnUntraced(function* ({ version, type, flags, id, length }: Header) {
    if (version !== 0) {
      return yield* broken("What came is not yamux");
    }
    if ((type === Type.data || type === Type.window) && (flags & Flag.syn) !== 0) {
      yield* open(id);
    }
    // One that ended here may still be spoken of there.
    const carried = streams.get(id);
    switch (type) {
      case Type.data:
        if (carried?.expects(length) === false) {
          return yield* broken(`The stream ${id} had more than its window`);
        }
        // With bytes, what it says of the end counts once they are there.
        if (length === 0) {
          carried?.closes(flags);
        }
        return;
      case Type.window:
        if (length > 0) {
          carried?.mayMore(length);
        }
        carried?.closes(flags);
        return;
      case Type.ping:
        if ((flags & Flag.syn) !== 0) {
          answer(Type.ping, Flag.ack, 0, length);
        }
        return;
      case Type.goAway:
        return yield* broken("The other end is leaving");
      default:
        return yield* broken(`There is no type ${type} in yamux`);
    }
  });

  const frames = makeFrames();
  const take = Effect.fnUntraced(function* (bytes: Uint8Array) {
    for (const piece of frames(bytes)) {
      if (piece._tag === "Header") {
        yield* heard(piece.header);
        continue;
      }
      const carried = streams.get(piece.header.id);
      carried?.hears(piece.bytes);
      if (piece.isLast) {
        carried?.closes(piece.header.flags);
      }
    }
  });

  let heardAt = yield* Clock.currentTimeMillis;
  const reading = Effect.gen(function* () {
    const all = yield* pull;
    heardAt = yield* Clock.currentTimeMillis;
    yield* Effect.forEach(all, take, { discard: true });
    if (Queue.sizeUnsafe(answers) > MOST_ANSWERS) {
      return yield* broken("The other end takes no answers");
    }
  }).pipe(Effect.forever);
  const answering = Queue.take(answers).pipe(Effect.flatMap(write), Effect.forever);
  const beating = Effect.gen(function* () {
    yield* Effect.sleep(BEAT);
    if ((yield* Clock.currentTimeMillis) - heardAt > SILENCE) {
      return yield* broken("The other end is silent");
    }
    answer(Type.ping, Flag.syn, 0, 0);
  }).pipe(Effect.forever);

  return yield* Effect.raceFirst(reading, Effect.raceFirst(answering, beating));
}, Effect.scoped);
