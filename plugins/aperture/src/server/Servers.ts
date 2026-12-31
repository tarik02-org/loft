import type { ControlClient } from "@aperture-browser/control-api/client";
import type { ConnectionStatuses } from "@loft/domain/ConnectionStatus";
import type { ThreadId } from "@loft/domain/Thread";
import type { ProjectId } from "@loft/domain/Project";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Redacted from "effect/Redacted";

import type { AddServer, ApertureProblem, Server, ServerId } from "../Browser.ts";
import type { Failed } from "./problem.ts";

export interface OpenServer extends Server {
  /** Of the workspace at Aperture that sessions are made in. */
  readonly placeId: string | null;
  readonly token: Redacted.Redacted;
}

/** The Apertures there are, and the one way to ask them something. */
export class Servers extends Context.Service<
  Servers,
  {
    readonly list: Effect.Effect<ReadonlyArray<Server>>;
    /** Those that a person may use there: in its zone, whether they are there yet or not. The main one first. */
    readonly usableIn: (id: ProjectId) => Effect.Effect<ReadonlyArray<Server>>;
    /** Those that the agent of a thread has now, or without one any of the project. The main one first. */
    readonly hereIn: (id: ProjectId, threadId?: ThreadId) => Effect.Effect<ReadonlyArray<Server>>;
    /** Asks the server whose token it is and what it may do, so one that is not enough is not added. */
    readonly add: (server: AddServer) => Effect.Effect<Server, ApertureProblem>;
    readonly rename: (id: ServerId, name: string) => Effect.Effect<void>;
    /** Its sessions stay there. */
    readonly remove: (id: ServerId) => Effect.Effect<void>;
    /** With what it is signed in to, good now. */
    readonly open: (id: ServerId, threadId?: ThreadId) => Effect.Effect<OpenServer, ApertureProblem>;
    /** How each does, as far as this server has asked it. */
    readonly statuses: Effect.Effect<ConnectionStatuses>;
    /** Why browsers may not sleep only after so many seconds, or `null` never, at each Aperture that says so. */
    readonly refusedSleep: (seconds: number | null) => Effect.Effect<ReadonlyArray<string>>;
    /** Asks whose the token is, if it has not said anything since this server runs. */
    readonly look: (id: ServerId) => Effect.Effect<void>;
    /** Calls the control API as the token's account. */
    readonly ask: <A, E extends Failed>(
      id: ServerId,
      call: (server: OpenServer) => Effect.Effect<A, E, ControlClient>,
      /** The thread that it is for, if it is for one. */
      threadId?: ThreadId,
    ) => Effect.Effect<A, ApertureProblem>;
  }
>()("@loft/plugin-aperture/server/Servers") {}
