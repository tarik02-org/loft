import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import { clustered } from "../cluster/config.ts";
import { BundleAbout, NAME } from "../site/BundleAbout.ts";
import { DataDirectory } from "../site/DataDirectory.ts";
import { BESIDE, FAILED, failuresAt, tellLauncher, VERSIONS } from "../site/launching.ts";
import { Successor } from "./Successor.ts";

const decodeAbout = Schema.decodeEffect(BundleAbout);

export const makeSuccessor = Effect.fn("makeSuccessor")(function* (
  { isLaunched, isClustered, own }: Pick<Successor["Service"], "isClustered" | "isLaunched" | "own">,
  tell: (version: string) => Effect.Effect<void>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const folder = path.join((yield* DataDirectory).path, VERSIONS);
  let started: string | undefined;
  const { failed, clearFor } = failuresAt(fs, path.join(folder, FAILED));

  const inTurn = yield* Semaphore.make(1);

  const start = Effect.fn("Successor.start")(function* (version: string) {
    // One that did not get well may be tried again.
    yield* Effect.orDie(clearFor(version));
    started = version;
    yield* tell(version);
  });

  const going = Effect.map(failed, (last) => (last?.version === started ? undefined : started));

  return Successor.of({ isLaunched, isClustered, own, folder, inTurn, start, going, failed });
});

export const SuccessorLive = Layer.effect(
  Successor,
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const isLaunched = Option.isSome(yield* Effect.orDie(Config.option(Config.String(BESIDE))));
    const isClustered = yield* Effect.orDie(clustered);
    const about = yield* Effect.option(
      path.fromFileUrl(new URL(`../${NAME}`, import.meta.url)).pipe(
        Effect.flatMap((file) => fs.readFileString(file)),
        Effect.flatMap((text) => decodeAbout(text)),
      ),
    );
    return yield* makeSuccessor({ isLaunched, isClustered, own: Option.getOrUndefined(about) }, (version) =>
      tellLauncher({ _tag: "Start", version }),
    );
  }),
);
