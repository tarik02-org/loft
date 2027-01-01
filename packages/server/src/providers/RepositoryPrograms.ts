import type { ReleaseNotes } from "@loft/domain/Updatable";
import type { ReleaseInfo } from "@loft/domain/Update";
import type { HarnessRepository } from "@loft/domain/Harness";
import type { NotFound, Rejected } from "@loft/domain/error";
import type { GivenProgram } from "@loft/plugin/server/Harnesses";
import type { SetupFailed } from "@loft/plugin/server/Setup";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";

export interface ProgramRelease {
  readonly tag: string;
  readonly names: ReadonlyArray<string>;
  readonly notes?: ReleaseNotes | undefined;
  readonly release?: ReleaseInfo | undefined;
}

/** Programs that people have named a repository for, whose releases have them. */
export class RepositoryPrograms extends Context.Service<
  RepositoryPrograms,
  {
    /** The newest release that is for everybody, and what files it has. */
    readonly newest: (
      repository: Pick<HarnessRepository, "address" | "credential">,
    ) => Effect.Effect<ProgramRelease, NotFound | Rejected>;
    /** Gets that of a release, and has it here until the scope closes. `name` is what the program is called in an archive. */
    readonly get: (
      repository: HarnessRepository,
      tag: string,
      name: string,
      tell: (part: number) => void,
    ) => Effect.Effect<GivenProgram, SetupFailed, Scope.Scope>;
  }
>()("@loft/server/providers/RepositoryPrograms") {}
