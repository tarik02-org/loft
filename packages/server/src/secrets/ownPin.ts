import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import { DataDirectory } from "../site/DataDirectory.ts";

/**
 * The hash of the key with which this Loft answers TLS, as a file in the data folder. An app on the same computer reads
 * it there, and so tells this Loft from any other program that has taken its port meanwhile. It is no secret.
 */
const pinFile = Effect.gen(function* () {
  return (yield* Path.Path).join((yield* DataDirectory).path, "own-tls.pin");
});

export const writePin = Effect.fn("writePin")(function* (pin: string) {
  yield* (yield* FileSystem.FileSystem).writeFileString(yield* pinFile, pin, { mode: 0o600 });
});

export const readPin = Effect.gen(function* () {
  return Option.getOrUndefined(yield* Effect.option((yield* FileSystem.FileSystem).readFileString(yield* pinFile)));
});
