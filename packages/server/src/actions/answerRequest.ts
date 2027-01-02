import { makeAtomically, orDieAway } from "@loft/database/Store";
import type { AttachmentId } from "@loft/domain/Attachment";
import { servesFor } from "@loft/domain/CredentialAsk";
import { Rejected } from "@loft/domain/error";
import { sentRefOf } from "@loft/domain/MessageCredential";
import type { SentCredential } from "@loft/domain/MessageCredential";
import type { Answer, Request, RequestId } from "@loft/domain/Request";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";

import { ONLY_SIGNED_IN, Requests } from "../access/Requests.ts";
import { GivenCredentials } from "../credentials/GivenCredentials.ts";
import { Attachments } from "../files/Attachments.ts";
import type { Party } from "../history/Mark.ts";
import { Threads } from "../threads/Threads.ts";

const invalid = (detail: string) => new Rejected({ reason: { _tag: "Invalid" }, detail });

interface SentAlong {
  readonly attachmentIds?: ReadonlyArray<AttachmentId> | undefined;
  readonly credentials?: ReadonlyArray<SentCredential> | undefined;
  /** The token that a program answers with. */
  readonly through?: Party | undefined;
}

/** Whether this is the answer that there is: the same request may come twice, and what goes with it is given once. */
function isMade(before: Request["answer"], answer: Answer, { attachmentIds = [], credentials = [] }: SentAlong) {
  if (before?._tag === "Given") {
    return answer._tag === "Given" && before.ref === answer.ref;
  }
  return (
    before?._tag === "Said" &&
    answer._tag === "Said" &&
    Equal.equals(before.said, answer.said) &&
    Equal.equals(
      (before.attachments ?? []).map(({ id }) => id),
      [...attachmentIds],
    ) &&
    Equal.equals(new Set((before.credentials ?? []).map(({ ref }) => ref)), new Set(credentials.map(sentRefOf)))
  );
}

/**
 * Answers for a person. Files are the project's from the moment they are sent, as with a message. Credentials are given
 * to the thread that asked, also as with a message, and the answer has their names alone. All or nothing: what comes
 * after another answer is not kept.
 */
export const answerRequest = Effect.fn("answerRequest")(function* (
  id: RequestId,
  entered: Answer,
  { through, ...along }: SentAlong = {},
) {
  const { attachmentIds = [], credentials = [] } = along;
  const requests = yield* Requests;
  const { answer: before, ask: about, programs } = yield* requests.get(id);
  if (through !== undefined && (programs !== undefined || about._tag === "Install" || about._tag === "Change")) {
    // It may be the very program that has the agent ask. And what is put into Loft gets all that the person has here.
    return yield* invalid(ONLY_SIGNED_IN);
  }
  // The thread says who it was: a program is not the person, whatever it may do.
  const answer = through === undefined ? entered : { ...entered, access: through.name };
  if (isMade(before, answer, along)) {
    return undefined;
  }
  const files = yield* Attachments;
  const given = yield* GivenCredentials;
  const threads = yield* Threads;
  const atomically = yield* makeAtomically();
  if (answer._tag === "Said") {
    const { said } = answer;
    return yield* Effect.gen(function* () {
      const thread = yield* threads.meta((yield* requests.get(id)).threadId);
      const attachments = yield* files.claim(attachmentIds, thread.projectId);
      const names = yield* given.give(thread, credentials);
      return yield* requests.answer(id, {
        _tag: "Said",
        said,
        ...(through === undefined ? {} : { access: through.name }),
        ...(attachments.length === 0 ? {} : { attachments }),
        ...(names.length === 0 ? {} : { credentials: names }),
      });
    }).pipe(atomically, orDieAway);
  }
  const [credential, ...more] = credentials;
  if (credential === undefined) {
    // Its name alone would say that the agent may use what nobody gave it.
    return answer._tag === "Given"
      ? yield* invalid("There is no credential with this answer")
      : yield* requests.answer(id, answer);
  }
  const { ask, threadId } = yield* requests.get(id);
  if (ask._tag !== "Credential" || answer._tag !== "Given" || answer.ref !== sentRefOf(credential) || more.length > 0) {
    return yield* invalid("This is not the credential that was asked for");
  }
  const thread = yield* threads.meta(threadId);
  return yield* Effect.gen(function* () {
    const [one] = yield* given.give(thread, [credential]);
    if (one === undefined || !servesFor(ask.kind, one.kind)) {
      return yield* invalid("The agent asked for another kind of credential");
    }
    return yield* requests.answer(id, answer);
  }).pipe(atomically, orDieAway);
});
