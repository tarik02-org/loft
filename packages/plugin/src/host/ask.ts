import * as Effect from "effect/Effect";
import type { RpcClientError } from "effect/rpc/RpcClientError";

import { orAway } from "../client/ask.ts";

/** One answer, for what waits for a promise. Without a connection it fails in words for a person. */
export const ask = <A, E>(request: Effect.Effect<A, E | RpcClientError>): Promise<A> =>
  Effect.runPromise(orAway(request));
