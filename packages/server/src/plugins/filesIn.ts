import { Rejected } from "@loft/domain/error";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as Zip from "effect/encoding/Zip";

/** What a plugin may take once it is unpacked, in bytes. */
const LARGEST = 50_000_000;

export const invalid = (detail: string) => new Rejected({ reason: { _tag: "Invalid" }, detail });

/** What is in the file of a plugin, by its names. */
export const filesIn = (file: Uint8Array) =>
  Effect.gen(function* () {
    const found = new Map<string, Uint8Array>();
    let left = LARGEST;
    yield* Stream.succeed(file).pipe(
      Stream.pipeThroughChannel(Zip.decode()),
      Stream.runForEach(
        Effect.fnUntraced(function* ({ header, body }) {
          const bytes = yield* body.pipe(
            Stream.limitBytes<Rejected | Zip.ZipError, never>(left, () => Stream.fail(invalid("It's too large"))),
            Stream.mkUint8Array,
          );
          left -= bytes.length;
          found.set(header.path, bytes);
        }),
      ),
    );
    return found;
  }).pipe(Effect.catchTag("ZipError", () => Effect.fail(invalid("This isn't a plugin file"))));
