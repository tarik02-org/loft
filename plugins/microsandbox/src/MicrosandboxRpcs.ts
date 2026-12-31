import { ConnectionStatuses } from "@loft/domain/ConnectionStatus";
import { EnvironmentId } from "@loft/domain/Environment";
import { SaidRoom } from "@loft/domain/Room";
import { MostSize, ProviderId } from "@loft/domain/Template";
import { NotFound, Rejected } from "@loft/domain/error";
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

import { AddedServer, Folders, Invitation, Origin, ScriptFailed, Server, Together } from "./Server.ts";

/** What the app asks of the plugin. */
export class MicrosandboxRpcs extends RpcGroup.make(
  Rpc.make("servers", { success: Schema.Array(Server) }),
  /** How each of them does, by its provider. */
  Rpc.make("statuses", { success: ConnectionStatuses }),
  /** For one server, and a few minutes. It takes the place of the one before. */
  Rpc.make("invite", { success: Invitation, error: Rejected }),
  Rpc.make("uninvite"),
  /** What an environment has not that a server needs, each in a few words. */
  Rpc.make("missing", {
    payload: { environmentId: EnvironmentId },
    success: Schema.Array(Schema.String),
    error: Schema.Union([NotFound, Rejected]),
  }),
  /** Runs there what a person runs on a server, and answers which one has called by that. */
  Rpc.make("addOn", {
    payload: { environmentId: EnvironmentId, origin: Origin, folders: Folders },
    success: AddedServer,
    error: Schema.Union([NotFound, Rejected, ScriptFailed]),
  }),
  /** Has its program make another key, by which Loft knows it from then on, and by the one before no more. */
  Rpc.make("newKey", { payload: { providerId: ProviderId }, error: Rejected }),
  /**
   * Says the most that one sandbox there may have, and all together. What is left out has no limit but the server's own.
   * `together` is `null` for a server that has no such limits. `room` says how much of its disk stays free.
   */
  Rpc.make("limit", {
    payload: { providerId: ProviderId, most: MostSize, together: Schema.NullOr(Together), room: SaidRoom },
    error: Schema.Union([NotFound, Rejected]),
  }),
  /** With all that its program has there; refused while it has environments. */
  Rpc.make("remove", { payload: { providerId: ProviderId }, error: Schema.Union([NotFound, Rejected]) }),
) {}
