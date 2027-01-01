import { Proof, SignInRefused } from "@loft/domain/Auth";
import type { Pass, SessionId } from "@loft/domain/Auth";
import { isKey } from "@loft/domain/Credential";
import type { CredentialRef } from "@loft/domain/Credential";
import type { CardId } from "@loft/domain/CredentialCard";
import { NotFound, Rejected } from "@loft/domain/error";
import { ON_CARD } from "@loft/domain/Secret";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { Auth } from "../auth/Auth.ts";
import { CredentialCards } from "../credentials/CredentialCards.ts";
import { CredentialPlaces } from "../credentials/CredentialPlaces.ts";
import { Credentials } from "../credentials/Credentials.ts";
import { CredentialUses } from "../credentials/CredentialUses.ts";
import type { Visitor } from "../site/Site.ts";
import { makePasses } from "./passes.ts";

export interface Wanted {
  readonly ref: CredentialRef;
  readonly what: "value" | "previous" | "code";
  readonly card?: CardId;
  readonly proof: Proof | Pass;
}
interface Asker {
  readonly session: SessionId;
  readonly origin: string;
  readonly visitor: Visitor;
}

const isProof = Schema.is(Proof);
const unavailable = ({ message }: { readonly message: string }) =>
  Effect.fail(new Rejected({ reason: { _tag: "Unavailable" }, detail: message }));
const invalid = (detail: string) => new Rejected({ reason: { _tag: "Invalid" }, detail });

/**
 * The one way by which a value leaves the keychain for the person: once they have shown that it is them, one at a time,
 * and written down each time. An agent hears nothing of it.
 */
export const makeTakingOut = Effect.fn("makeTakingOut")(function* () {
  const auth = yield* Auth;
  const cards = yield* CredentialCards;
  const credentials = yield* Credentials;
  const places = yield* CredentialPlaces;
  const uses = yield* CredentialUses;
  const passes = yield* makePasses();

  const mustBeThem = Effect.fnUntraced(function* ({ card, proof }: Wanted, { session, origin, visitor }: Asker) {
    const isFor = `${session} ${card}`;
    if (isProof(proof)) {
      yield* auth.prove(proof, origin, visitor);
      return card === undefined ? undefined : yield* passes.issue(isFor);
    }
    return card !== undefined && (yield* passes.isGood(proof.pass, isFor))
      ? undefined
      : yield* new SignInRefused({ reason: "Pass" });
  });

  /** The one that is meant, and the thread that has shown it. */
  const find = Effect.fnUntraced(function* ({ ref, what, card: id }: Wanted) {
    const gone = new NotFound({ entity: "Credential", id: ref });
    const found = (yield* places.all).find((one) => one.ref === ref);
    if (found === undefined) {
      return yield* gone;
    }
    if (id === undefined) {
      return { found, threadId: undefined };
    }
    const card = yield* cards.get(id);
    if (card === undefined) {
      return yield* new NotFound({ entity: "Card", id });
    }
    // Another one may have got the name since, and the password from before is on no card.
    return what !== "previous" && card.shown.some((one) => one.ref === ref && one.identity === found.identity)
      ? { found, threadId: card.threadId }
      : yield* gone;
  });

  const valueOf = Effect.fnUntraced(function* (ref: CredentialRef) {
    const value = yield* Effect.catchTag(
      places.current(ref),
      ["StoreUnavailable", "NoToken", "PlaceClosed"],
      unavailable,
    );
    if (value._tag === "Secret") {
      return value.value;
    }
    if (value._tag !== "Login") {
      return yield* invalid("Only the password of a login and a token can be shown");
    }
    return Redacted.value(value.password) === ""
      ? yield* invalid("This login has a passkey, but no password")
      : value.password;
  });

  const taken = Effect.fnUntraced(function* ({ ref, what }: Wanted) {
    switch (what) {
      case "value":
        return { value: Redacted.value(yield* valueOf(ref)) };
      case "previous": {
        const previous = yield* Effect.catchTag(credentials.previous(ref), "StoreUnavailable", unavailable);
        return previous === undefined
          ? yield* invalid("The previous password is no longer kept")
          : { value: Redacted.value(previous) };
      }
      case "code": {
        const now = yield* Effect.catchTag(places.codeNow(ref), ["StoreUnavailable", "PlaceClosed"], unavailable);
        return now === undefined
          ? yield* invalid("This login has no one-time codes")
          : { value: Redacted.value(now.code), lasts: now.lasts };
      }
    }
  });

  return Effect.fn("takeOut")(function* (wanted: Wanted, asker: Asker) {
    const pass = yield* mustBeThem(wanted, asker);
    const { found, threadId } = yield* find(wanted);
    if (isKey(found.kind)) {
      return yield* invalid("Private keys never leave the server");
    }
    if (found.kind === "oauth") {
      return yield* invalid("Loft renews the token of a sign-in itself, and shows it to nobody");
    }
    const value = yield* taken(wanted);
    yield* uses.record(wanted.ref, { by: "copied", threadId, at: threadId === undefined ? "" : ON_CARD });
    return { ...value, ...(pass === undefined ? {} : { pass }) };
  });
});
