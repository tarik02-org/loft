import * as Context from "effect/Context";
import * as RpcMiddleware from "effect/rpc/RpcMiddleware";

import type { Standing } from "./Standing.ts";

/** Who asks something of a plugin over its requests: somebody who is signed in, or a script with a token. */
export class Asker extends Context.Service<
  Asker,
  {
    /** A script is no person, also one that may do all that a person can. What it sets up has it behind it. */
    readonly standing: Standing;
  }
>()("@loft/plugin/server/Asker") {}

/** Tells the handlers of a group who asks: `MyRpcs.middleware(Asked)`, only in the server's half. */
export class Asked extends RpcMiddleware.Service<Asked, { provides: Asker }>()("@loft/plugin/server/Asked") {}
