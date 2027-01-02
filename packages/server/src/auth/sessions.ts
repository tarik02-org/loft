import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";

import { makeSecretMaking } from "../secrets/token.ts";
import type { Visitor } from "../site/Site.ts";
import { OwnerStore } from "./OwnerStore.ts";

const SESSION_DAYS = 30;

/** Begins a session. Whoever ends one says so to those who go on by it. */
export const makeStarting = Effect.fn("makeStarting")(function* () {
  const store = yield* OwnerStore;
  const { fresh, hashOf } = yield* makeSecretMaking();
  return Effect.fnUntraced(function* (visitor: Visitor, device: string | null = null) {
    const secret = yield* fresh;
    const expiresAt = DateTime.toDateUtc(DateTime.add(yield* DateTime.now, { days: SESSION_DAYS }));
    yield* store.addSession({ ...visitor, device, hash: yield* hashOf(secret), expiresAt });
    return { secret: Redacted.make(secret), expiresAt };
  }, Effect.orDie);
});
