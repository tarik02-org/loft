import * as FreeName from "@loft/utils/FreeName";
import * as Slug from "@loft/utils/Slug";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { Fido2, fromBitwarden } from "./passkeys.ts";

/** What Bitwarden's program answers, as far as Loft reads it. */
export const LOGIN = 1;
export const NOTE = 2;
export const SSH_KEY = 5;
/** Of a field that Bitwarden shows only when it is asked to. */
const HIDDEN = 1;
export const Item = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  type: Schema.Int,
  folderId: Schema.optionalKey(Schema.NullOr(Schema.String)),
  collectionIds: Schema.optionalKey(Schema.NullOr(Schema.Array(Schema.String))),
  /** Set where Bitwarden asks for the master password before it shows one. */
  reprompt: Schema.optionalKey(Schema.NullOr(Schema.Int)),
  notes: Schema.optionalKey(Schema.NullOr(Schema.RedactedFromValue(Schema.String))),
  fields: Schema.optionalKey(
    Schema.NullOr(
      Schema.Array(
        Schema.Struct({
          name: Schema.optionalKey(Schema.NullOr(Schema.String)),
          value: Schema.optionalKey(Schema.NullOr(Schema.RedactedFromValue(Schema.String))),
          type: Schema.Int,
        }),
      ),
    ),
  ),
  login: Schema.optionalKey(
    Schema.NullOr(
      Schema.Struct({
        username: Schema.optionalKey(Schema.NullOr(Schema.String)),
        password: Schema.optionalKey(Schema.NullOr(Schema.RedactedFromValue(Schema.String))),
        /** When the password was changed last, if it was. */
        passwordRevisionDate: Schema.optionalKey(Schema.NullOr(Schema.String)),
        totp: Schema.optionalKey(Schema.NullOr(Schema.RedactedFromValue(Schema.String))),
        /** Each is read by itself: one that Loft does not know must not take all logins with it. */
        fido2Credentials: Schema.optionalKey(Schema.NullOr(Schema.Array(Schema.Unknown))),
        uris: Schema.optionalKey(
          Schema.NullOr(
            Schema.Array(
              Schema.Struct({
                uri: Schema.NullOr(Schema.String),
                match: Schema.optionalKey(Schema.NullOr(Schema.Int)),
              }),
            ),
          ),
        ),
      }),
    ),
  ),
  sshKey: Schema.optionalKey(
    Schema.NullOr(Schema.Struct({ privateKey: Schema.RedactedFromValue(Schema.String), publicKey: Schema.String })),
  ),
});
export const readItem = Schema.decodeUnknownEffect(Item);
const readsList = <A, I>(schema: Schema.Codec<A, I>) =>
  Schema.decodeUnknownEffect(Schema.Struct({ data: Schema.Array(schema) }));
export const readItems = readsList(Item);
export const readCollections = readsList(
  Schema.Struct({ id: Schema.String, organizationId: Schema.NullOr(Schema.String) }),
);
export const JsonObject = Schema.Record(Schema.String, Schema.Json);
export type JsonObject = typeof JsonObject.Type;
export const readWhole = Schema.decodeUnknownEffect(
  Schema.StructWithRest(Schema.Struct({ login: JsonObject }), [JsonObject]),
);
export const readPasskeys = Schema.decodeUnknownEffect(Schema.Array(JsonObject));
const decodeFido2 = Schema.decodeUnknownOption(Fido2);
export const readNamed = readsList(Schema.Struct({ id: Schema.NullOr(Schema.String), name: Schema.String }));
export const readStatus = Schema.decodeUnknownEffect(
  Schema.Struct({ template: Schema.Struct({ userEmail: Schema.NullOr(Schema.String) }) }),
);
export const readUnlocked = Schema.decodeUnknownEffect(Schema.Struct({ raw: Schema.RedactedFromValue(Schema.String) }));
export const readMade = Schema.decodeUnknownEffect(Schema.Struct({ id: Schema.String }));
export const readCode = Schema.decodeUnknownEffect(Schema.Struct({ data: Schema.RedactedFromValue(Schema.String) }));

const isSaid = (text: Redacted.Redacted | null | undefined): text is Redacted.Redacted =>
  text !== null && text !== undefined && Redacted.value(text) !== "";

/** The hidden fields of an entry that have something in them, each by a word that no other of them has. */
export const hiddenIn = ({ fields }: typeof Item.Type) => {
  const taken = new Set<string>();
  return (fields ?? []).flatMap(({ name, value, type }) => {
    if (type !== HIDDEN || !isSaid(value)) {
      return [];
    }
    const word = FreeName.among(taken, Slug.of(name ?? "") || "secret");
    taken.add(word);
    return [{ word, name: name ?? "", value }];
  });
};
/** What is written in a note, if anything is. */
export const noteOf = ({ type, notes }: typeof Item.Type): Redacted.Redacted | undefined =>
  type === NOTE && isSaid(notes) ? notes : undefined;

/** When the password of a login was changed last, if Bitwarden says so. */
export const changedAtOf = (login: typeof Item.Type.login): number | undefined =>
  Option.getOrUndefined(
    Option.map(DateTime.make(login?.passwordRevisionDate ?? ""), (time) => DateTime.toEpochMillis(time)),
  );

/** Bitwarden keeps several to one login, and uses the one that was made last. */
export const passkeyOf = (login: typeof Item.Type.login) => {
  const [first] = (login?.fido2Credentials ?? [])
    .flatMap((one) => Option.toArray(decodeFido2(one)))
    .map(fromBitwarden)
    .toSorted((a, b) => b.createdAt - a.createdAt);
  return first;
};
