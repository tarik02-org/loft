import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import { noteStatus } from "#/connection/client.ts";
import { ConnectionLost, here } from "#/connection/place.ts";
import type { FileAnswer, FileRequest, PickedFile } from "#/connection/place.ts";

/** A file did not come to the server, for a reason in words for the person. */
export class UploadFailed extends Schema.TaggedError<UploadFailed>()("UploadFailed", { message: Schema.String }) {}

/** For so long nothing may get through. How long all of it takes does not matter. */
const PATIENCE = Duration.minutes(1);
/** Once all was sent, a proxy may still be passing it on, and the server storing it: a megabyte a second is slow. */
const storing = (size: number) => Duration.sum(PATIENCE, Duration.seconds(size / 1_000_000));

/**
 * Sends a file of `size` bytes, and gives up once nothing gets through any more: a connection can hang without closing,
 * and nobody would hear of it. `send` tells how much there is on the server, from 0 to 1.
 */
export const unlessStuck = <A, E, R>(
  size: number,
  send: (onProgress: (sent: number) => void) => Effect.Effect<A, E, R>,
): Effect.Effect<A, E | UploadFailed, R> =>
  Effect.gen(function* () {
    const news = yield* Queue.sliding<void>(1);
    let there = 0;
    const isAll = () => there >= 1;
    const stuck = Effect.gen(function* () {
      for (;;) {
        const heard = yield* Queue.take(news).pipe(Effect.timeoutOption(isAll() ? storing(size) : PATIENCE));
        if (Option.isNone(heard)) {
          return yield* new UploadFailed({
            message: isAll() ? "The server never confirmed the upload" : "The upload stalled for a minute",
          });
        }
      }
    });
    const sending = send((sent) => {
      if (sent > there) {
        there = sent;
        Queue.offerUnsafe(news, undefined);
      }
    });
    return yield* Effect.raceFirst(sending, stuck);
  });

interface UploadOptions extends Omit<FileRequest, "onProgress"> {
  /** What a person knows it by. */
  readonly name: string;
  readonly onProgress?: FileRequest["onProgress"];
}

const lostOf = (name: string) => new UploadFailed({ message: `Couldn't upload ${name}` });
const refusalOf = (name: string, { status, says }: FileAnswer) => {
  const said = status === 413 ? `${name} is too large` : says;
  return said === "" ? lostOf(name) : new UploadFailed({ message: said });
};

/** Sends a file, and answers with what the server says. */
export const upload = ({ name, onProgress, ...file }: UploadOptions): Effect.Effect<string, UploadFailed> => {
  const send = (tell: (sent: number) => void) =>
    Effect.flatMap(here, ({ sendFile }) =>
      sendFile({
        ...file,
        onProgress: (sent) => {
          tell(sent);
          onProgress?.(sent);
        },
      }),
    ).pipe(
      Effect.flatMap((answer) => {
        noteStatus(answer.status);
        return answer.status >= 200 && answer.status < 300
          ? Effect.succeed(answer.says)
          : Effect.fail(refusalOf(name, answer));
      }),
      // A server that starts again is back soon. What it has of the first try is written over, or tidied away.
      Effect.retry({
        while: ({ _tag }) => _tag === "ConnectionLost",
        schedule: Schedule.spaced("1 second"),
        times: 30,
      }),
      Effect.catchTag("ConnectionLost", () => Effect.fail(lostOf(name))),
    );
  return unlessStuck(file.body.size, send);
};

/** In one request, of those that are sent in several. A proxy may let no more through, or for no longer. */
const PIECE = 16 * 1024 * 1024;
/** Those of more than one piece go two at a time. */
const turns = Semaphore.makeUnsafe(2);
/** Soon at first, and for as long as the page is there. */
const AGAIN = Schedule.min([Schedule.exponential("1 second"), Schedule.spaced("10 seconds")]);

/**
 * Sends a file of any size, and answers with what the server keeps it by. What breaks off or hangs goes on where it was,
 * until it is there or the server refuses it. Whoever interrupts this does not want the file any more.
 */
export const uploadInPieces = (
  path: string,
  file: PickedFile,
  onProgress: FileRequest["onProgress"],
): Effect.Effect<string, UploadFailed> =>
  Effect.gen(function* () {
    const sending = yield* (yield* here).resumable(path, file);
    const once = unlessStuck(Math.min(file.size, PIECE), (tell) =>
      sending.send((sent) => {
        tell(sent);
        onProgress(sent);
      }),
    ).pipe(Effect.catchTag("UploadFailed", () => Effect.fail(new ConnectionLost())));
    const answer = yield* once.pipe(
      Effect.retry(AGAIN),
      Effect.catchTag("ConnectionLost", () => lostOf(file.name)),
      Effect.onInterrupt(() => sending.forget),
    );
    if (answer._tag === "Refused") {
      noteStatus(answer.status);
      return yield* refusalOf(file.name, answer);
    }
    return answer.id;
  }).pipe(Effect.scoped, (sending) => (file.size > PIECE ? turns.withPermit(sending) : sending));
