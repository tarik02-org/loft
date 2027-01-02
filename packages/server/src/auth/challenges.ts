import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Digest from "effect/crypto/Digest";
import * as Base64Url from "effect/encoding/Base64Url";

import { Secrets } from "../secrets/Secrets.ts";
import { hashSecret } from "../secrets/token.ts";
import { OwnerStore } from "./OwnerStore.ts";

const LASTS = Duration.toMillis("5 minutes");
const SEALED_FOR = "challenge of a passkey";

/** When it is over, in milliseconds since the epoch. */
const Until = Schema.fromJsonString(Schema.Finite);
const encodeUntil = Schema.encodeEffect(Until);
const decodeUntil = Schema.decodeUnknownEffect(Until);

/**
 * What authenticators sign. Anyone may ask for one, so none is kept: each has its end in itself, sealed with the key that
 * all servers on the database have. Only those that were answered rightly are kept, so that an answer counts once.
 */
export const makeChallenges = Effect.fn("makeChallenges")(function* () {
  const store = yield* OwnerStore;
  const secrets = yield* Secrets;
  const digest = yield* Digest.Digest;

  const untilOf = Effect.fnUntraced(function* (challenge: string) {
    const sealed = yield* Effect.fromResult(Base64Url.decode(challenge));
    const opened = yield* secrets.open(sealed, SEALED_FOR);
    return yield* decodeUntil(Redacted.value(opened));
  }, Effect.option);

  const issue = Effect.fn("Challenges.issue")(function* () {
    const until = yield* encodeUntil((yield* Clock.currentTimeMillis) + LASTS);
    return Base64Url.encode(yield* secrets.seal(Redacted.make(until), SEALED_FOR));
  }, Effect.orDie);

  /** Whether it is ours and new. To be asked once the answer to it was found right. */
  const redeem = Effect.fn("Challenges.redeem")(function* (challenge: string) {
    const until = yield* untilOf(challenge);
    if (Option.isNone(until) || until.value <= (yield* Clock.currentTimeMillis)) {
      return false;
    }

    const hash = yield* Effect.provideService(hashSecret(challenge), Digest.Digest, digest);
    return yield* store.useChallenge(hash, until.value);
  });

  return { issue, redeem };
});
