import { clientOf } from "@loft/plugin/client/OtherHalf";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import { TelegramRpcs } from "../TelegramRpcs.ts";

export const makeClient = clientOf(TelegramRpcs);

/** What the plugin knows here, for whatever draws it. */
export class Client extends Context.Service<Client, Effect.Success<typeof makeClient>>()("telegram/Client") {}
