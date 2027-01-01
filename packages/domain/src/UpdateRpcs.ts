import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

import { NotFound, Rejected } from "./error.ts";
import { SessionNeeded } from "./Secret.ts";
import { UpdatableId, Updatables } from "./Updatable.ts";
import { RestartMode, UpdateMode } from "./Update.ts";
import { UpdateState } from "./UpdateState.ts";

/** Newer versions of Loft itself, and of all that it works with. */
export class UpdateRpcs extends RpcGroup.make(
  Rpc.make("state", { success: UpdateState }),
  Rpc.make("list", { success: Updatables }),
  /** Looks for newer versions of all now, also where the settings say that nobody does it by itself. */
  Rpc.make("check"),
  /** Updates one once no agent would lose something by it, or at once with `isNow`. One of Loft ends the one that answers. */
  Rpc.make("start", {
    payload: { id: UpdatableId, isNow: Schema.Boolean },
    error: Schema.Union([NotFound, Rejected]),
  }),
  /** All that a person has not to look at first. */
  Rpc.make("startAll"),
  /** What becomes of newer versions of a kind. */
  Rpc.make("say", { payload: { kind: Schema.String, mode: UpdateMode }, error: NotFound }),
  /** A retry after reconnecting must not restart the replacement too. */
  Rpc.make("restart", {
    payload: { server: Schema.String, mode: RestartMode },
    error: Schema.Union([SessionNeeded, Rejected]),
  }),
  /** Has the published version take the place of a build that an agent has made. */
  Rpc.make("goBack", { error: Rejected }),
).prefix("updates.") {}
