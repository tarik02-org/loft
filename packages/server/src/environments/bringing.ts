import * as Effect from "effect/Effect";

import { sandboxPrograms } from "./paths.ts";
import { ProgramFiles, PROGRAMS } from "./ProgramFiles.ts";

/** By how Pi's daemon describes a system. */
const FILES: ReadonlyMap<string, string> = new Map([
  ["linux x86_64", PROGRAMS.loft.files["Linux x86_64"]],
  ["linux aarch64", PROGRAMS.loft.files["Linux aarch64"]],
  ["macos aarch64", PROGRAMS.loft.files["Darwin arm64"]],
  ["macos x86_64", PROGRAMS.loft.files["Darwin x86_64"]],
  ["windows x86_64", PROGRAMS.loft.files["Windows x86_64"]],
  // Windows on ARM runs that too.
  ["windows aarch64", PROGRAMS.loft.files["Windows x86_64"]],
]);

/** What a system says of itself, and where the home folder is there. */
export interface SystemThere {
  readonly os: string;
  readonly arch: string;
  readonly home: string;
}

/** How the program gets there, and is asked whether it is whole. */
interface Ways<E> {
  /** It is a machine that Loft made, and nobody's own computer. */
  readonly isMade: boolean;
  readonly endsWell: (argv: ReadonlyArray<string>) => Effect.Effect<boolean, E>;
  readonly write: (path: string, bytes: Uint8Array) => Effect.Effect<void, E>;
  readonly failed: (detail: string) => E;
}

/** Has the program `loft` of this version be somewhere, and answers with its path there. */
export const makeBringing = Effect.fn("makeBringing")(function* () {
  const own = yield* ProgramFiles;

  return Effect.fn("bring")(function* <E, E2>(
    { os, arch, home }: SystemThere,
    { isMade, endsWell, write, failed }: Ways<E>,
    begins: Effect.Effect<void, E2>,
  ) {
    const name = FILES.get(`${os} ${arch}`);
    const hash = name === undefined ? undefined : (yield* own.hashes("loft"))?.get(name);
    if (name === undefined || hash === undefined) {
      const why =
        name === undefined ? `the program loft isn't available for ${os} on ${arch}` : "this Loft was built without it";
      return yield* Effect.fail(failed(`this needs the program loft there, and ${why}`));
    }
    const folder = isMade ? sandboxPrograms(home) : `${home}/.cache/loft`;
    const path = os === "windows" ? `${home}\\.cache\\loft\\loft-${hash}.exe` : `${folder}/loft-${hash}`;
    // One that is not there, or not whole, says no.
    const isThere = endsWell([path, "ssh", "serve", "--check", hash]);
    if (yield* isThere) {
      return path;
    }
    yield* begins;
    const bytes = yield* Effect.catchTag(own.read(name), "SetupFailed", ({ detail }) =>
      Effect.fail(failed(`this needs the program loft there. ${detail}`)),
    );
    yield* write(path, bytes ?? new Uint8Array());
    return (yield* isThere) ? path : yield* Effect.fail(failed("the program loft was copied there but doesn't start"));
  });
});
