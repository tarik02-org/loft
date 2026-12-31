import * as Schema from "effect/Schema";

/** How a request from outside shows that it is from whom it should be, beside its address: `server/Hook.ts`. */
export const Proof = Schema.Union([
  /** HMAC-SHA256 of the body with the secret, as GitHub does. */
  Schema.TaggedStruct("Signature", {
    header: Schema.NonEmptyString,
    /** What stands before the signature, such as `sha256=`. */
    prefix: Schema.String,
    encoding: Schema.Literals(["hex", "base64"]),
  }),
  /** The secret as it is, as GitLab does. */
  Schema.TaggedStruct("Token", { header: Schema.NonEmptyString }),
]);
export type Proof = typeof Proof.Type;
