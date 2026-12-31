import * as Clock from "effect/Clock";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Hex from "effect/encoding/Hex";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";

import { DataDirectory } from "../site/DataDirectory.ts";

// The files of all versions of the app that a page may still be open of. A page asks for its parts as it goes on, and
// the server that answers by then may be of another version: after an update, or while two of them take turns.

/** The folders of a build that have parts of the app: as they are, and compressed. `webRoutes.ts` serves all three. */
const VARIANTS = ["", ".br", ".gzip"];

/** As a build calls its parts: with a hash of what is in them, so two versions have the same one under the same name. */
export const isPart = (path: string): boolean => /^\/assets\/[\w.~$@+-]+-[\w-]{8}\.[a-z0-9]+$/.test(path);

/** The map of a part goes with it, for the traces of pages that are still open. */
const isKept = (name: string): boolean => isPart(`/assets/${name.replace(/\.map$/, "")}`);

/** The folder with those of all versions, which has the folders of `VARIANTS`. */
export const keptFolder = Effect.gen(function* () {
  const path = yield* Path.Path;
  return path.join((yield* DataDirectory).path, "web", "files");
});

/** How often a server says that its version is still in use. */
const MARKED = Duration.hours(1);
const STAYS = Duration.days(14);
/** So many stay however long ago they were in use. */
const AT_LEAST = 3;
const MOST_BYTES = 500_000_000;
/** What belongs to no version may be of one that another server just brings. */
const IS_NEW = Duration.hours(1);
/** How long a server waits with its start for its files to be there. */
const PATIENCE = Duration.seconds(30);
const AT_ONCE = 16;

/** The size of each file, by its path within the folder of all. */
const Version = Schema.Record(Schema.String, Schema.Finite);
type Version = typeof Version.Type;
const VersionJson = Schema.fromJsonString(Version);
const encodeVersion = Schema.encodeEffect(VersionJson);
const decodeVersion = Schema.decodeEffect(VersionJson);

interface KeptVersion {
  readonly id: string;
  readonly files: Version;
  /** When a server said last that it has this one. */
  readonly servedAt: number;
}

/** Those that go: the ones that nobody has served for long, and the oldest where all together take too much room. */
export const goneOf = (all: ReadonlyArray<KeptVersion>, now: number, most = MOST_BYTES): ReadonlyArray<KeptVersion> => {
  const newestFirst = all.toSorted((one, other) => other.servedAt - one.servedAt);
  const counted = new Set<string>();
  let bytes = 0;
  const first = newestFirst.findIndex(({ files, servedAt }, index) => {
    for (const [file, size] of Object.entries(files)) {
      bytes += counted.has(file) ? 0 : size;
      counted.add(file);
    }
    const isWanted = index < AT_LEAST || now - servedAt < Duration.toMillis(STAYS);
    // The one that runs and the one before it stay in any case: a page of that is open for sure.
    return index >= 2 && (!isWanted || bytes > most);
  });
  return first === -1 ? [] : newestFirst.slice(first);
};

/**
 * Puts the parts of the app in `root` with those of other versions, and answers with the folder of all. Several servers
 * may do so in one data folder at once: what has the same name is the same, and comes there whole or not at all.
 */
export const keepFiles = Effect.fn("keepFiles")(function* (root: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const digest = yield* Digest.Digest;
  const random = yield* SecureRandom.SecureRandom;
  const files = yield* keptFolder;
  const versions = path.join(path.dirname(files), "versions");

  const writeWhole = Effect.fnUntraced(function* (
    to: string,
    write: (unfinished: string) => ReturnType<typeof fs.copyFile>,
  ) {
    const unfinished = `${to}.${yield* random.uuidV4()}.new`;
    yield* write(unfinished).pipe(
      Effect.andThen(fs.rename(unfinished, to)),
      Effect.onError(() => Effect.ignore(fs.remove(unfinished, { force: true }))),
    );
  });
  const touch = Effect.fnUntraced(function* (file: string) {
    const now = (yield* Clock.currentTimeMillis) / 1000;
    yield* fs.utimes(file, now, now);
  });

  const own = Effect.gen(function* () {
    const found = yield* Effect.forEach(VARIANTS, (variant) =>
      fs.readDirectory(path.join(root, variant, "assets")).pipe(
        Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed([])),
        Effect.map((names) => names.filter(isKept).map((name) => path.join(variant, "assets", name))),
      ),
    );
    const sizes = yield* Effect.forEach(
      found.flat().toSorted(),
      (file) => Effect.map(fs.stat(path.join(root, file)), ({ size }) => [file, Number(size)] as const),
      { concurrency: AT_ONCE },
    );
    const text = new TextEncoder().encode(sizes.map(([file]) => file).join("\n"));
    return { list: path.join(versions, `${Hex.encode(yield* digest.digest(Digest.sha256, text))}.json`), sizes };
  });

  /** The list comes first: what it names is not taken away as something that nobody needs. */
  const bring = Effect.gen(function* () {
    const { list, sizes } = yield* own;
    yield* Effect.forEach([versions, ...VARIANTS.map((variant) => path.join(files, variant, "assets"))], (folder) =>
      fs.makeDirectory(folder, { recursive: true }),
    );
    const json = yield* encodeVersion(Object.fromEntries(sizes));
    yield* writeWhole(list, (unfinished) => fs.writeFileString(unfinished, json));
    yield* Effect.forEach(
      sizes,
      Effect.fnUntraced(function* ([file, size]) {
        const to = path.join(files, file);
        const there = yield* Effect.option(fs.stat(to));
        // One of another size was cut off with the power.
        yield* Option.isSome(there) && Number(there.value.size) === size
          ? touch(to)
          : writeWhole(to, (unfinished) =>
              // Some systems copy the time too.
              Effect.andThen(fs.copyFile(path.join(root, file), unfinished), touch(unfinished)),
            );
      }),
      { concurrency: AT_ONCE, discard: true },
    );
    return list;
  });

  const clean = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    const lists = (yield* fs.readDirectory(versions)).filter((name) => name.endsWith(".json"));
    const read = yield* Effect.forEach(lists, (name) =>
      Effect.option(
        Effect.gen(function* () {
          const at = path.join(versions, name);
          const { mtime } = yield* fs.stat(at);
          const kept = yield* decodeVersion(yield* fs.readFileString(at));
          return {
            id: name,
            files: kept,
            servedAt: Option.match(mtime, { onNone: () => 0, onSome: (time) => time.getTime() }),
          };
        }),
      ),
    );
    const all = read.flatMap(Option.toArray);
    const gone = goneOf(all, now);
    yield* Effect.forEach(gone, ({ id }) => fs.remove(path.join(versions, id), { force: true }), { discard: true });
    const needed = new Set(all.filter((one) => !gone.includes(one)).flatMap((one) => Object.keys(one.files)));
    const there = yield* Effect.forEach(VARIANTS, (variant) =>
      Effect.map(fs.readDirectory(path.join(files, variant, "assets")), (names) =>
        names.map((name) => path.join(variant, "assets", name)),
      ),
    );
    yield* Effect.forEach(
      there.flat().filter((file) => !needed.has(file)),
      Effect.fnUntraced(function* (file) {
        const at = path.join(files, file);
        const { mtime } = yield* fs.stat(at);
        if (Option.isSome(mtime) && now - mtime.value.getTime() > Duration.toMillis(IS_NEW)) {
          yield* fs.remove(at, { force: true });
        }
      }),
      { concurrency: AT_ONCE, discard: true },
    );
  });

  const bringing = yield* Effect.forkScoped(
    Effect.gen(function* () {
      const list = yield* bring;
      yield* Effect.forkScoped(
        Effect.andThen(clean, touch(list)).pipe(
          Effect.ignore({ log: "Debug", message: "The files of older pages were not looked after" }),
          Effect.repeat(Schedule.spaced(MARKED)),
        ),
      );
    }).pipe(
      // A full disk, or a folder that cannot be written: it is an update that such pages miss, and nothing else.
      Effect.catchCause((cause) =>
        Effect.logWarning(
          "Pages that are open now may lack parts after an update: their files could not be kept",
          cause,
        ),
      ),
    ),
  );
  yield* Effect.timeoutOption(Fiber.await(bringing), PATIENCE);
  return files;
});
