import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

/** The last so many copies are kept, however old they are. */
const LAST = 3;
/** Of so many days, the last one of each is kept too. */
const DAYS = 7;
const DAY = Duration.toMillis(Duration.days(1));

/** As `copyBefore` calls them. Whatever else is in the folder is somebody's own. */
const COPY = /^pglite-(?:[a-z][a-z0-9-]*-)?\d{4}(?:-without-\d{4})?\.tar\.gz$/;
/** One that was not finished, as the server stopped. */
const UNFINISHED = /^pglite-(?:[a-z][a-z0-9-]*-)?\d{4}(?:-without-\d{4})?\.tar\.gz\.part$/;

interface Copy {
  readonly name: string;
  readonly at: number;
}

/** Those that nobody needs any more. */
export function oldAmong(copies: ReadonlyArray<Copy>, now: number): ReadonlyArray<string> {
  const newest = copies.toSorted((one, other) => other.at - one.at);
  const kept = new Set(newest.slice(0, LAST));
  const days = new Set<number>();
  for (const copy of newest.filter(({ at }) => at > now - DAYS * DAY)) {
    const day = Math.floor(copy.at / DAY);
    if (!days.has(day)) {
      days.add(day);
      kept.add(copy);
    }
  }
  return newest.filter((copy) => !kept.has(copy)).map(({ name }) => name);
}

/** All copies that are in a folder. */
export const copiesIn = Effect.fn("copiesIn")(function* (folder: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const names = (yield* fs.exists(folder)) ? yield* fs.readDirectory(folder) : [];
  return yield* Effect.forEach(
    names.filter((name) => COPY.test(name)),
    (name) =>
      Effect.map(fs.stat(path.join(folder, name)), ({ mtime }) => ({
        name,
        // Without a time it counts as new, and stays.
        at: Option.match(mtime, { onNone: () => Infinity, onSome: (at) => at.getTime() }),
      })),
  );
});

/** Deletes old copies of the database from a folder. */
export const dropOldCopies = Effect.fn("dropOldCopies")(function* (folder: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  if (!(yield* fs.exists(folder))) {
    return;
  }
  const names = yield* fs.readDirectory(folder);
  const copies = yield* copiesIn(folder);
  const old = [...names.filter((name) => UNFINISHED.test(name)), ...oldAmong(copies, yield* Clock.currentTimeMillis)];
  yield* Effect.forEach(old, (name) => fs.remove(path.join(folder, name)), { discard: true });
  if (old.length > 0) {
    yield* Effect.logInfo("Deleted old copies of the database", { row: old.join(", ") });
  }
});
