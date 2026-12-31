import type { NewValue } from "@loft/domain/Keychain";
import type { MessageCredential, SentCredential } from "@loft/domain/MessageCredential";
import { credentialRefOf, refInProject } from "@loft/domain/Credential";

import type { DraftSecret } from "#/message/drafts.ts";

/**
 * What was entered for messages that are not sent yet, by the keys that drafts have. A draft is kept on the server, so
 * it says only the name: the value is nowhere but here until the message is sent, and is entered again after a reload.
 */
const values = new Map<string, NewValue>();

export const holdValue = (key: string, value: NewValue): void => {
  values.set(key, value);
};
export const forgetValues = (secrets: ReadonlyArray<Pick<DraftSecret, "key">>): void => {
  for (const { key } of secrets) {
    values.delete(key);
  }
};

/** Whether any would have to be entered again after a reload. */
export const hasValues = (): boolean => values.size > 0;

/** Whether it can be sent: the value may have been entered on another page. */
export const isHeld = (secret: DraftSecret): boolean => secret._tag === "Stored" || values.has(secret.key);

/** As the server takes them. */
export const sentSecrets = (secrets: ReadonlyArray<DraftSecret>): ReadonlyArray<SentCredential> =>
  secrets.flatMap((secret): ReadonlyArray<SentCredential> => {
    if (secret._tag === "Stored") {
      return [{ _tag: "Stored", ref: secret.ref }];
    }
    const value = values.get(secret.key);
    const { name, zones, projectId } = secret;
    return value === undefined
      ? []
      : [{ _tag: "New", name, value, zones, ...(projectId === undefined ? {} : { projectId }) }];
  });

/** As the conversation shows them. */
export const shownSecret = (secret: DraftSecret): MessageCredential =>
  secret._tag === "Stored"
    ? { ref: secret.ref, kind: secret.kind }
    : {
        ref:
          secret.projectId === undefined ? credentialRefOf(secret.name) : refInProject(secret.name, secret.projectId),
        kind: secret.kind,
      };
