import { printedText, ProviderError } from "@loft/plugin/server/EnvironmentProvider";
import type { BlobProblem } from "@loft/plugin/server/StorageKinds";
import * as ByteSource from "@loft/utils/ByteSource";
import * as Bytes from "effect/Bytes";
import * as Cause from "effect/Cause";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

import { PART } from "../blobs/sealedBlobs.ts";
import { makeBringing } from "../environments/bringing.ts";
import type { FileFailed } from "../environments/EnvironmentFiles.ts";
import { onFiles } from "../environments/onFiles.ts";
import type { Workplace } from "../environments/workplaces.ts";

/** For one part. Much that is alike gets small, so it may be gigabytes of a folder. */
const LONG = Duration.minutes(60);
/** What is written of a file at once. */
const PIECE = 2 * 1024 * 1024;

/** What the program `loft` says and is told: `crates/cli/src/archive.rs`. */
const MORE = 0;
const PACKED = 1;
const END = 2;
const FAILED = 3;
const HEAD = 5;
/** Parts that it may ask for before it has the first one. */
const MOST_AHEAD = 2;

const UNKNOWN = "the program loft said something unknown";

interface Frame {
  readonly kind: number;
  readonly bytes: Uint8Array;
}

const failed = (what: string) => (detail: string, cause?: BlobProblem | FileFailed | ProviderError) =>
  new ProviderError({
    reason: "Unavailable",
    detail: `${what}: ${detail.trim() || "unknown reason"}`,
    ...(cause === undefined ? {} : { cause }),
  });
type Failed = ReturnType<typeof failed>;
export const notStored = failed("Couldn't archive its folders");
export const notBack = failed("Its archive can't be read");

/** Its template may name one by now that it was not made with. */
export const isThere = ({ files, pathOf }: Workplace, folder: string) =>
  onFiles((context) => files.exists(pathOf(folder), context)).pipe(
    Effect.catchTag("FileFailed", (error) => Effect.fail(notStored(error.message, error))),
  );

const frame = (kind: number, bytes: Uint8Array = new Uint8Array()) => {
  const head = new Uint8Array(HEAD);
  head[0] = kind;
  new DataView(head.buffer).setUint32(1, bytes.length);
  return Bytes.concat([head, bytes]);
};

/** Puts frames together from what comes of them, until `on` wants no more. One that is too large it never gets. */
const makeFrames = (on: { readonly frame: (frame: Frame) => boolean; readonly tooLarge: () => void }) => {
  let kept: Array<Uint8Array> = [];
  let size = 0;
  let needed = HEAD;
  let isOver = false;
  return (bytes: Uint8Array) => {
    if (isOver) {
      return;
    }
    kept.push(bytes);
    size += bytes.length;
    while (size >= needed) {
      const all = Bytes.concat(kept);
      const length = new DataView(all.buffer, all.byteOffset).getUint32(1);
      needed = HEAD + length;
      if (length > PART) {
        isOver = true;
        on.tooLarge();
        return;
      }
      if (all.length < needed) {
        kept = [all];
        return;
      }
      if (!on.frame({ kind: all[0] ?? FAILED, bytes: all.slice(HEAD, needed) })) {
        isOver = true;
        return;
      }
      kept = [all.subarray(needed)];
      size -= needed;
      needed = HEAD;
    }
  };
};

export const makePacking = Effect.fn("makePacking")(function* () {
  const bringTo = yield* makeBringing();

  const bring = ({ files, run, system }: Workplace, because: Failed) => {
    const asFailed = (error: ProviderError | FileFailed) => Effect.fail(because(error.message, error));
    return bringTo(
      system,
      {
        isMade: true,
        endsWell: (argv) =>
          Effect.map(
            Effect.mapError(run(argv), (error) => because(error.message, error)),
            ({ exitCode }) => exitCode === 0,
          ),
        write: (path, bytes) => {
          // It gets its name once it is whole, as another one may be running.
          const beside = `${path}.part`;
          return Effect.gen(function* () {
            yield* onFiles((context) => files.writeFile(beside, new Uint8Array(), context));
            yield* Stream.runForEach(ByteSource.inParts(Stream.make(bytes), PIECE), (piece) =>
              onFiles((context) => files.appendFile(beside, piece, context)),
            );
            yield* run(["chmod", "700", beside]);
            yield* run(["mv", "--", beside, path]);
          }).pipe(
            Effect.onError(() => Effect.ignore(run(["rm", "-f", "--", beside]))),
            Effect.catchTag(["ProviderError", "FileFailed"], asFailed),
          );
        },
        failed: because,
      },
      Effect.void,
    );
  };

  /**
   * The program `loft` in a machine, at work with one of its folders until the scope closes. It may be another one than
   * ours, so it is held to one frame for each that it is told, but for what it may say at first.
   */
  const begin = Effect.fnUntraced(function* (at: Workplace, what: "pack" | "unpack", folder: string, because: Failed) {
    const program = yield* bring(at, because);
    const said = yield* Queue.unbounded<Frame, ProviderError>();
    let expected = what === "unpack" ? MOST_AHEAD : 0;
    const tooMuch = () => {
      Queue.failCauseUnsafe(said, Cause.fail(because("it sent more than it was asked for")));
    };
    const take = makeFrames({
      frame: (one) => {
        if (one.kind !== FAILED && expected === 0) {
          tooMuch();
          return false;
        }
        expected -= 1;
        Queue.offerUnsafe(said, one);
        return one.kind !== FAILED;
      },
      tooLarge: tooMuch,
    });
    const complaint = printedText({ most: 2000 });
    const running = yield* Effect.mapError(
      at.talk([program, "archive", what, at.pathOf(folder)], { stdout: take, stderr: complaint.take }),
      (error) => because(error.message, error),
    );
    yield* running.exited.pipe(
      Effect.matchEffect({
        // It says how it went before that, and then waits for us.
        onSuccess: (code) =>
          Queue.fail(said, because(complaint.whole().text || `the program loft ended with exit code ${code}`)),
        onFailure: (error) => Queue.fail(said, because(error.message, error)),
      }),
      Effect.forkScoped,
    );
    const next = Queue.take(said).pipe(
      Effect.timeoutOrElse({
        duration: LONG,
        orElse: () => Effect.fail(because(`it took longer than ${Duration.format(LONG)}`)),
      }),
      Effect.flatMap((one) =>
        one.kind === FAILED ? Effect.fail(because(new TextDecoder().decode(one.bytes))) : Effect.succeed(one),
      ),
    );
    const tell = (kind: number, bytes?: Uint8Array) =>
      Effect.suspend(() => {
        expected += 1;
        return running.write(frame(kind, bytes));
      });
    return { next, tell };
  });

  /** A folder of a machine in parts, each packed once it is asked for. It fails at its end if they are not all of it. */
  const packFolder = (at: Workplace, folder: string) =>
    Stream.unwrap(
      Effect.map(begin(at, "pack", folder, notStored), ({ next, tell }) =>
        Stream.paginate(
          0,
          Effect.fnUntraced(function* (number) {
            yield* tell(MORE);
            const { kind, bytes } = yield* next;
            if (kind === PACKED && bytes.length > 0) {
              return [[bytes], Option.some(number + 1)];
            }
            // Even of an empty folder there is something.
            return kind === END && number > 0 ? [[], Option.none()] : yield* notStored(UNKNOWN);
          }),
        ),
      ),
    );

  /** Unpacks a folder in a machine over what is there. */
  const unpackFolder = Effect.fn("unpackFolder")(function* (
    at: Workplace,
    folder: string,
    content: Stream.Stream<Uint8Array, ProviderError>,
  ) {
    const { next, tell } = yield* begin(at, "unpack", folder, notBack);
    yield* Stream.runForEach(
      content,
      Effect.fnUntraced(function* (bytes) {
        if ((yield* next).kind !== MORE) {
          return yield* notBack(UNKNOWN);
        }
        return yield* tell(PACKED, bytes);
      }),
    );
    yield* tell(END);
    // It asked for more before it knew that there is none.
    yield* Effect.repeat(next, { until: ({ kind }) => kind === END });
  }, Effect.scoped);

  return { packFolder, unpackFolder };
});
