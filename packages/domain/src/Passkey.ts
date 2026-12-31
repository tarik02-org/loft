import * as Schema from "effect/Schema";

/** What signs in to a site in the place of a password. It was made for Loft: none can be taken out of a phone or a key. */
export const Passkey = Schema.Struct({
  /** By which the site knows it. This, and what else is of bytes, is base64 for addresses. */
  credentialId: Schema.String,
  /** The site that it is for, with all below it: `example.com`. */
  rpId: Schema.String,
  userHandle: Schema.String,
  userName: Schema.String,
  /** As PKCS #8. */
  privateKey: Schema.RedactedFromValue(Schema.String),
  /** How often it was used, as the site has been told. One that is never counted stays at zero, also on other devices. */
  counter: Schema.Int,
  /** In milliseconds since the epoch. */
  createdAt: Schema.Finite,
});
export type Passkey = typeof Passkey.Type;
