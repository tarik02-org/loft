import * as Schema from "effect/Schema";

import { CredentialKind, CredentialRef, credentialRefOf, refInProject } from "./Credential.ts";
import { CredentialName, NewValue } from "./Keychain.ts";
import { ProjectId } from "./ProjectId.ts";
import { Zones } from "./Zones.ts";

/** A credential that a person gave with a message, as the message says it: by its name, and never with its value. */
export const MessageCredential = Schema.Struct({
  ref: CredentialRef,
  kind: CredentialKind,
});
export type MessageCredential = typeof MessageCredential.Type;

/** One that a message is sent with. */
export const SentCredential = Schema.Union([
  Schema.TaggedStruct("Stored", { ref: CredentialRef }),
  Schema.TaggedStruct("New", {
    name: CredentialName,
    value: NewValue,
    /** Those that it is kept for in the keychain; none if it is only for the conversation, and gone with that. */
    zones: Schema.NullOr(Zones),
    /** The project that it is to belong to: that of the conversation, or one above. It is in no zone then. */
    projectId: Schema.optionalKey(ProjectId),
  }),
]);
export type SentCredential = typeof SentCredential.Type;

/** What it is called once it is kept. */
export const sentRefOf = (sent: SentCredential): CredentialRef =>
  sent._tag === "Stored"
    ? sent.ref
    : sent.projectId === undefined
      ? credentialRefOf(sent.name)
      : refInProject(sent.name, sent.projectId);
