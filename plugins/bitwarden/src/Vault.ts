import { StoreName } from "@loft/domain/Credential";
import { Zones } from "@loft/domain/Zones";
import * as Schema from "effect/Schema";

export const PLUGIN = "bitwarden";

/** Its folder on the server is called so. */
export const VaultId = Schema.String.check(Schema.isUUID()).pipe(Schema.brand("VaultId"));
export type VaultId = typeof VaultId.Type;

/** Bitwarden's own, by where the account is. Any other address is a server of somebody's own. */
export const CLOUDS = [
  { address: "https://vault.bitwarden.com", title: "bitwarden.com" },
  { address: "https://vault.bitwarden.eu", title: "bitwarden.eu" },
] as const;

/** For how long a person opens a vault. */
export const Lasting = Schema.Literals(["hours", "day", "week", "always"]);
export type Lasting = typeof Lasting.Type;
export const LASTING: Readonly<
  Record<Lasting, { readonly title: string; readonly hours: number | null; readonly hint?: string }>
> = {
  hours: { title: "8 hours", hours: 8 },
  day: { title: "A day", hours: 24 },
  week: { title: "A week", hours: 24 * 7 },
  always: {
    title: "Until you lock it",
    hours: null,
    hint: "Agents then get at it at night too. An account of its own for them is better for that.",
  },
};

/** What Loft sees of a vault: a folder of the account, or a collection of an organization. */
export const Part = Schema.Struct({
  kind: Schema.Literals(["folder", "collection"]),
  id: Schema.String,
  name: Schema.String,
});
export type Part = typeof Part.Type;

export const Vault = Schema.Struct({
  id: VaultId,
  /** What the names of its credentials begin with. */
  name: StoreName,
  address: Schema.String,
  email: Schema.String,
  /** `null` is all of it. Nothing is seen until a person has said it. */
  part: Schema.NullOr(Part),
  isChosen: Schema.Boolean,
  /** Whether Loft may add credentials and change passwords there. */
  mayWrite: Schema.Boolean,
  zones: Zones,
  isOpen: Schema.Boolean,
  /** In milliseconds since the epoch; nothing for one that is open until somebody locks it. */
  until: Schema.NullOr(Schema.Finite),
  /** What was chosen the last time. */
  lasting: Lasting,
  /** With its keys. */
  logins: Schema.Int,
  /** Why it was not read the last time. */
  problem: Schema.NullOr(Schema.String),
});
export type Vault = typeof Vault.Type;

export const AddVault = Schema.Struct({
  address: Schema.String.check(Schema.isPattern(/^https:\/\/[^/\s]+(?:\/\S*)?$/)),
  clientId: Schema.NonEmptyString,
  clientSecret: Schema.RedactedFromValue(Schema.NonEmptyString),
  password: Schema.RedactedFromValue(Schema.NonEmptyString),
  lasting: Lasting,
  zones: Zones,
});
export type AddVault = typeof AddVault.Type;

export const ChangeVault = Schema.Struct({
  id: VaultId,
  part: Schema.NullOr(Part),
  mayWrite: Schema.Boolean,
  zones: Zones,
});
export type ChangeVault = typeof ChangeVault.Type;

/** Why something was not done, in words for a person. */
export class VaultProblem extends Schema.TaggedError<VaultProblem>()("VaultProblem", {
  detail: Schema.String,
  isLocked: Schema.optionalKey(Schema.Boolean),
}) {
  override get message(): string {
    return this.detail;
  }
}
