import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";

import { NotFound } from "./error.ts";
import { Listed, Noted } from "./Licenses.ts";

/** The terms of Loft, and of what others made that comes along with it. */
export class LicenseRpcs extends RpcGroup.make(
  /** `loft` is the text of its own. */
  Rpc.make("list", { success: Schema.Struct({ loft: Schema.String, others: Schema.Array(Listed) }) }),
  Rpc.make("read", {
    payload: { name: Noted.fields.name, version: Noted.fields.version },
    success: Noted,
    error: NotFound,
  }),
).prefix("licenses.") {}
