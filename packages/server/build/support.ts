import { EDGE, edgeSupport, SUPPORT } from "@loft/domain/ReleaseFiles";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Digest from "effect/crypto/Digest";

import { gunzipped } from "../src/site/gunzipped.ts";
import { NEEDED_HERE, placeInBundle, Support, SUPPORT_FILE } from "../src/site/Support.ts";

const encodeSupport = Schema.encodeEffect(Support);
const decodeSupport = Schema.decodeEffect(Support);

export class SupportBroken extends Schema.TaggedError<SupportBroken>()("SupportBroken", { file: Schema.String }) {
  override get message(): string {
    return `${this.file} isn't what the bundle says of it`;
  }
}

/** Has the programs for other systems be files of a release, in the folder `out`, and the bundle say which ones. */
export const takeOut = Effect.fn("takeOut")(function* (bundle: string, out: string, release: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const digest = yield* Digest.Digest;
  const programs: Record<string, Support["programs"][string]> = {};

  yield* fs.remove(out, { recursive: true, force: true });
  yield* fs.makeDirectory(out, { recursive: true });
  for (const [name, plain] of Object.entries(SUPPORT)) {
    const program = path.join(bundle, placeInBundle(name));
    const bytes = yield* fs.readFile(program);
    const stream = new Blob([new Uint8Array(bytes)]).stream().pipeThrough(new CompressionStream("gzip"));
    const packed = yield* Effect.promise(() => new Response(stream).bytes());
    const sum = yield* digest.digestHex(Digest.sha256, packed);
    const file = release === EDGE ? edgeSupport(plain, sum) : plain;
    yield* fs.writeFile(path.join(out, file), packed);
    yield* fs.remove(program);
    programs[name] = {
      file,
      sha256: yield* digest.digestHex(Digest.sha256, bytes),
      packed: sum,
    };
  }

  yield* fs.writeFileString(path.join(bundle, "link", SUPPORT_FILE), yield* encodeSupport({ release, programs }));
});

/** What a package for that system has besides the bundle, by its place in there. Nothing if the bundle has all. */
export const neededOn = Effect.fn("neededOn")(function* (bundle: string, from: string, system: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const digest = yield* Digest.Digest;
  const about = path.join(bundle, "link", SUPPORT_FILE);
  if (!(yield* fs.exists(about))) {
    return [];
  }
  const { programs } = yield* decodeSupport(yield* fs.readFileString(about));

  return yield* Effect.forEach(
    NEEDED_HERE.get(system) ?? [],
    Effect.fnUntraced(function* (name) {
      const { file, sha256 } = yield* Effect.fromNullishOr(programs[name]);
      const bytes = yield* gunzipped(fs.stream(path.join(from, file)), () => new SupportBroken({ file })).pipe(
        Stream.mkUint8Array,
      );
      return (yield* digest.digestHex(Digest.sha256, bytes)) === sha256
        ? { place: placeInBundle(name), bytes }
        : yield* new SupportBroken({ file });
    }),
  );
});
