import { EngineSessionId, EngineId } from "@loft/domain/Engine";
import type { Stored } from "@loft/database/Store";
import { BranchId, ThreadId } from "@loft/domain/Thread";
import { ModelId, Effort } from "@loft/domain/Model";
import type { Speed } from "@loft/domain/Model";
import { ProjectId } from "@loft/domain/Project";
import { Setup } from "@loft/domain/Profile";
import * as Context from "effect/Context";
import * as Schema from "effect/Schema";

import { StoredSpeed } from "./StoredSpeed.ts";

const session = {
  id: EngineSessionId,
  /** None once the thread is gone, and for one that is of no thread. */
  threadId: Schema.NullOr(ThreadId),
  branchId: Schema.NullOr(BranchId),
  engine: EngineId,
  /** What the engine calls it; none until it has it. */
  native: Schema.NullOr(Schema.String),
  /** Up to where it knows what was said, and what plugins put there. */
  seen: Schema.Int,
  told: Schema.Int,
  /** After which position it knows all by itself, and not because it was told. */
  began: Schema.Int,
  /** Of what it was only told since, the first and the last positions. */
  missed: Schema.Array(Schema.Tuple([Schema.Int, Schema.Int])),
  isLost: Schema.Boolean,
  /** Whether it has still to be told what it missed. */
  owes: Schema.Boolean,
};
/** A session as it goes on, without what was chosen for it. */
export const Session = Schema.Struct(session);
export type Session = typeof Session.Type;

export const StoredSession = Schema.Struct({
  ...session,
  model: Schema.NullOr(ModelId),
  effort: Schema.NullOr(Effort),
  speed: StoredSpeed,
  setup: Schema.NullOr(Setup),
  /** Of one of no thread: nobody needs it after that. In milliseconds since the epoch. */
  keptUntil: Schema.NullOr(Schema.Finite),
});
export type StoredSession = typeof StoredSession.Type;

export const Telling = Schema.Struct({
  threadId: ThreadId,
  projectId: ProjectId,
  branchId: BranchId,
  /** The position of the last thing that it has told; 0 if there is none. */
  last: Schema.Int,
});
/** A session that tells what happens, and where. */
export type Telling = typeof Telling.Type;

export const LastSaid = Schema.Struct({
  position: Schema.Int,
  /** Who said it; none if its session was forgotten. */
  sessionId: Schema.NullOr(EngineSessionId),
  engine: Schema.NullOr(EngineId),
  harness: Schema.NullOr(Schema.String),
  native: Schema.NullOr(Schema.String),
  isLost: Schema.NullOr(Schema.Boolean),
  /** Where another session can take that up. */
  at: Schema.NullOr(Schema.String),
  /** What was chosen for it, and the name of the profile that this was by. */
  model: Schema.NullOr(ModelId),
  effort: Schema.NullOr(Effort),
  speed: StoredSpeed,
  profile: Schema.NullOr(Schema.String),
});
/** The last thing that was said or done in a branch, by whom, and where another session can take that up. */
export type LastSaid = typeof LastSaid.Type;

export const OldSession = Schema.Struct({
  id: EngineSessionId,
  seen: Schema.Int,
  told: Schema.Int,
  /** How many tokens it took in the model's context at the end, as far as it is known. */
  context: Schema.NullOr(Schema.Int),
});
/** One that could go on again. */
export type OldSession = typeof OldSession.Type;

export const Choice = Schema.Struct({
  threadId: Schema.NullOr(ThreadId),
  engine: EngineId,
  /** None if nothing was chosen before. */
  model: Schema.NullOr(ModelId),
  effort: Schema.NullOr(Effort),
  speed: StoredSpeed,
  /** Whether all else of the profile is as the one that was asked about. */
  isSetSo: Schema.Boolean,
});
/** What was chosen for a session. */
export type Choice = typeof Choice.Type;

/** Who remembers a session. */
export interface SessionKeeper {
  readonly engine: EngineId;
  /** The program that somebody signed in to which has it, by its name; `null` if Loft has it. */
  readonly harness: string | null;
}

export interface AddSession extends SessionKeeper {
  readonly threadId: ThreadId;
  readonly branchId: BranchId;
  readonly told: number;
  readonly began: number;
}

/**
 * The table `engine_sessions`: an engine's own memory of a branch, see `docs/internals/harnesses.md`. It is here as the
 * history is the lowest that needs it.
 */
export class SessionStore extends Context.Service<
  SessionStore,
  {
    readonly all: Stored<ReadonlyArray<StoredSession>>;
    readonly get: (id: EngineSessionId) => Stored<Session | undefined>;
    /** The one of a branch that had the word last. */
    readonly last: (branchId: BranchId) => Stored<Session | undefined>;
    /** A branch's last one there that is not lost, if no other has said anything since what it has seen. */
    readonly goingOn: (branchId: BranchId, keeper: SessionKeeper) => Stored<Pick<Session, "id" | "native"> | undefined>;
    /** Those of a branch that are still there, the last one first. */
    readonly resumable: (branchId: BranchId, keeper: SessionKeeper) => Stored<ReadonlyArray<OldSession>>;
    /** Until when the provider keeps what the last one of a branch asked it, in milliseconds since the epoch, if that is known. */
    readonly cachedUntil: (branchId: BranchId, engine: EngineId) => Stored<number | undefined>;
    readonly lastSaid: (branchId: BranchId) => Stored<LastSaid | undefined>;
    /** Whether it is the first that its thread ever had, and the thread is no fork. */
    readonly isFirst: (id: EngineSessionId) => Stored<boolean>;
    /** Nothing if the session or its thread is gone. */
    readonly telling: (id: EngineSessionId) => Stored<Telling | undefined>;
    /**
     * Those that nobody needs any more: of threads that are gone, of none, and what a thread had before it was cleaned up.
     * Broken ones are left out, and stay.
     */
    readonly gone: Stored<ReadonlyArray<Pick<Session, "id" | "engine" | "native">>>;

    readonly setCachedUntil: (id: EngineSessionId, at: number) => Stored<void>;
    /** It knows all that its thread has. Nothing if the thread is gone. */
    readonly add: (session: AddSession) => Stored<EngineSessionId | undefined>;
    /** Adds one of no thread, which nobody needs after a while. */
    readonly addAside: (engine: EngineId) => Stored<EngineSessionId>;
    /**
     * Has an old one have the word again: what came until a position it has missed. Nothing is chosen for it, as what it
     * had is not what the thread had last. Answers what its engine calls it.
     */
    readonly returnTo: (
      id: EngineSessionId,
      missed: { readonly upTo: number; readonly owes: boolean },
    ) => Stored<string | undefined>;
    readonly setNative: (id: EngineSessionId, native: string) => Stored<void>;
    readonly setSeen: (id: EngineSessionId, position: number) => Stored<void>;
    readonly setTold: (id: EngineSessionId, position: number) => Stored<void>;
    /** It was told what it missed. */
    readonly settle: (id: EngineSessionId) => Stored<void>;
    /** Has it be told again what it was told since the turn before the last one began. Answers from where on. */
    readonly tellAgain: (id: EngineSessionId) => Stored<number>;
    /** It knows by itself what another one did. */
    readonly inherit: (sessions: { readonly to: EngineSessionId; readonly from: EngineSessionId }) => Stored<void>;
    /** The engine does not have it any more, whichever sessions go by it. */
    readonly lose: (engine: EngineId, native: string) => Stored<void>;
    readonly remove: (id: EngineSessionId) => Stored<void>;
    /** Its engine has forgotten it. Of a thread that is there it stays, as who has said what. */
    readonly forgotten: (id: EngineSessionId) => Stored<void>;
    /** All that an engine has goes: agents go on in a new session, which gets a record of what the thread shows. */
    readonly forgetEngine: (engine: EngineId) => Stored<void>;

    /** Of a new session, what the one of the thread before it had. */
    readonly choice: (id: EngineSessionId, setup: Setup | null) => Stored<Choice | undefined>;
    readonly setChoice: (
      id: EngineSessionId,
      choice: {
        readonly model: ModelId;
        readonly effort: Effort | null;
        readonly speed?: Speed;
        readonly setup: Setup | null;
      },
    ) => Stored<void>;
  }
>()("@loft/server/history/SessionStore") {}
