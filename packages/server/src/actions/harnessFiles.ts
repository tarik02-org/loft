import type { EnvironmentId } from "@loft/domain/Environment";
import type { HarnessFiles, HarnessRepository } from "@loft/domain/Harness";
import { platformIn } from "@loft/plugin/server/HarnessHome";
import * as Effect from "effect/Effect";

import { Catalog } from "../catalog/Catalog.ts";
import { EnvironmentPrograms } from "../environments/EnvironmentPrograms.ts";
import { filesFor } from "../providers/releaseFiles.ts";
import { RepositoryPrograms } from "../providers/RepositoryPrograms.ts";

/** What `HarnessHome` finds out of a host as well. */
const SYSTEM = `libc=; for one in /lib/ld-musl-*; do [ -e "$one" ] && libc=musl; done; echo "$(uname -s) $(uname -m) $libc"`;
const NAMES: Readonly<Record<string, string>> = { linux: "Linux", darwin: "macOS" };

/** What the newest release of a repository has for a program that is to run on a host. */
export const harnessFiles = Effect.fn("harnessFiles")(function* ({
  environmentId,
  ...repository
}: { readonly environmentId: EnvironmentId } & Pick<HarnessRepository, "address" | "credential">) {
  const environment = yield* (yield* Catalog).environment(environmentId);
  const { printedBy } = yield* EnvironmentPrograms;
  const [{ tag, names }, said] = yield* Effect.all(
    [
      (yield* RepositoryPrograms).newest(repository),
      // Without it a person chooses by themselves.
      Effect.orElseSucceed(printedBy(environment, ["sh", "-c", SYSTEM]), () => undefined),
    ],
    { concurrency: 2 },
  );
  const platform = said === undefined ? undefined : platformIn(said.trimEnd());
  const [system = "", machine = ""] = platform?.split("-") ?? [];
  const found: HarnessFiles = {
    release: tag,
    system: platform === undefined ? null : `${NAMES[system] ?? system} ${machine}`,
    ...filesFor(names, tag, platform),
  };
  return found;
});
