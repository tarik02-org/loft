import { isSamePlace } from "@loft/domain/CredentialAsk";
import type { RequestId } from "@loft/domain/Request";
import * as Effect from "effect/Effect";

import { Requests } from "./Requests.ts";

/** What was given to agents who asked for the same service or address, the last one first. */
export const givenBefore = Effect.fn("givenBefore")(function* (id: RequestId) {
  const requests = yield* Requests;
  const { ask } = yield* requests.get(id);
  if (ask._tag !== "Credential") {
    return [];
  }
  const refs = (yield* requests.credentialsAsked).flatMap((other) =>
    other.ask._tag === "Credential" && other.answer?._tag === "Given" && isSamePlace(ask, other.ask) === true
      ? [other.answer.ref]
      : [],
  );
  return [...new Set(refs)];
});
