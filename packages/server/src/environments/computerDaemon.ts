import { packagedDaemon } from "@earendil-works/pi-env";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import type { Hello } from "./linkWords.ts";

// Maps, as an object also has what anybody may ask it for by the name of `constructor`.
const PLATFORMS: ReadonlyMap<string, "linux" | "darwin" | "windows"> = new Map([
  ["linux", "linux"],
  ["macos", "darwin"],
  ["windows", "windows"],
]);
const ARCHITECTURES: ReadonlyMap<string, "x64" | "arm64"> = new Map([
  ["x86_64", "x64"],
  ["aarch64", "arm64"],
]);

/** Finds Pi's daemon for a computer, and its hash. Nothing if there is none for such a one. */
export const makeDaemonOf = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const digest = yield* Digest.Digest;
  return Effect.fnUntraced(function* ({ system, arch }: Pick<Hello, "system" | "arch">) {
    const [platform, architecture] = [PLATFORMS.get(system), ARCHITECTURES.get(arch)];
    if (platform === undefined || architecture === undefined) {
      return undefined;
    }
    const bytes = Effect.orDie(fs.readFile(packagedDaemon({ platform, arch: architecture })));
    const hash = Effect.orDie(Effect.flatMap(bytes, (all) => digest.digestHex(Digest.sha256, all)));
    return { bytes, hash: yield* Effect.cached(hash) };
  });
});
export type ComputerDaemon = NonNullable<Effect.Success<ReturnType<Effect.Success<typeof makeDaemonOf>>>>;
