import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Semaphore from "effect/Semaphore";

import { ElectronApp } from "./electron/ElectronApp.ts";
import { readKept, writeKept } from "./Kept.ts";
import type { Kept } from "./Kept.ts";
import { KeptStore } from "./KeptStore.ts";

export const makeKeptStore = Effect.fn("makeKeptStore")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const folder = yield* (yield* ElectronApp).dataFolder;
  const file = path.join(folder, "shell.json");
  const scope = yield* Effect.scope;
  const turn = yield* Semaphore.make(1);

  const kept = yield* Ref.make(readKept(Option.getOrUndefined(yield* Effect.option(fs.readFileString(file)))));
  const written = yield* Ref.make(yield* Ref.get(kept));

  /** Writes what there is by now, and nothing if somebody else has. */
  const write = Effect.gen(function* () {
    const now = yield* Ref.get(kept);
    if (now === (yield* Ref.get(written))) {
      return;
    }
    yield* fs.makeDirectory(folder, { recursive: true });
    // Aside first, so that a shell that ends in the middle leaves the one before.
    yield* fs.writeFileString(`${file}.new`, writeKept(now));
    yield* fs.rename(`${file}.new`, file);
    yield* Ref.set(written, now);
  }).pipe(
    Effect.catchTag("PlatformError", (error) => Effect.logError("What the shell remembers was not written", { error })),
    Effect.uninterruptible,
    (writing) => turn.withPermit(writing),
  );
  yield* Effect.addFinalizer(() => write);

  const now = Ref.get(kept);
  const changeInStore = Effect.fn("KeptStore.change")((change: (before: Kept) => Kept) =>
    Effect.andThen(Ref.update(kept, change), Effect.asVoid(Effect.forkIn(write, scope))),
  );

  return KeptStore.of({ now, change: changeInStore });
});

export const KeptStoreLive = Layer.effect(KeptStore, makeKeptStore());
