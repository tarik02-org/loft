import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import type { Hello } from "./linkWords.ts";
import { daemonName, SupportPrograms } from "./SupportPrograms.ts";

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
export const makeDaemonOf = Effect.fn("makeDaemonOf")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const support = yield* SupportPrograms;
  return Effect.fnUntraced(function* ({ system, arch }: Pick<Hello, "system" | "arch">) {
    const [platform, architecture] = [PLATFORMS.get(system), ARCHITECTURES.get(arch)];
    if (platform === undefined || architecture === undefined) {
      return undefined;
    }
    const name = daemonName({ platform, arch: architecture });
    const hash = yield* support.sha256(name);
    const bytes = Effect.flatMap(support.soon(name), (file) => Effect.orDie(fs.readFile(file)));
    return hash === undefined ? undefined : { hash, bytes, ahead: support.ahead(name) };
  });
});
export type ComputerDaemon = NonNullable<Effect.Success<ReturnType<Effect.Success<ReturnType<typeof makeDaemonOf>>>>>;
