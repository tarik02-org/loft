import { plainNameOf } from "@loft/domain/Credential";
import { renderMention } from "@loft/domain/Mention";
import { SHOW_TOOL } from "@loft/domain/OwnTool";
import type * as Thread from "@loft/domain/Thread";
import * as Tool from "@loft/engine/Tool";
import * as Listed from "@loft/utils/Listed";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import { Access } from "../access/Access.ts";
import { CredentialCards } from "../credentials/CredentialCards.ts";
import type { ShownCredential } from "../credentials/CredentialCards.ts";
import { makeOffered, meantBy, NOT_TOLD } from "../credentials/offered.ts";
import { placesIn } from "../history/Mark.ts";
import { Ceilings } from "../threads/Ceilings.ts";
import { Threads } from "../threads/Threads.ts";

const MOST = 20;

/** With which an agent has the person see credentials, and never sees one itself. */
export const makeShowCredentials = Effect.fnUntraced(function* ({
  id: threadId,
  projectId,
}: Pick<Thread.Thread, "id" | "projectId">) {
  const access = yield* Access;
  const cards = yield* CredentialCards;
  const ceilings = yield* Ceilings;
  const offeredTo = yield* makeOffered();
  const threads = yield* Threads;

  /** What to tell where the person writes somewhere else than here. */
  const beyond = Effect.gen(function* () {
    const places = placesIn(threadId, yield* threads.markOfTurn(threadId));
    if (places.length === 0) {
      return [];
    }
    const { title } = yield* Effect.orDie(threads.meta(threadId));
    return [
      `It is only in Loft, and not in ${Listed.and(places.map(({ name }) => name))}. Say there that it is here, with this link: ${renderMention({ kind: "thread", id: threadId, label: title })}`,
    ];
  });

  return Tool.own({
    name: SHOW_TOOL,
    rareFor: "sign-ins and secrets",
    description:
      "Show the person a card with one or several credentials, by their names in `list_credentials`. They see user names and public keys there, and can look at a password, a token or a code and copy it, once they have confirmed that it is them. Use it whenever the person needs a value, such as the password of something that you have set up: never write one in your text, and do not read it with `reveal_credential` for that. Keep a new one first, with `save_credential` or `make_credential`. You see no value, and are not told whether they looked.",
    input: Schema.Struct({
      credentials: Schema.Array(
        Schema.Struct({
          name: Schema.NonEmptyString,
          note: Schema.optionalKey(
            Schema.NonEmptyString.check(Schema.isMaxLength(200)).annotate({
              description: "What it is for, in a few words",
            }),
          ),
        }),
      ).check(Schema.isMinLength(1), Schema.isMaxLength(MOST)),
    }),
    resumable: true,
    run: Effect.fnUntraced(function* ({ credentials }, { callId }) {
      if ((yield* ceilings.of({ threadId, callId })) !== undefined) {
        return yield* Tool.failed(NOT_TOLD);
      }
      const offered = yield* offeredTo(threadId, projectId);
      const shown = new Map<string, ShownCredential>();
      for (const { name, note } of credentials) {
        const found = meantBy(offered, name);
        // One that a policy denies here is not told apart from one that is not there.
        const isDenied =
          found !== undefined && Result.isFailure(yield* Effect.result(access.checkKey(threadId, found.ref)));
        if (found === undefined || isDenied) {
          return yield* Tool.failed(
            `There is no credential "${name}" here. \`list_credentials\` names those there are.`,
          );
        }
        const { ref, kind, identity } = found;
        if (kind === "oauth") {
          return yield* Tool.failed(
            `${ref} is a sign-in to a service. Loft renews its token itself, and shows it to nobody.`,
          );
        }
        shown.set(ref, { ref, kind, identity, ...(note === undefined ? {} : { note }) });
      }
      yield* cards.show({ threadId, callId }, [...shown.values()]);
      return [
        `The person has a card here with ${Listed.and([...shown.values()].map(({ ref }) => plainNameOf(ref)))}. They look at the values and copy them there.`,
        ...(yield* beyond),
      ].join("\n");
    }),
  });
});
