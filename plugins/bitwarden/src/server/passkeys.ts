import type { Passkey } from "@loft/domain/Passkey";
import * as Iso from "@loft/utils/Iso";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Hex from "effect/encoding/Hex";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

/** A passkey as Bitwarden has it, all of it in texts. */
export const Fido2 = Schema.Struct({
  credentialId: Schema.String,
  keyAlgorithm: Schema.String,
  keyCurve: Schema.String,
  keyValue: Schema.RedactedFromValue(Schema.String),
  rpId: Schema.String,
  userHandle: Schema.optionalKey(Schema.NullOr(Schema.String)),
  userName: Schema.optionalKey(Schema.NullOr(Schema.String)),
  counter: Schema.String,
  creationDate: Schema.String,
});
type Fido2 = typeof Fido2.Type;

/** Before an ID that is no UUID. */
const OTHER = "b64.";
/** In a key of P-256, the one kind that Bitwarden knows: the number of that curve. */
const P256 = "06082a8648ce3d030107";

const NONE = () => new Uint8Array();

/** As sites know it. */
export const idOf = (credentialId: string): string => {
  if (credentialId.startsWith(OTHER)) {
    return credentialId.slice(OTHER.length);
  }
  return Base64Url.encode(Result.getOrElse(Hex.decode(credentialId.replaceAll("-", "")), NONE));
};

export const fromBitwarden = ({
  credentialId,
  keyValue,
  rpId,
  userHandle,
  userName,
  counter,
  creationDate,
}: Fido2): Passkey => ({
  credentialId: idOf(credentialId),
  rpId,
  userHandle: userHandle ?? "",
  userName: userName ?? "",
  privateKey: keyValue,
  counter: Number(counter) || 0,
  createdAt: Date.parse(creationDate) || 0,
});

/** Nothing for one of a kind that Bitwarden does not know. */
export const toBitwarden = (passkey: Passkey) => {
  const key = Redacted.value(passkey.privateKey);
  return Hex.encode(Result.getOrElse(Base64Url.decode(key), NONE)).includes(P256)
    ? {
        credentialId: `${OTHER}${passkey.credentialId}`,
        keyType: "public-key",
        keyAlgorithm: "ECDSA",
        keyCurve: "P-256",
        keyValue: key,
        rpId: passkey.rpId,
        rpName: passkey.rpId,
        userHandle: passkey.userHandle,
        userName: passkey.userName,
        userDisplayName: passkey.userName,
        counter: String(passkey.counter),
        discoverable: "true",
        creationDate: Iso.of(passkey.createdAt),
      }
    : undefined;
};
