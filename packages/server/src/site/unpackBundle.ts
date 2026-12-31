import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import * as Zip from "effect/encoding/Zip";

/** Puts what is in the archive of a bundle into a folder. */
export const unpackBundle = Effect.fn("unpackBundle")(function* <E>(archive: Stream.Stream<Uint8Array, E>, to: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  yield* archive.pipe(
    Stream.pipeThroughChannel(Zip.decode()),
    Stream.runForEach(
      Effect.fnUntraced(function* ({ header, body }) {
        const file = path.join(to, header.path);
        yield* fs.makeDirectory(path.dirname(file), { recursive: true });
        // The archive tells which files are programs only at its end. They are all in `bin`.
        const mode = header.path.startsWith("bin/") ? 0o755 : 0o644;
        yield* fs.writeFile(file, yield* Stream.mkUint8Array(body), { mode });
      }),
    ),
  );
});
