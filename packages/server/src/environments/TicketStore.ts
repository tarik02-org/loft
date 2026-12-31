import type { EnvironmentId } from "@loft/domain/Environment";
import type { ThreadId } from "@loft/domain/Thread";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as SqlError from "effect/sql/SqlError";

/** Something that was dropped from a computer: a file, or a folder. The computer itself keeps what agents may read. */
export interface TicketAt {
  readonly environmentId: EnvironmentId;
  readonly path: string;
}

/** The table `ticket_uses`: the threads that something was dropped into. */
export class TicketStore extends Context.Service<
  TicketStore,
  {
    readonly use: (ticket: TicketAt, threadId: ThreadId) => Effect.Effect<void, SqlError.SqlError>;
    /** A fork reads what the other one does. */
    readonly copy: (from: ThreadId, to: ThreadId) => Effect.Effect<void, SqlError.SqlError>;
    /** Those that a thread has, or had. */
    readonly used: Effect.Effect<ReadonlyArray<TicketAt>, SqlError.SqlError>;
    /** Those whose threads a person has all settled, or deleted. */
    readonly over: Effect.Effect<ReadonlyArray<TicketAt>, SqlError.SqlError>;
    readonly forget: (ticket: TicketAt) => Effect.Effect<void, SqlError.SqlError>;
  }
>()("@loft/server/environments/TicketStore") {}
