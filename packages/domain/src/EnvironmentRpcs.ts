import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

import { made } from "./newId.ts";
import {
  Environment,
  EnvironmentId,
  EnvironmentUnavailable,
  HostKey,
  SaveEnvironment,
  Status,
  Visit,
} from "./Environment.ts";
import { NotFound, Rejected } from "./error.ts";
import { SeenVitals } from "./Vitals.ts";

const one = { environmentId: EnvironmentId };
const unreached = Schema.Union([NotFound, EnvironmentUnavailable]);

export class EnvironmentRpcs extends RpcGroup.make(
  Rpc.make("list", { success: Schema.Array(Environment) }),
  Rpc.make("create", {
    payload: { ...made, ...SaveEnvironment.fields },
    success: Environment,
    error: Schema.Union([NotFound, Rejected]),
  }),
  Rpc.make("update", {
    payload: { ...one, ...SaveEnvironment.fields },
    success: Environment,
    error: Schema.Union([NotFound, Rejected]),
  }),
  /** One that Loft made is deleted with all that is in it. */
  Rpc.make("remove", { payload: one, error: Rejected }),
  /** What is known of how they do, and then each time that one was measured again: so often as long as somebody looks. */
  Rpc.make("vitals", { success: Schema.Array(SeenVitals), stream: true }),
  /** One for each connection. */
  Rpc.make("visits", { success: Schema.Array(Visit) }),
  Rpc.make("status", { payload: one, success: Status, error: unreached }),
  Rpc.make("hostKey", { payload: one, success: HostKey, error: unreached }),
  Rpc.make("trustHostKey", { payload: { ...one, ...HostKey.fields }, error: unreached }),
).prefix("environments.") {}
