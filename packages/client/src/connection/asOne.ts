import { isServerAway, orAway } from "@loft/plugin/client/ask";
import * as Effect from "effect/Effect";
import type { RpcClientError } from "effect/rpc/RpcClientError";

/** What was sent from a place, and may or may not have arrived. */
interface Unsure {
  readonly content: string;
  readonly newId: string;
}

/**
 * Gives what is sent its identity. If nobody knows whether it arrived, it comes back to where it was written, and has the
 * same one when it is sent from there again as it is: then it cannot arrive twice. Something else has another.
 */
export function makeAsOne() {
  const unsure = new Map<string, Unsure>();
  const named = (place: string, content: unknown): Unsure => {
    const said = JSON.stringify(content);
    const before = unsure.get(place);
    unsure.delete(place);
    return before?.content === said ? before : { content: said, newId: crypto.randomUUID() };
  };
  return <A, E, R>(place: string, content: unknown, send: (newId: string) => Effect.Effect<A, E | RpcClientError, R>) =>
    Effect.suspend(() => {
      const one = named(place, content);
      return Effect.tapError(orAway(send(one.newId)), (error) =>
        Effect.sync(() => {
          if (isServerAway(error)) {
            unsure.set(place, one);
          }
        }),
      );
    });
}

/** Of this page. */
export const asOne = makeAsOne();
