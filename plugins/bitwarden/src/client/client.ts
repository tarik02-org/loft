import { clientOf } from "@loft/plugin/client/OtherHalf";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import { BitwardenRpcs } from "../BitwardenRpcs.ts";

export const makeClient = clientOf(BitwardenRpcs);

/** What the plugin knows here, for whatever draws it. */
export class Client extends Context.Service<Client, Effect.Success<typeof makeClient>>()("bitwarden/Client") {}
