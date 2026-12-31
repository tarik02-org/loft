import * as Schema from "effect/Schema";

/** Prefix of opaque secret handles returned inside `codemode` scripts in place of plaintext secrets. */
export const SECRET_HANDLE_PREFIX = "loft:secret/";

/** An opaque handle referencing a secret held encrypted on the server for one running script. */
export const SecretHandle = Schema.String.check(Schema.isPattern(/^loft:secret\/[A-Za-z0-9_-]{8,}$/)).pipe(
  Schema.brand("SecretHandle"),
);
export type SecretHandle = typeof SecretHandle.Type;

export const isSecretHandle = Schema.is(SecretHandle);

export const secretHandleOf = (id: string): SecretHandle => SecretHandle.make(`${SECRET_HANDLE_PREFIX}${id}`);

export const secretHandleId = (handle: SecretHandle): string => handle.slice(SECRET_HANDLE_PREFIX.length);
