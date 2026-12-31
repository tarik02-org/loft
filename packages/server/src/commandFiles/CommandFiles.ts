import type { ProjectCommand } from "@loft/domain/ProjectCommand";
import type { ProjectId } from "@loft/domain/Project";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

/**
 * Commands that files in the folders of projects hold for other programs. They come from whoever writes to the
 * repository, so nothing of them happens before a person calls one, and Loft runs nothing that they ask for.
 */
export class CommandFiles extends Context.Service<
  CommandFiles,
  {
    /** As the files are now. Those of an environment that does not answer are left out. */
    readonly of: (id: ProjectId) => Effect.Effect<ReadonlyArray<ProjectCommand>>;
  }
>()("@loft/server/commandFiles/CommandFiles") {}
