import { CredentialRef } from "@loft/domain/Credential";
import { Zones } from "@loft/domain/Zones";
import * as Schema from "effect/Schema";

/**
 * What a table says of a row that names a credential. It is asked by itself, and not of a list: those go on without a
 * row that cannot be read, and its credential would look like one that nothing uses. If the reference itself cannot be
 * read, nobody can tell which credential is free, and the question is a defect.
 */
export const CredentialUser = Schema.Struct({
  name: Schema.String,
  ref: CredentialRef,
  zones: Zones,
});
export type CredentialUser = typeof CredentialUser.Type;
