import { Rejected } from "@loft/domain/error";
import { SessionNeeded } from "@loft/domain/Secret";
import { SecretRpcs } from "@loft/domain/SecretRpcs";
import { PlaceClosed } from "@loft/plugin/server/PasswordPlaces";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";

import { Caller } from "../auth/Auth.ts";
import { CredentialPlaces } from "../credentials/CredentialPlaces.ts";
import { SignedIn } from "../http/SignedIn.ts";
import { OwnTls } from "../secrets/OwnTls.ts";
import { makeCardNow } from "./cardNow.ts";
import { SecretList } from "./SecretList.ts";
import { SecretListLive } from "./SecretListLive.ts";

/** A token that leaked must not say where everything else is, as with `/api/auth`. */
const forPeople = <A, E>(answer: Effect.Effect<A, E>) =>
  Effect.flatMap(Caller, ({ identity }): Effect.Effect<A, E | SessionNeeded> =>
    identity?._tag === "Session" ? answer : new SessionNeeded({}),
  );

export const secretRpcs = SecretRpcs.middleware(SignedIn)
  .toLayer(
    Effect.map(Effect.all([SecretList, CredentialPlaces, OwnTls, makeCardNow()]), ([list, places, ownTls, cardNow]) =>
      SecretRpcs.of({
        "secrets.card": ({ id }) => forPeople(cardNow(id)),
        "secrets.codeNow": ({ ref }) =>
          forPeople(
            places.codeNow(ref).pipe(
              Effect.map((now) => (now === undefined ? null : { code: Redacted.value(now.code), lasts: now.lasts })),
              Effect.catchTag(
                ["StoreUnavailable", "PlaceClosed"],
                ({ message }) => new Rejected({ reason: { _tag: "Unavailable" }, detail: message }),
              ),
            ),
          ),
        "secrets.unlock": ({ place, password, choice }) =>
          forPeople(
            Effect.catchTag(
              places.place(place)?.lock?.open(password, choice) ??
                Effect.fail(new PlaceClosed({ detail: `${place} no longer exists` })),
              "PlaceClosed",
              ({ message }) => new Rejected({ reason: { _tag: "Invalid" }, detail: message }),
            ),
          ),
        "secrets.list": () => forPeople(list.all),
        "secrets.serverKey": () => forPeople(list.serverKey),
        "secrets.newTlsKey": () => forPeople(ownTls.newKey),
      }),
    ),
  )
  .pipe(Layer.provide(SecretListLive));
