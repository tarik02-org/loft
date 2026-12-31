import type { ConnectionStatuses } from "@loft/domain/ConnectionStatus";
import type { SaidRoom } from "@loft/domain/Room";
import type { MostSize, ProviderId } from "@loft/domain/Template";
import type { NotFound, Rejected } from "@loft/domain/error";
import type { ProgramCall } from "@loft/plugin/server/Programs";
import type { TellStep, UpdateFailed } from "@loft/plugin/server/Updatables";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";

import type { Invitation, Server, Together } from "../Server.ts";

/** The servers that people let make environments. Each is a provider, whether it answers or not. */
export class Servers extends Context.Service<
  Servers,
  {
    readonly list: Effect.Effect<ReadonlyArray<Server>>;
    readonly statuses: Effect.Effect<ConnectionStatuses>;
    /** A new word, for one server, in the place of the one before. */
    readonly invite: Effect.Effect<Invitation, Rejected>;
    readonly uninvite: Effect.Effect<void>;
    /** Which one has called with the word of an invitation last. */
    readonly calledBy: (invitation: Invitation) => Effect.Effect<ProviderId | undefined>;
    /** Has its program make another key. */
    readonly newKey: (id: ProviderId) => Effect.Effect<void, Rejected>;
    /**
     * Has its program put the newer one in its own place, which this Loft gives out. Nothing if that does not go from here: a
     * person runs the command there then.
     */
    readonly updating: (
      id: ProviderId,
    ) => Effect.Effect<((tell: TellStep) => Effect.Effect<void, UpdateFailed>) | undefined>;
    /** Says the most that one sandbox there may have, all together where that is not `null`, and how much stays free. */
    readonly limit: (
      id: ProviderId,
      said: { readonly most: MostSize; readonly together: Together | null; readonly room: SaidRoom },
    ) => Effect.Effect<void, NotFound | Rejected>;
    /** With all that is there of it; refused while an environment is left. */
    readonly remove: (id: ProviderId) => Effect.Effect<void, NotFound | Rejected>;
    /** Speaks with a program that has called, for as long as it is there. */
    readonly hear: (call: ProgramCall) => Effect.Effect<void, never, Scope.Scope>;
  }
>()("@loft/plugin-microsandbox/server/Servers") {}
