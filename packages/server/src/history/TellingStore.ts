import type { EngineSessionId } from "@loft/domain/Engine";
import type { Stored } from "@loft/database/Store";
import { BranchId } from "@loft/domain/Thread";
import type { ThreadId } from "@loft/domain/Thread";
import * as Context from "effect/Context";
import * as Schema from "effect/Schema";

import type { TurnKey } from "./TurnStore.ts";

export const Told = Schema.Struct({
  branchId: BranchId,
  position: Schema.Int,
  nativeId: Schema.NullOr(Schema.String),
  /** Of a message, what it was sent as. */
  messageId: Schema.NullOr(Schema.String),
});
export type Told = typeof Told.Type;

/** Where the things are that sessions of engines told, by the names that they have for them, and the table `fork_points`. */
export class TellingStore extends Context.Service<
  TellingStore,
  {
    /** Where the items are that a session has told, by those of these names that it told already. */
    readonly known: (sessionId: EngineSessionId, names: ReadonlyArray<string>) => Stored<ReadonlyMap<string, number>>;
    /** The same for one that its branch shows, whoever told it: it may have taken up another session. */
    readonly placeOf: (sessionId: EngineSessionId, branchId: BranchId, name: string) => Stored<number | undefined>;
    /** What was told in a turn, by the branch it was written on. */
    readonly toldIn: (id: ThreadId, turn: TurnKey) => Stored<ReadonlyArray<Told>>;
    /** Says where another session can take this one up; the first name for a place stays. */
    readonly addForkPoint: (
      sessionId: EngineSessionId,
      branchId: BranchId,
      position: number,
      name: string,
    ) => Stored<void>;
  }
>()("@loft/server/history/TellingStore") {}
