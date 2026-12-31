import { tagged } from "@loft/domain/messageTags";
import type { MessageCredential } from "@loft/domain/MessageCredential";

/** The credentials that came with a message, as an agent reads of them: by their names. */
export const renderCredentials = (credentials: ReadonlyArray<MessageCredential>): string =>
  tagged("credentials", [
    "The person gives you these for this conversation, and is not asked again when a command uses one: put it into the environment of the command with the `credentials` of `bash`, where only the command sees it. `reveal_credential` would bring the value into the conversation; the person is asked about that.",
    ...credentials.map(({ ref, kind }) => `- ${ref} (${kind})`),
  ]);
