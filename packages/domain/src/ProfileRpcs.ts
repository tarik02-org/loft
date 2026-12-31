import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

import { made } from "./newId.ts";
import { EngineInfo } from "./Engine.ts";
import { NotFound, Rejected } from "./error.ts";
import { Profile, ProfileId, SaveProfile } from "./Profile.ts";

export class ProfileRpcs extends RpcGroup.make(
  Rpc.make("list", { success: Schema.Array(Profile) }),
  Rpc.make("create", { payload: { ...made, ...SaveProfile.fields }, success: Profile, error: Rejected }),
  /** Threads that have it work with what it says now, from their next message on. */
  Rpc.make("update", {
    payload: { profileId: ProfileId, ...SaveProfile.fields },
    success: Profile,
    error: Schema.Union([NotFound, Rejected]),
  }),
  /** Threads that have it go on with what they had. */
  Rpc.make("remove", { payload: { profileId: ProfileId } }),
  /** What can run agents now, and what can be set of each. */
  Rpc.make("engines", { success: Schema.Array(EngineInfo) }),
).prefix("profiles.") {}
