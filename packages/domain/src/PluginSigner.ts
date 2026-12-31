import * as Schema from "effect/Schema";

/** Who has signed a plugin. */
export const PluginSigner = Schema.Union([
  /** With one of its keys, or by bringing it along. */
  Schema.TaggedStruct("Loft", {}),
  /** `name` is what a person has called them as they trusted the key; nobody trusts it without one. */
  Schema.TaggedStruct("Publisher", { name: Schema.NullOr(Schema.String), fingerprint: Schema.String }),
]);
export type PluginSigner = typeof PluginSigner.Type;

/** Whether its newer versions may come by themselves. */
export const isTrusted = (signer: PluginSigner | null | undefined): boolean =>
  signer?._tag === "Loft" || (signer?._tag === "Publisher" && signer.name !== null);
/** For people, after "signed by". */
export const signerName = (signer: PluginSigner): string =>
  signer._tag === "Loft" ? "Loft" : (signer.name ?? signer.fingerprint);
