import { outermost } from "@loft/domain/CallId";
import type { CallId } from "@loft/domain/CallId";
import { isSameAsk } from "@loft/domain/CredentialAsk";
import type { CredentialAsk } from "@loft/domain/CredentialAsk";
import { CredentialName } from "@loft/domain/Keychain";
import type { ThreadId } from "@loft/domain/Thread";
import * as Tool from "@loft/engine/Tool";
import { answererOf } from "@loft/domain/Request";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Requests } from "../access/Requests.ts";
import { History } from "../history/History.ts";
import { Ceilings } from "../threads/Ceilings.ts";
import { usesOf } from "./credentialWords.ts";

const KINDS = { token: "secret", login: "login", ssh_key: "ssh", age_key: "age", gpg_key: "gpg" } as const;

/** With which an agent asks the person for a credential that it does not have. */
export const makeAskForCredential = Effect.fnUntraced(function* (threadId: ThreadId) {
  const ceilings = yield* Ceilings;
  const history = yield* History;
  const requests = yield* Requests;

  /** Whether the person has said no to the same since the turn began, to whichever words. */
  const wasDeclined = Effect.fnUntraced(function* (ask: CredentialAsk, callId: CallId) {
    const declined = (yield* requests.credentialsAsked).filter(
      (one) =>
        one.threadId === threadId &&
        one.callId !== callId &&
        one.answer?._tag === "Declined" &&
        one.ask._tag === "Credential" &&
        isSameAsk(one.ask, ask),
    );
    if (declined.length === 0) {
      return false;
    }
    const calls = new Set(
      ((yield* history.openTurn(threadId))?.items ?? []).flatMap(({ content }) =>
        content._tag === "Assistant" ? content.toolCalls.map((call) => call.callId) : [],
      ),
    );
    return declined.some((one) => calls.has(outermost(one.callId)));
  });

  return Tool.own({
    name: "ask_for_credential",
    rareFor: "sign-ins and secrets",
    description:
      "Ask the person for a token, a password or a key that `list_credentials` does not have, and that can do no more than the work needs. You get its name, never its value. Never ask for a value in the conversation, nor for what one of your tools is signed in for already.",
    input: Schema.Struct({
      need: Schema.NonEmptyString.annotate({
        description: "What for, in a sentence or two: the person decides by it",
      }),
      kind: Schema.Literals(["token", "login", "ssh_key", "age_key", "gpg_key"]).annotate({
        description: "`token` is also a key of an API or another text, `age_key` is for `sops`",
      }),
      service: Schema.optionalKey(Schema.NonEmptyString.annotate({ description: "Such as `GitHub`" })),
      address: Schema.optionalKey(Schema.NonEmptyString.annotate({ description: "Such as `https://git.example.com`" })),
      name: Schema.optionalKey(CredentialName.annotate({ description: "For a new one, such as `github-releases`" })),
    }),
    resumable: true,
    run: Effect.fnUntraced(function* ({ need, kind, ...said }, { callId }) {
      const ask: CredentialAsk = { _tag: "Credential", kind: KINDS[kind], purpose: need, ...said };
      if (yield* wasDeclined(ask, callId)) {
        return yield* Tool.failed(
          "This was declined just now. Do not ask for it again: go on without it, or say in your answer what you could not do.",
        );
      }
      const answer = yield* requests.ask({ threadId, callId, key: "credential", ask });
      if (answer._tag === "Given") {
        const isForOutside = (yield* ceilings.of({ threadId, callId })) !== undefined;
        return `${answererOf(answer)} gave you \`${answer.ref}\`. Name it in the \`credentials\` of \`bash\`${isForOutside ? ": they are asked each time you use it, until they write here themselves." : ": you need not ask to use it in this conversation."}\n\n${usesOf([ask.kind])}`;
      }
      const note = answer._tag === "Declined" ? answer.note : undefined;
      return yield* Tool.failed(
        note === undefined
          ? `${answererOf(answer)} declined to give you one. Do not ask for it again: go on without it, or say in your answer what you could not do.`
          : `${answererOf(answer)} declined to give you one, and says what to do now:\n\n${note}`,
      );
    }),
  });
});
