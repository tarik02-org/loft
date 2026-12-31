import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schedule from "effect/Schedule";

/**
 * Moves a folder that was just written. On Windows nobody can while something reads in it, as what looks for viruses does
 * with new files, so there it is tried again for some seconds.
 */
export const moveFolder = Effect.fn("moveFolder")(function* (from: string, to: string) {
  const fs = yield* FileSystem.FileSystem;
  yield* fs.rename(from, to).pipe(
    Effect.retry({
      while: ({ reason }) => reason._tag === "PermissionDenied" || reason._tag === "Busy",
      schedule: Schedule.spaced("200 millis"),
      times: 50,
    }),
  );
});
