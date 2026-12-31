import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Queue from "effect/Queue";

/** In characters. Then the file begins anew, and the one before stays beside it. */
const LARGEST = 10_000_000;

/**
 * A file for all that a service says, as not each system keeps that. Answers with how something is said into it, for who
 * cannot wait. All of it is there once the scope has closed.
 */
export const openLogFile = Effect.fn("openLogFile")(function* (path: string, largest = LARGEST) {
  const fs = yield* FileSystem.FileSystem;
  const said = yield* Queue.unbounded<string>();
  let size = yield* Effect.orElseSucceed(
    Effect.map(fs.stat(path), (stat) => Number(stat.size)),
    () => 0,
  );
  const write = (texts: ReadonlyArray<string>) =>
    Effect.gen(function* () {
      if (size > largest) {
        yield* fs.rename(path, `${path}.before`);
        size = 0;
      }
      const text = texts.join("");
      yield* fs.writeFileString(path, text, { flag: "a", mode: 0o600 });
      size += text.length;
    }).pipe(
      // A full disk is no reason to end.
      Effect.ignore,
    );
  yield* Effect.addFinalizer(() => Effect.flatMap(Queue.clear(said), write));
  yield* Effect.uninterruptibleMask((restore) => Effect.flatMap(restore(Queue.takeAll(said)), write)).pipe(
    Effect.forever,
    Effect.forkScoped,
  );
  return (text: string) => {
    Queue.offerUnsafe(said, text);
  };
});
