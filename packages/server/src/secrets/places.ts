import type { CallId } from "@loft/domain/CallId";
import type { ThreadId } from "@loft/domain/Thread";
import type { PluginId } from "@loft/domain/Plugin";
import type { ProjectId } from "@loft/domain/Project";
import { credentialNameOf } from "@loft/domain/Credential";
import type { Credential, CredentialRef } from "@loft/domain/Credential";

interface Call {
  readonly threadId: ThreadId;
  readonly callId: CallId;
}

export const callPlace = ({ threadId, callId }: Call) => `mcp-call:${threadId}:${callId}`;

export const outputPlace = ({ threadId, callId }: Call) => `script-output:${threadId}:${callId}`;

export const scriptPlace = ({ threadId, callId }: Call, n: number, part: "input" | "answer") =>
  `script-${part}:${threadId}:${callId}:${n}`;

/** The kind is part of it: a password must not come out as something that may be shown. */
export const credentialPlace = (ref: CredentialRef, kind: Credential["kind"]) =>
  `credential:${kind}:${credentialNameOf(ref)}`;

/** What codes of a login are made of. */
export const codePlace = (ref: CredentialRef) => `credential-code:${credentialNameOf(ref)}`;

/** The password that a login had before. */
export const previousPlace = (ref: CredentialRef) => `credential-previous:${credentialNameOf(ref)}`;

/** What signs in to sites in the place of a password. */
export const passkeyPlace = (ref: CredentialRef) => `credential-passkey:${credentialNameOf(ref)}`;

/** What the key of a stored file is sealed for. */
export const storedFilePlace = (id: string) => `stored-file:${id}`;

/** What the key of a project's workspace files is sealed for. */
export const workspaceKeyPlace = (id: ProjectId) => `workspace-key:${id}`;

/** What a plugin seals is for itself: no place of Loft's own begins with the ID of one. */
export const pluginPlace = (plugin: PluginId, name: string) => `${plugin}:${name}`;

/** What the private half of the key is sealed for that push services know this server by. */
export const PUSH_KEY_PLACE = "push-key";

/** What the key is sealed for that Loft answers TLS with. */
export const OWN_TLS_PLACE = "own-tls";
