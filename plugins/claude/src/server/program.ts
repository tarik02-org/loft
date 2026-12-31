import { makeDownload } from "@loft/plugin/server/Download";
import { SetupFailed } from "@loft/plugin/server/Setup";
import * as Effect from "effect/Effect";
import * as Tar from "effect/encoding/Tar";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";

import { REGISTRY } from "../registry.ts";
import { BUILDS, packageAt, VERSION } from "./builds.ts";

const PROGRAM = "claude";

const failed = (detail: string) => new SetupFailed({ detail });

const gunzipped = Effect.fnUntraced(function* <E, R>(packed: Stream.Stream<Uint8Array, E, R>) {
  const from = yield* Stream.toReadableStreamEffect(Stream.map(packed, (bytes) => new Uint8Array(bytes)));
  return Stream.fromReadableStream({
    evaluate: () => from.pipeThrough(new DecompressionStream("gzip")),
    onError: () => failed("What came cannot be unpacked."),
  });
}, Stream.unwrap);

/** The program of the SDK's own version, in a folder of the plugin, with one inside for each version. */
export const makeProgram = Effect.fn("makeProgram")(function* ({
  folder,
  registry,
  platform,
  builds = BUILDS,
}: {
  readonly folder: string;
  /** The address that a person has set. Without one, npm's own. */
  readonly registry: Effect.Effect<string | undefined>;
  readonly platform: string;
  readonly builds?: typeof BUILDS;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const integrity = builds[platform];
  const { inside } = packageAt(REGISTRY, platform);
  return yield* makeDownload({
    folder: path.join(folder, "program"),
    version: `${VERSION}-${platform}`,
    file: PROGRAM,
    what: "the program",
    address:
      integrity === undefined
        ? Effect.fail(failed(`There is no program for ${platform}.`))
        : Effect.map(registry, (address = REGISTRY) => {
            const { url, from } = packageAt(address, platform);
            return { url, name: from };
          }),
    integrity: integrity ?? "sha512-",
    unpack: (archive, into) =>
      gunzipped(fs.stream(archive)).pipe(
        Stream.pipeThroughChannel(Tar.decode()),
        Stream.runForEach(({ header, body }) =>
          header.path === inside ? Stream.run(body, fs.sink(path.join(into, PROGRAM), { mode: 0o755 })) : Effect.void,
        ),
        Effect.catchTag("TarError", ({ message }) => Effect.fail(failed(`Couldn't unpack the download: ${message}`))),
      ),
  });
});
