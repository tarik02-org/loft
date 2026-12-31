import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Digest from "effect/crypto/Digest";
import * as Tar from "effect/encoding/Tar";
import * as Zip from "effect/encoding/Zip";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

export const INHERIT_OUTPUT = { stdout: "inherit", stderr: "inherit" } as const;

/** The terms of Loft, and of what others wrote in it. */
const TERMS = ["LICENSE", "THIRD_PARTY_NOTICES.md"];

const decodeAbout = Schema.decodeEffect(
  Schema.fromJsonString(Schema.Struct({ version: Schema.String, built: Schema.String })),
);
/** What a Loft asks for to know whether there is a newer one. */
const encodeReleased = Schema.encodeEffect(
  Schema.fromJsonString(
    Schema.Struct({
      version: Schema.String,
      built: Schema.String,
      /** The name of the bundle, beside this file. */
      file: Schema.String,
      sha256: Schema.String,
    }),
  ),
);

export class ProgramFailed extends Schema.TaggedError<ProgramFailed>()("ProgramFailed", {
  program: Schema.String,
  exitCode: Schema.Finite,
}) {
  override get message(): string {
    return `${this.program} ended with ${this.exitCode}`;
  }
}

const checked = (program: string) =>
  Effect.flatMap(({ exitCode }: ChildProcessSpawner.ChildProcessHandle) =>
    Effect.filterOrFail(
      exitCode,
      (code) => code === 0,
      (code) => new ProgramFailed({ program, exitCode: code }),
    ),
  );

/** What the archive of each is called: by what `uname -sm` says there, so that one line gets the right one everywhere. */
const ARCHIVES: Readonly<Record<string, string>> = {
  "loft-linux-x64": "loft-Linux-x86_64.tar.gz",
  "loft-linux-arm64": "loft-Linux-aarch64.tar.gz",
  "loft-darwin-arm64": "loft-Darwin-arm64.tar.gz",
  "loft-win-x64.exe": "loft-Windows-x86_64.zip",
};

/** The same files make the same archive. */
const mtime = DateTime.toDate(DateTime.makeUnsafe("2000-01-01T00:00:00Z"));

/** The bundle, and what `bundle.json` says of it, for a Loft that updates itself. */
export const archiveBundle = Effect.fn("Binaries.archiveBundle")(function* (dist: string, out: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const digest = yield* Digest.Digest;
  yield* fs.makeDirectory(out, { recursive: true });
  const about = yield* decodeAbout(yield* fs.readFileString(path.join(dist, "loft/about.json")));
  const file = `loft-bundle-${about.version}.zip`;
  yield* fs.copyFile(path.join(dist, "binary/bundle.zip"), path.join(out, file));
  const sha256 = yield* digest.digestHex(Digest.sha256, yield* fs.readFile(path.join(out, file)));
  yield* fs.writeFileString(path.join(out, "bundle.json"), yield* encodeReleased({ ...about, file, sha256 }));
});

/** The documentation as it is in the bundle, for whoever shows it elsewhere. The same files make the same archive. */
export const archiveDocs = Effect.fn("Binaries.archiveDocs")(function* (dist: string, out: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  yield* fs.makeDirectory(out, { recursive: true });
  const docs = path.join(dist, "loft/web/docs");
  const archive = yield* Stream.fromIterable((yield* fs.readDirectory(docs, { recursive: true })).toSorted()).pipe(
    Stream.filterEffect((name) => Effect.map(fs.stat(path.join(docs, name)), ({ type }) => type === "File")),
    Stream.mapEffect((name) =>
      Effect.map(fs.readFile(path.join(docs, name)), (bytes) => Tar.file(name.replaceAll(path.sep, "/"), bytes)),
    ),
    Stream.pipeThroughChannel(Tar.encode()),
    Stream.mkUint8Array,
  );
  const packed = new Blob([new Uint8Array(archive)]).stream().pipeThrough(new CompressionStream("gzip"));
  yield* fs.writeFile(path.join(out, "loft-docs.tar.gz"), yield* Effect.promise(() => new Response(packed).bytes()));
});

/** An archive of each binary, with the binary as `loft` in it, as downloads forget which files are programs. */
export const archiveBinaries = Effect.fn("Binaries.archiveBinaries")(function* (dist: string, out: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  yield* fs.makeDirectory(out, { recursive: true });
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const binaries = path.join(dist, "binaries");
  for (const name of (yield* fs.readDirectory(binaries)).toSorted()) {
    const file = path.join(out, yield* Effect.fromNullishOr(ARCHIVES[name]));
    const binary = path.join(binaries, name);
    if (name.endsWith(".exe")) {
      const entries = [["loft.exe", binary], ...TERMS.map((terms) => [terms, path.join(dist, "loft", terms)] as const)];
      yield* Stream.fromIterable(entries).pipe(
        Stream.mapEffect(([as = "", from = ""]) =>
          Effect.map(fs.readFile(from), (bytes) => Zip.file(as, bytes, { mtime })),
        ),
        Stream.pipeThroughChannel(Zip.encode()),
        Stream.run(fs.sink(file)),
      );
      continue;
    }
    yield* Effect.scoped(
      Effect.gen(function* () {
        const folder = yield* fs.makeTempDirectoryScoped({ prefix: "loft-binary-" });
        yield* fs.copyFile(binary, path.join(folder, "loft"));
        yield* fs.chmod(path.join(folder, "loft"), 0o755);
        if (name.includes("darwin")) {
          // With no certificate, as the desktop app: Macs with Apple's chips start nothing without a signature.
          const sign = ChildProcess.make("rcodesign", ["sign", path.join(folder, "loft")], INHERIT_OUTPUT);
          yield* spawner.spawn(sign).pipe(checked(sign.command), Effect.scoped);
        }
        yield* Effect.forEach(TERMS, (terms) => fs.copyFile(path.join(dist, "loft", terms), path.join(folder, terms)));
        const tar = ChildProcess.make("tar", ["-czf", file, "-C", folder, "loft", ...TERMS], INHERIT_OUTPUT);
        yield* spawner.spawn(tar).pipe(checked(tar.command), Effect.scoped);
      }),
    );
  }
});
