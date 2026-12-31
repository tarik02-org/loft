import { clientOf } from "@loft/plugin/client/OtherHalf";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import { MicrosandboxRpcs } from "../MicrosandboxRpcs.ts";

export const makeClient = clientOf(MicrosandboxRpcs);

/** What the plugin knows here, for whatever draws it. */
export class Client extends Context.Service<Client, Effect.Success<typeof makeClient>>()("microsandbox/Client") {}
