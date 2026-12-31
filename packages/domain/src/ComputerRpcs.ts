import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

import { Computer, Invitation, WaitingComputer } from "./Computer.ts";
import { Environment, EnvironmentId, EnvironmentUnavailable, SaveEnvironment } from "./Environment.ts";
import { NotFound, Rejected } from "./error.ts";
import { made } from "./newId.ts";

const told = { payload: { environmentId: EnvironmentId }, error: Schema.Union([NotFound, EnvironmentUnavailable]) };

/** It is removed as any other environment is, with `environments.remove`. */
export class ComputerRpcs extends RpcGroup.make(
  Rpc.make("list", { success: Schema.Array(Computer) }),
  Rpc.make("waiting", { success: Schema.Array(WaitingComputer) }),
  /**
   * A new word for the command that adds a computer. It is good for one, for ten minutes, and takes the place of the one
   * before. Refused by a Loft that has no Loft Link to give, unless the desktop app brings it.
   */
  Rpc.make("invite", {
    payload: { isBrought: Schema.Boolean },
    success: Schema.Struct({
      word: Schema.String,
      until: Schema.Finite,
      /** For `scriptCommand`: of the key that Loft answers TLS with itself, where it does. */
      pin: Schema.NullOr(Schema.String),
    }),
    error: Rejected,
  }),
  Rpc.make("invitation", { success: Invitation }),
  /** The word is good for nothing from now on. Whoever has used it stays. */
  Rpc.make("uninvite", {}),
  /** Makes an environment of one that waits. */
  Rpc.make("allow", {
    payload: {
      ...made,
      key: WaitingComputer.fields.key,
      name: SaveEnvironment.fields.name,
      zones: SaveEnvironment.fields.zones,
    },
    success: Environment,
    error: Schema.Union([NotFound, Rejected]),
  }),
  Rpc.make("deny", { payload: { key: WaitingComputer.fields.key } }),
  /** Nothing begins there until somebody ends it. What runs goes on. */
  Rpc.make("pause", told),
  /** Ends a pause, but none that somebody made at the computer. */
  Rpc.make("resume", told),
  /** Ends all that runs there, and pauses it. */
  Rpc.make("stop", told),
  /** Has it make another key, by which Loft knows it from then on, and by the one before no more. */
  Rpc.make("newKey", told),
).prefix("computers.") {}
