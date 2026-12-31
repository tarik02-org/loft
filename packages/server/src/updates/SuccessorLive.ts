import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import { ServerUrl } from "../site/serverUrl.ts";
import { BundleAbout, NAME } from "../site/BundleAbout.ts";
import { DataDirectory } from "../site/DataDirectory.ts";
import { BESIDE, FAILED, Failed, tellLauncher, VERSIONS } from "../site/launching.ts";
import { Successor } from "./Successor.ts";

const decodeAbout = Schema.decodeEffect(BundleAbout);
const decodeFailed = Schema.decodeEffect(Failed);

export const makeSuccessor = Effect.fn("makeSuccessor")(function* (
  { isLaunched, own }: Pick<Successor["Service"], "isLaunched" | "own">,
  tell: (version: string) => Effect.Effect<void>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const folder = path.join((yield* DataDirectory).path, VERSIONS);
  let started: string | undefined;
  const failed = Effect.option(
    Effect.flatMap(fs.readFileString(path.join(folder, FAILED)), (text) => decodeFailed(text)),
  ).pipe(Effect.map(Option.getOrUndefined));
  return Successor.of({
    isLaunched,
    own,
    folder,
    inTurn: yield* Semaphore.make(1),
    start: Effect.fn("Successor.start")(function* (version) {
      // One that did not get well may be tried again.
      yield* Effect.orDie(fs.remove(path.join(folder, FAILED), { force: true }));
      started = version;
      yield* tell(version);
    }),
    going: Effect.map(failed, (last) => (last?.version === started ? undefined : started)),
    failed,
  });
});

export const SuccessorLive = Layer.effect(
  Successor,
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const isLaunched = Option.isSome(yield* Effect.orDie(Config.option(Config.String(BESIDE))));
    const baseUrl = (yield* ServerUrl) ?? import.meta.url;
    const about = yield* Effect.option(
      path.fromFileUrl(new URL(`../${NAME}`, baseUrl)).pipe(
        Effect.flatMap((file) => fs.readFileString(file)),
        Effect.flatMap((text) => decodeAbout(text)),
      ),
    );
    return yield* makeSuccessor({ isLaunched, own: Option.getOrUndefined(about) }, (version) =>
      tellLauncher({ _tag: "Start", version }),
    );
  }),
);
