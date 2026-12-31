import { isKey } from "@loft/domain/Credential";
import type { CardCredentialNow, CardId } from "@loft/domain/CredentialCard";
import { NotFound } from "@loft/domain/error";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";

import { CredentialCards } from "../credentials/CredentialCards.ts";
import { CredentialPlaces } from "../credentials/CredentialPlaces.ts";
import type { AnyCredential } from "../credentials/CredentialPlaces.ts";
import { Credentials } from "../credentials/Credentials.ts";

/** How the credentials of a card are now, without their values. */
export const makeCardNow = Effect.fn("makeCardNow")(function* () {
  const cards = yield* CredentialCards;
  const credentials = yield* Credentials;
  const places = yield* CredentialPlaces;

  /** What is only known of one of Loft's own once it is opened. A vault says it without that. */
  const opened = Effect.fnUntraced(function* ({ ref }: AnyCredential) {
    const read = yield* Effect.result(credentials.read(ref));
    if (Result.isFailure(read)) {
      return { hasValue: false, problem: read.failure.message };
    }
    const value = read.success;
    switch (value._tag) {
      case "Login":
        return { hasValue: Redacted.value(value.password) !== "", username: value.username };
      case "Secret":
        return { hasValue: true };
      case "OAuth":
        return { hasValue: false };
      case "Ssh":
      case "Gpg":
        return { hasValue: false, publicKey: value.publicKey };
      case "Age":
        return { hasValue: false, publicKey: value.recipient };
    }
  });

  return Effect.fn("cardNow")(function* (id: CardId) {
    const card = yield* cards.get(id);
    if (card === undefined) {
      return yield* new NotFound({ entity: "Card", id });
    }
    const all = new Map((yield* places.all).map((one) => [one.ref, one]));
    const placed = new Map((yield* places.placed).map((one) => [one.ref, one]));
    return yield* Effect.forEach(
      card.shown,
      Effect.fnUntraced(function* ({ ref, identity }) {
        const found = all.get(ref);
        if (found === undefined || found.identity !== identity) {
          return { ref, state: "gone", hasValue: false, hasCode: false } satisfies CardCredentialNow;
        }
        const { kind, hasCode = false, changedAt, isOfThread } = found;
        const elsewhere = placed.get(ref);
        const known =
          elsewhere === undefined
            ? yield* opened(found)
            : {
                hasValue: !isKey(kind),
                keptIn: elsewhere.place.title,
                ...(elsewhere.username === undefined ? {} : { username: elsewhere.username }),
                ...(elsewhere.publicKey === undefined ? {} : { publicKey: elsewhere.publicKey }),
              };
        return {
          ref,
          state: "here",
          hasCode,
          ...known,
          ...(changedAt !== null && changedAt > card.shownAt ? { changedAt } : {}),
          ...(isOfThread === undefined ? {} : { isOfThread }),
        } satisfies CardCredentialNow;
      }),
    );
  });
});
