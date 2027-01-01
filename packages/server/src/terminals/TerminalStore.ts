import type { CallId } from "@loft/domain/CallId";
import type { Stored } from "@loft/database/Store";
import * as Terminal from "@loft/domain/Terminal";
import { EnvironmentId, Target } from "@loft/domain/Environment";
import { ProjectId } from "@loft/domain/Project";
import type { ThreadId } from "@loft/domain/Thread";
import * as Context from "effect/Context";
import * as Schema from "effect/Schema";

import type { Chunk } from "../secrets/mask.ts";

export const StoredTerminal = Schema.Struct({
  ...Terminal.Terminal.fields,
  /** None for one of a plugin, which is on Loft's own server. */
  environmentId: Schema.NullOr(EnvironmentId),
  /** None for that either, nor for one in which a person signs in to a program. */
  projectId: Schema.NullOr(ProjectId),
  /** None for the home folder. */
  cwd: Schema.NullOr(Schema.String),
  /** None for a shell. */
  command: Schema.NullOr(Schema.String),
  /** The path of the shell; none for Bash with a command, and for that of the user without one. */
  shell: Schema.NullOr(Schema.String),
  /** Whether its command reads what is typed. */
  readsInput: Schema.Boolean,
  /** What its environment knows it by, once it was started there. */
  keptId: Schema.NullOr(Schema.String),
  /** A repeatable plugin call may follow this operation but must never send a second start. */
  operation: Schema.NullOr(
    Schema.Struct({ detail: Schema.String, target: Target, deadline: Schema.NullOr(Schema.Finite) }),
  ),
  /** What it was given of credentials, while it runs. */
  sealed: Schema.NullOr(Schema.Uint8Array),
  /** Nothing runs in it: Loft writes there itself. */
  isLog: Schema.Boolean,
});
export type StoredTerminal = typeof StoredTerminal.Type;

export type AddTerminal = Omit<StoredTerminal, "state" | "exitCode" | "keptId" | "operation"> & {
  readonly operation?: StoredTerminal["operation"];
};
/** What is left out stays. */
export type TerminalChange = Partial<
  Pick<StoredTerminal, "state" | "exitCode" | "keptId" | "cwd" | "shell" | "sealed">
>;

/** The tables `terminals`, `terminal_output` and `terminal_followers`. */
export class TerminalStore extends Context.Service<
  TerminalStore,
  {
    /** Every row, and of the output only how much there is by where it begins. */
    readonly all: Stored<{
      readonly terminals: ReadonlyArray<StoredTerminal>;
      readonly output: ReadonlyArray<{
        readonly id: Terminal.TerminalId;
        readonly start: number;
        readonly size: number;
      }>;
    }>;
    readonly get: (id: Terminal.TerminalId) => Stored<StoredTerminal | undefined>;
    /** Those that run and that no server follows. Without broken ones, as a server begins with these. */
    readonly unfollowed: Stored<ReadonlyArray<StoredTerminal>>;
    /** Has one that ended run again, held by this server at once: one that runs and that nobody follows is another's to end. */
    readonly reopen: (id: Terminal.TerminalId, server: string) => Stored<void>;
    /** Has this server follow it, unless another one does. Answers whether it is this one now, for a few seconds. */
    readonly hold: (id: Terminal.TerminalId, server: string) => Stored<boolean>;
    /**
     * Has it go on with all that it holds, or with this one, and answers with these. Also with one that a person stopped
     * where its environment did not answer: it may print yet.
     */
    readonly renew: (server: string, id?: Terminal.TerminalId) => Stored<ReadonlyArray<Terminal.TerminalId>>;
    readonly letGo: (id: Terminal.TerminalId, server: string) => Stored<void>;
    /** As all lists here, in the order in which they were started. */
    readonly runningIn: (id: EnvironmentId) => Stored<ReadonlyArray<Terminal.RunningProgram>>;
    readonly ofProject: (id: ProjectId) => Stored<ReadonlyArray<StoredTerminal>>;
    readonly ofThread: (id: ThreadId) => Stored<ReadonlyArray<StoredTerminal>>;
    /** The one of a call of an agent. */
    readonly ofCall: (id: ThreadId, callId: CallId) => Stored<StoredTerminal | undefined>;
    /** Held by this server. Answers whether it was added: a call of an agent has one, however often it runs. */
    readonly add: (terminal: AddTerminal, server: string) => Stored<boolean>;
    /** At most one winner, before sending a plugin terminal start. Never cleared, including on loss of the reply. */
    readonly claimLaunch: (id: Terminal.TerminalId, server: string) => Stored<boolean>;
    /** A follower may acknowledge or finish only while it holds this operation. An explicit stop needs no hold. */
    readonly updateOperation: (
      id: Terminal.TerminalId,
      server: string | null,
      change: { readonly keptId: string } | { readonly state: "lost" | "exited"; readonly exitCode: number | null },
    ) => Stored<boolean>;
    readonly change: (id: Terminal.TerminalId, change: TerminalChange) => Stored<void>;
    readonly remove: (id: Terminal.TerminalId) => Stored<void>;
    /** What those were given that do not run any more. */
    readonly forgetGiven: Stored<void>;

    /** What it printed from there on, in order. */
    readonly output: (id: Terminal.TerminalId, from: number) => Stored<ReadonlyArray<Chunk>>;
    /** Where what it prints next begins. */
    readonly endOf: (id: Terminal.TerminalId) => Stored<number>;
    /** When it printed last, or was started if it has not. Nothing where an earlier version of Loft kept that. */
    readonly printedAt: (id: Terminal.TerminalId) => Stored<number | undefined>;
    /**
     * Keeps what it printed, once, and no more than `most` bytes in all: the oldest goes first. Nothing by a server that
     * does not hold it any more: another one stores the same in other pieces.
     */
    readonly append: (id: Terminal.TerminalId, chunk: Chunk, most: number, server: string) => Stored<void>;
  }
>()("@loft/server/terminals/TerminalStore") {}
