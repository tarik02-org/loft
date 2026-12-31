import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

import { made } from "./newId.ts";
import { NotFound, Rejected } from "./error.ts";
import { ZoneChange } from "./SettingsChange.ts";
import { SaveZone, Zone, ZoneId } from "./Zone.ts";

export class ZoneRpcs extends RpcGroup.make(
  Rpc.make("list", { success: Schema.Array(Zone) }),
  Rpc.make("create", {
    payload: { ...made, ...SaveZone.fields },
    success: Zone,
    error: Schema.Union([NotFound, Rejected]),
  }),
  Rpc.make("update", {
    payload: { zoneId: ZoneId, ...ZoneChange.fields },
    success: Zone,
    error: Schema.Union([NotFound, Rejected]),
  }),
  /** Only an empty one. */
  Rpc.make("remove", { payload: { zoneId: ZoneId }, error: Rejected }),
).prefix("zones.") {}
