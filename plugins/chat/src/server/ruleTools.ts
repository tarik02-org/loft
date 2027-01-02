import { ask } from "@loft/database/Store";
import { asAgentWrites } from "@loft/domain/messageTags";
import type { NotFound, Rejected } from "@loft/domain/error";
import * as Tool from "@loft/engine/Tool";
import { Caller } from "@loft/plugin/server/Caller";
import * as PluginTool from "@loft/plugin/server/PluginTool";
import { Tools } from "@loft/plugin/server/Tools";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { CHAT } from "../contract/Chat.ts";
import type { ChatConnection } from "../contract/Connections.ts";
import { slugOf } from "../names.ts";
import { Chats } from "./Chats.ts";
import { ChatStore } from "./ChatStore.ts";
import { makeProposing, Proposal } from "./proposing.ts";
import { mayWriteToPerson } from "./telling.ts";
import { makeTurnNow } from "./turnNow.ts";

const CHANGE = PluginTool.makeAction({ plugin: CHAT, name: "rule", does: "change the rules for" });

const WRITE_BACK = PluginTool.makeAction({ plugin: CHAT, name: "write-back", does: "write back to" });

const toFailure = (error: NotFound | Rejected) =>
  new Tool.ToolFailure({ message: error._tag === "NotFound" ? "This thread is gone." : error.detail });

const namesOf = (all: ReadonlyArray<ChatConnection>) =>
  all.map(({ name, serviceName }) => `${serviceName} (${name})`).join(", ");

/** Lets an agent propose a change of a rule, which only the person makes. */
export const ruleTools = Tools.addMade(
  Effect.gen(function* () {
    const store = yield* ChatStore;
    const { groups, placesFor, openOwners, within, writingBack } = yield* Chats;
    const turnOf = yield* makeTurnNow();
    const planOf = yield* makeProposing();
    return {
      set: "chat-rules",
      instructions:
        "What the bot hears in chats, and where you may write first, are rules of the person: `chat-rules__change` proposes another one.",
      areUseful: Effect.gen(function* () {
        const { projectId, isSubagent } = yield* Caller;
        return !isSubagent && (yield* within(projectId)).length > 0;
      }),
      tools: [
        PluginTool.make({
          name: "change",
          category: "write",
          rareFor: "rules of chats",
          mayRepeat: true,
          description:
            "Propose another rule for a chat, only because the person you work for wants it: “in this channel answer only when you are named”. They are shown what holds now and what will, and it changes once they allow it. `usual` takes back what is said there. What somebody may and where the person is asked they change themselves, in the settings of Loft.",
          input: Proposal,
          asks: {
            action: CHANGE,
            of: (wanted, { isForOutside }) =>
              isForOutside
                ? Tool.failed(
                    "Somebody else has a hand in this, and only the person you work for can have a rule changed. Say so in your answer.",
                  )
                : Effect.map(planOf(wanted), ({ called, changes }) => [
                    { target: called, detail: "", about: changes.join("; "), isForPerson: true },
                  ]),
          },
          run: Effect.fnUntraced(function* (wanted) {
            const { threadId } = yield* Caller;
            const { connection, rule, called, changes } = yield* planOf(wanted);
            yield* ask(store.rules.set(connection.id, rule));
            yield* groups.stir;
            const first = (yield* placesFor(threadId)).filter(
              ({ isFirst, isOnAsk, connectionId }) => isFirst && !isOnAsk && connectionId === connection.id,
            );
            return [
              `Changed for ${called}. ${changes.join("; ")}.`,
              ...(rule.says.writesFirst === undefined || first.length === 0
                ? []
                : [`You may write first in ${first.map(({ name }) => `\`${name}\``).join(", ")} from now on.`]),
            ].join(" ");
          }),
        }),
        PluginTool.make({
          name: "write_back",
          category: "write",
          rareFor: "answering somebody whom the bot has turned away",
          description:
            "Write back to somebody who wrote to the bot and got no answer, as they may have nothing done here: only if the person you work for wants that now. It goes once, to where they wrote, in the name of the bot. What they write then gets no answer as before, unless the person changes what they may.",
          input: Schema.Struct({
            to: Schema.NonEmptyString.annotate({
              description: "The number that they have where you were told of them",
            }),
            text: Schema.NonEmptyString.check(Schema.isMaxLength(2000)).annotate({
              description: "What they read, and all of it. Nothing that is only for the person you work for",
            }),
          }),
          asks: {
            action: WRITE_BACK,
            // The person has just said it. What a policy says of the tool itself counts all the same.
            of: Effect.fnUntraced(function* ({ to, text }) {
              const { threadId } = yield* Caller;
              const { called } = yield* Effect.catchTag(
                writingBack.find(threadId, to),
                ["NotFound", "Rejected"],
                toFailure,
              );
              return [{ target: called, detail: text, category: "read" as const }];
            }),
          },
          run: Effect.fnUntraced(function* ({ to, text }) {
            const { threadId } = yield* Caller;
            const called = yield* Effect.catchTag(
              writingBack.writeBack(threadId, to, text),
              ["NotFound", "Rejected"],
              toFailure,
            );
            return `It is written to ${called}. If they answer, the person is told, and nobody answers them.`;
          }),
        }),
        PluginTool.make({
          name: "write_to_person",
          category: "write",
          rareFor: "writing to the person in their chat",
          mayRepeat: true,
          description:
            "Before you write to the person you work for in the chat that they have with the bot alone, as they have asked for it: “send it to me on Telegram”. It says how you write there.",
          input: Schema.Struct({
            service: Schema.optionalKey(
              Schema.String.annotate({
                description: "`Telegram`, or the name of a workspace, where there are several",
              }),
            ),
          }),
          run: Effect.fnUntraced(function* ({ service }) {
            const { threadId, projectId } = yield* Caller;
            const turn = yield* Effect.catchTag(turnOf(threadId), "NotFound", () =>
              Tool.failed("This thread is gone."),
            );
            if (!mayWriteToPerson(turn)) {
              return yield* Tool.failed(
                "Nobody has asked for it in this turn. For work that goes on by itself, propose with `chat-rules__change` that you may write first there.",
              );
            }
            const all = yield* Effect.filter(yield* within(projectId), ({ id }) =>
              Effect.map(ask(store.owners.of(id)), (owner) => owner !== undefined),
            );
            const wanted = service === undefined ? undefined : slugOf(service);
            const meant =
              wanted === undefined
                ? all
                : all.filter(({ name, serviceName }) => [name, serviceName].some((one) => slugOf(one) === wanted));
            const [connection, ...more] = meant;
            if (connection === undefined) {
              return yield* Tool.failed(
                all.length === 0
                  ? "The person has linked no account in a chat here. They do that in Settings."
                  : `There is no such chat. There is ${namesOf(all)}.`,
              );
            }
            if (more.length > 0) {
              return yield* Tool.failed(`Say with \`service\` which one: ${namesOf(meant)}.`);
            }
            const name = yield* openOwners(threadId, connection, turn);
            return name === undefined
              ? yield* Tool.failed("The person has linked no account there. They do that in Settings.")
              : `Write it in \`${asAgentWrites("reply", "…", { to: name })}\`: it goes to the person in ${connection.serviceName}, and nobody else reads there. What stands outside of it stays in Loft. If they answer that message, it comes to you.`;
          }),
        }),
      ],
    };
  }),
);
