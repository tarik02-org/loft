import type { ThreadId } from "@loft/domain/Thread";
import { ToolFailure } from "@loft/engine/Tool";
import { ProjectId } from "@loft/domain/Project";
import { Caller } from "@loft/plugin/server/Caller";
import { Mentions } from "@loft/plugin/server/Mentions";
import type { PluginMentions } from "@loft/plugin/server/Mentions";
import * as JsonText from "@loft/utils/JsonText";
import * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";

import type { ForgeProblem, ItemRef, RepositoryRef } from "../contract/Forge.ts";
import { CHANGES, COMMIT, commitOfMention, refOfMention } from "../mention.ts";
import { Accounts } from "../contract/Accounts.ts";
import { makeTellingChanges } from "./tellingChanges.ts";
import { answering } from "./tools/kit.ts";
import { makeTelling } from "./tools/telling.ts";

/** Lets agents read the pull requests, issues and commits that messages speak of. */
export const mentions = Mentions.addMade(
  Effect.gen(function* () {
    const accounts = yield* Accounts;
    const telling = yield* makeTelling();
    const tellingChanges = yield* makeTellingChanges();

    const mentionsOf = <Ref extends RepositoryRef>(
      kind: string,
      like: string,
      refOf: (id: string) => Ref | undefined,
      tell: (ref: Ref, threadId: ThreadId) => Effect.Effect<Schema.Json, ForgeProblem, Caller>,
    ): PluginMentions => ({
      kind,
      like,
      read: Effect.fnUntraced(function* (id, { inScript }) {
        const { threadId, projectId } = yield* Caller;
        const ref = refOf(id);
        const usable = yield* accounts.usableIn(projectId);
        if (ref === undefined || !usable.some((account) => account.id === ref.accountId)) {
          return yield* new ToolFailure({
            message: "It is of an account that is gone, or that is in a zone this conversation cannot reach.",
          });
        }
        const answer = yield* answering(tell(ref, threadId));
        // A script has only the text of this tool.
        return inScript ? { ...answer, text: JsonText.of(answer.value) } : answer;
      }),
    });
    const itemsOf = (kind: ItemRef["kind"]) =>
      mentionsOf(kind, `${kind}s/read`, (id) => refOfMention(kind, id), telling[kind]);
    return [
      itemsOf("pull"),
      itemsOf("issue"),
      // No tool reads commits. Who may see pull requests may see what is in them.
      mentionsOf(COMMIT, "pulls/read", commitOfMention, telling.commit),
      // The same goes for what is to become one.
      { kind: CHANGES, like: "pulls/read", read: (id, call) => tellingChanges(ProjectId.make(id), call) },
    ];
  }),
);
