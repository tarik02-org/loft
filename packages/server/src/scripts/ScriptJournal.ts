import type { CallId } from "@loft/domain/CallId";
import type { Stored } from "@loft/database/Store";
import type * as Thread from "@loft/domain/Thread";
import * as Context from "effect/Context";
import type * as Schema from "effect/Schema";

import type { CallAnswer, MadeCall, ScriptStart } from "./ScriptVm.ts";

/** A script is the call that runs it. */
export interface ScriptId {
  readonly threadId: Thread.ThreadId;
  readonly callId: CallId;
}

/** What is kept of a script, enough to run it again up to where it was. */
export interface ScriptRecord {
  readonly start: ScriptStart;
  readonly made: ReadonlyArray<MadeCall>;
  /** In the order in which the script got them. */
  readonly answers: ReadonlyArray<CallAnswer>;
}

/**
 * The tables `scripts` and `script_calls`: what scripts have done, until their result is a part of the conversation. A call is written before it is made, and an
 * answer before the script gets it, so nothing has happened that is not known here.
 */
export class ScriptJournal extends Context.Service<
  ScriptJournal,
  {
    /** Every row of both. */
    readonly all: Stored<unknown>;
    /** Begins a script, or answers with what there is of it: nothing for one that a version before this had begun. */
    readonly open: (id: ScriptId, start: ScriptStart) => Stored<ScriptRecord | undefined>;
    readonly made: (id: ScriptId, calls: ReadonlyArray<MadeCall>) => Stored<void>;
    /** `after` is how many it has got before. */
    readonly answered: (id: ScriptId, answers: ReadonlyArray<CallAnswer>, after: number) => Stored<void>;
    /** Writes all of a script anew, for what is to be hidden in it from now on. */
    readonly hide: (id: ScriptId, hidden: (value: Schema.Json) => Schema.Json) => Stored<void>;
    /** Nothing for a call that is no script. */
    readonly find: (id: ScriptId) => Stored<ScriptRecord | undefined>;
    readonly forget: (id: ScriptId) => Stored<void>;
  }
>()("@loft/server/scripts/ScriptJournal") {}
