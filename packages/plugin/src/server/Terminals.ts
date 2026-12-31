import type { Terminal, TerminalId } from "@loft/domain/Terminal";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export class TerminalNotOpened extends Schema.TaggedError<TerminalNotOpened>()("TerminalNotOpened", {
  detail: Schema.String,
}) {
  override get message(): string {
    return this.detail;
  }
}

/** A program on Loft's own server, in a terminal. */
export interface OwnTerminal {
  /** A new one, which the plugin keeps: a UUID. */
  readonly id: TerminalId;
  readonly title: string;
  /** For `bash`. Others on the server see it in the list of processes. */
  readonly command: string;
}

/**
 * Programs on Loft's own server that a person works with in a terminal: `TerminalScreen` of the kit shows one by its ID.
 * They run on without Loft, so an update ends none of them. Where the server's container is replaced, they are lost. No
 * agent can reach one, and nobody ends one but the plugin.
 */
export class Terminals extends Context.Service<
  Terminals,
  {
    /** Answers once the program runs. */
    readonly open: (terminal: OwnTerminal) => Effect.Effect<void, TerminalNotOpened>;
    /** Nothing for one that was closed. */
    readonly get: (id: TerminalId) => Effect.Effect<Pick<Terminal, "state" | "exitCode"> | undefined>;
    /** Ends what runs in it, and forgets what it printed. */
    readonly close: (id: TerminalId) => Effect.Effect<void>;
  }
>()("@loft/plugin/server/Terminals") {}
