import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { Place } from "./place.ts";
import { ProgramAbout } from "./ProgramAbout.ts";

const decodeAbout = Schema.decodeEffect(ProgramAbout);

/** Puts another program in the place of the one that the service starts, which may run just now. */
export const replaceProgram = Effect.fn("replaceProgram")(function* (
  place: Pick<Place, "program" | "about">,
  by: { readonly program: string; readonly about: string },
) {
  const fs = yield* FileSystem.FileSystem;
  const before = `${place.program}.before`;
  // Windows cannot replace a running launcher. If it still holds the one set aside, its successor isn't running.
  if (yield* Effect.isSuccess(fs.remove(before, { force: true }))) {
    yield* fs.rename(place.program, before);
  }
  yield* fs.rename(by.program, place.program);
  yield* fs.rename(by.about, place.about);
  yield* Effect.ignore(fs.remove(before, { force: true }));
});

/**
 * Has the program that waits in `next` be the one that the service starts from now on, if it is of this version, which has
 * lasted. Another one waits for nothing any more.
 */
export const swapProgram = Effect.fn("swapProgram")(function* (place: Place, version: string) {
  const fs = yield* FileSystem.FileSystem;
  const waiting = yield* Effect.option(Effect.flatMap(fs.readFileString(place.nextAbout), (text) => decodeAbout(text)));
  if (Option.isSome(waiting) && waiting.value.version === version) {
    yield* replaceProgram(place, { program: place.nextProgram, about: place.nextAbout });
  }
  yield* fs.remove(place.next, { recursive: true, force: true });
});
