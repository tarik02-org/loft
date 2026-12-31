import { OWN_STORE, storeOf } from "@loft/domain/Credential";
import type { Credential } from "@loft/domain/Credential";
import type { Zone } from "@loft/domain/Zone";
import type { Project } from "@loft/domain/Project";
import { NEW_LOGIN, NEW_PRIVATE_KEY, NEW_TEXT } from "@loft/plugin/client/credentialEntered";
import type { Entered } from "@loft/plugin/client/credentialEntered";

import type { DraftSecret, MessageDraft } from "#/message/drafts.ts";
import { holdValue, shownSecret } from "#/message/messageSecrets.ts";
import { withoutSecret } from "#/message/pastedSecret.ts";
import { whyNotIn } from "#/requests/credentialFit.ts";

// How a credential comes to go with a message that is being written.

/** Which can, and how a new one is entered. */
export const FOR_MESSAGE = {
  label: "Credential",
  kinds: ["secret", "login", "ssh", "age", "gpg", "oauth"],
  ways: [NEW_TEXT, NEW_LOGIN, NEW_PRIVATE_KEY],
  name: "token",
  nameLabel: "Name for the agent",
} as const;

/** Why one cannot go with a message that has these already, in a conversation of this zone and line of projects. */
export const whyNotWith = (
  secrets: ReadonlyArray<DraftSecret>,
  zone: Zone | undefined,
  line: ReadonlyArray<Pick<Project, "id">>,
) => {
  const given = new Set(secrets.map((secret) => shownSecret(secret).ref));
  return (credential: Credential): string | undefined =>
    given.has(credential.ref)
      ? "Already added to this message"
      : storeOf(credential.ref) === OWN_STORE
        ? whyNotIn(zone, line)(credential)
        : "Agents have to ask for what a vault stores";
};

/** The names that new ones of these have, which the keychain does not know yet. */
export const namesOfNew = (secrets: ReadonlyArray<DraftSecret>): ReadonlyArray<string> =>
  secrets.flatMap((one) => (one._tag === "New" ? [one.name] : []));

/** As the draft has it. The value of a new one stays here. `whose` is what it is kept for, if it is. */
export function asDraftSecret(
  chosen: Entered,
  whose: Pick<Extract<DraftSecret, { readonly _tag: "New" }>, "zones" | "projectId">,
): DraftSecret {
  const key = crypto.randomUUID();
  if (chosen._tag === "Stored") {
    return { _tag: "Stored", key, ref: chosen.ref, kind: chosen.kind };
  }
  holdValue(key, chosen.value);
  return { _tag: "New", key, name: chosen.name, kind: chosen.kind, ...whose };
}

/** With a secret, which is taken out of the text if it was `found` there. */
export const withSecret = (
  { document, secrets = [], ...draft }: MessageDraft,
  secret: DraftSecret,
  found?: string,
): MessageDraft => ({
  ...draft,
  document:
    found === undefined || document === null ? document : withoutSecret(document, found, shownSecret(secret).ref),
  secrets: [...secrets, secret],
});
