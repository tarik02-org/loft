import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { Brought } from "./Brought.ts";
import type { Place } from "./place.ts";
import { ProgramAbout, readAbout } from "./ProgramAbout.ts";
import { replaceProgram } from "./swapProgram.ts";

const encodeAbout = Schema.encodeEffect(ProgramAbout);

export const stageProgram = Effect.fnUntraced(function* (place: Place) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const brought = yield* Brought;
  const { version } = brought.about;
  const aboutInstalled = readAbout(fs, place.about);
  const isNewer = (than: DateTime.Utc | null | undefined) =>
    than === null || than === undefined || DateTime.isGreaterThan(brought.about.built, than);

  const putProgram = Effect.fnUntraced(function* (program: string, about: string) {
    // Aside first, so that nobody starts half of it.
    // Not as a copy: that has the mark of a download too, by which macOS and Windows refuse to start it without the app.
    yield* Stream.run(fs.stream(brought.program), fs.sink(`${program}.new`));
    yield* fs.chmod(`${program}.new`, 0o755);
    yield* fs.rename(`${program}.new`, program);
    yield* fs.writeFileString(about, yield* Effect.orDie(encodeAbout(brought.about)));
  });

  /** Has what waits in `next` be this program. */
  const putNext = Effect.gen(function* () {
    yield* fs.remove(place.next, { recursive: true, force: true });
    yield* fs.makeDirectory(place.next, { recursive: true });
    yield* putProgram(place.nextProgram, place.nextAbout);
  });
  /** Has the service start this program from its next start on. */
  const putInPlace = Effect.gen(function* () {
    yield* putNext;
    yield* replaceProgram(place, { program: place.nextProgram, about: place.nextAbout });
    yield* fs.remove(place.next, { recursive: true, force: true });
  }).pipe(Effect.provideService(FileSystem.FileSystem, fs));

  const prepareUpdate = Effect.gen(function* () {
    const from = path.join(place.coming, version);
    yield* fs.remove(place.coming, { recursive: true, force: true });
    yield* fs.makeDirectory(place.coming, { recursive: true });
    yield* brought.unpack(from);
    yield* putNext;
    yield* fs.remove(place.failed, { force: true });
    return { version, from };
  });

  return {
    version,
    aboutInstalled,
    isNewer,
    install: putProgram(place.program, place.about),
    putInPlace,
    prepareUpdate,
  };
});
