import type { Stored } from "@loft/database/Store";
import { ProjectId } from "@loft/domain/Project";
import { ThreadId } from "@loft/domain/Thread";
import * as Context from "effect/Context";
import * as Schema from "effect/Schema";

export const Rest = Schema.Struct({
  id: ThreadId,
  projectId: ProjectId,
  /** When something happened there last, in milliseconds since the epoch. */
  updatedAt: Schema.Finite,
  /** Whether its agent or a command of it runs, or it asks the person something. */
  isBusy: Schema.Boolean,
  /** Whether its agent works, or is about to. */
  isWorking: Schema.Boolean,
  /** Whether nobody has looked at how its agent ended. */
  isNew: Schema.Boolean,
  parentId: Schema.NullOr(ThreadId),
  /** When a person settled it, when they last reopened it or wrote there, and whether it stays open until they do. */
  closedAt: Schema.NullOr(Schema.Finite),
  reopenedAt: Schema.NullOr(Schema.Finite),
  isKeptOpen: Schema.Boolean,
  /** Whether it goes on only once the person has answered. */
  needsPerson: Schema.Boolean,
  /** Whether its agent asks something that it goes on without. */
  asksAside: Schema.Boolean,
  /** Whether its last turn failed, unless a person has settled it. */
  hasFailed: Schema.Boolean,
  /** Whether it was cleaned up, and nothing has happened since. */
  isClean: Schema.Boolean,
});
/** How a thread rests. */
export type Rest = typeof Rest.Type;

/** What of an old thread nobody needs: `docs/internals/history.md`. */
export class OldThreadStore extends Context.Service<
  OldThreadStore,
  {
    readonly all: Stored<ReadonlyArray<Rest>>;
    /**
     * Deletes the output of its commands and terminals and long results of its other tools, and has it go on in a new
     * session. Nothing happens if something happened there within so many days, or another server was first.
     */
    readonly clean: (id: ThreadId, days: number) => Stored<void>;
  }
>()("@loft/server/threads/OldThreadStore") {}
