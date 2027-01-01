import * as Tool from "@loft/engine/Tool";
import type { NotFound, Rejected } from "@loft/domain/error";
import { Caller } from "@loft/plugin/server/Caller";
import * as PluginTool from "@loft/plugin/server/PluginTool";
import { Projects } from "@loft/plugin/server/Projects";
import { Tools } from "@loft/plugin/server/Tools";
import { Work } from "@loft/plugin/server/Work";
import type { ChatError } from "effect/chat/ChatError";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { CHAT } from "../contract/Chat.ts";
import { Chats } from "./Chats.ts";

const REPORT = PluginTool.makeAction({ plugin: CHAT, name: "report", does: "hand a report of others to agents of" });
const ANSWER = PluginTool.makeAction({ plugin: CHAT, name: "answer", does: "answer those who reported something in" });

const LONGEST_ANSWER = 1000;

const toFailure = (error: ChatError | NotFound | Rejected) =>
  new Tool.ToolFailure({
    message:
      error._tag === "ChatError"
        ? "The service does not say now what was written there. Try it later."
        : error._tag === "NotFound"
          ? "What you mean is gone."
          : error.detail,
  });

/**
 * Lets the agent of a place hand on what people report there, and the one that works on it answer them. The person has said
 * in the rules that this happens, so nobody is asked for each: to Loft both only look, and what a policy says of the tool
 * itself, or of threads in that project, counts all the same.
 */
export const reportTools = Tools.addMade(
  Effect.gen(function* () {
    const { reporting } = yield* Chats;
    const projects = yield* Projects;
    const work = yield* Work;
    return {
      set: "chat-reports",
      instructions:
        "What people report in a chat as wrong or missing goes to those who look after it with `chat-reports__report`, where you have it from a place of yours. If this conversation began with such a report, `chat-reports__answer` tells the people there what became of it.",
      areUseful: Effect.flatMap(Caller, ({ threadId, isSubagent }) =>
        isSubagent ? Effect.succeed(false) : reporting.isUseful(threadId),
      ),
      tools: [
        PluginTool.make({
          name: "report",
          category: "write",
          mayRepeat: true,
          description: [
            "Hand on what somebody reports in a chat of yours: something that does not work, is wrong or is missing. Another agent looks into it, with rights that you do not have here.",
            "It gets the messages that you name, as they stand there with their files, and your summary, and nothing else that you know. Each message goes there once.",
            "What is said later below them about the same thing you hand on too, without a `title`: it goes to the same agent. Leave out what tells it nothing, such as thanks.",
            "You hear what becomes of it, and tell the people there then.",
          ].join(" "),
          input: Schema.Struct({
            messages: Schema.NonEmptyArray(Schema.NonEmptyString)
              .check(Schema.isMaxLength(10))
              .annotate({ description: "The messages that say it, by the numbers that they have as `message`" }),
            summary: Schema.NonEmptyString.check(Schema.isMaxLength(2000)).annotate({
              description: "What is wrong or wanted, as far as they say it: what they did, saw and expected",
            }),
            title: Schema.optionalKey(
              Schema.NonEmptyString.check(Schema.isMaxLength(80)).annotate({
                description:
                  "Of a new report, in 2 to 6 words. Leave it out for more of the last one from the same place",
              }),
            ),
          }),
          asks: {
            action: REPORT,
            of: Effect.fnUntraced(function* ({ messages, summary, title }) {
              const { threadId } = yield* Caller;
              const { projectId } = yield* Effect.catchTag(
                reporting.find(threadId, messages),
                ["NotFound", "Rejected"],
                toFailure,
              );
              const isAlways = yield* Effect.catchTag(
                work.asksForReports(projectId),
                ["NotFound", "Rejected"],
                toFailure,
              );
              const name = (yield* projects.list).find(({ id }) => id === projectId)?.name;
              return name === undefined
                ? yield* Tool.failed("The project for reports is gone.")
                : [
                    {
                      target: name,
                      detail: title === undefined ? summary : `${title}\n\n${summary}`,
                      category: "read" as const,
                      ...(isAlways ? { isForPerson: true } : {}),
                    },
                  ];
            }),
          },
          run: Effect.fnUntraced(function* ({ messages, summary, title }) {
            const { threadId } = yield* Caller;
            const sent = yield* Effect.catchTag(
              reporting.report({ threadId, messages, summary, title }),
              ["ChatError", "NotFound", "Rejected"],
              toFailure,
            );
            switch (sent._tag) {
              case "There":
                return "It is handed on. Say so to the people there in a sentence, and promise nothing. You are told what becomes of it.";
              case "Before":
                return "These messages were handed on before, and nothing of them is new. You are told what becomes of it.";
              case "Waits":
                return "It is kept and waits: so much was reported within the last hour that the next is taken only later. It goes on by itself then, so do not hand it on again. Say to the people there that their report waits and is looked at later.";
            }
          }),
        }),
        PluginTool.make({
          name: "answer",
          category: "write",
          mayRepeat: true,
          description:
            "Tell the people who reported this what became of it, once you know. Strangers read it in their chat: write what came of the report in a sentence or two, and nothing of logins, addresses inside, other people or other conversations. What you write anywhere else here they do not see.",
          input: Schema.Struct({
            text: Schema.NonEmptyString.check(Schema.isMaxLength(LONGEST_ANSWER)).annotate({
              description: "In the language of the report: “It is mended, and out with the next version.”",
            }),
          }),
          asks: {
            action: ANSWER,
            of: Effect.fnUntraced(function* ({ text }) {
              const { threadId } = yield* Caller;
              const at = yield* reporting.placeOf(threadId);
              return at === undefined
                ? yield* NOBODY
                : [{ target: at.tie.called, detail: text, category: "read" as const }];
            }),
          },
          run: Effect.fnUntraced(function* ({ text }, { callId }) {
            const { threadId } = yield* Caller;
            const at = yield* reporting.placeOf(threadId);
            if (at === undefined) {
              return yield* NOBODY;
            }
            yield* Effect.catchTag(reporting.answer(at, text, callId), ["NotFound", "Rejected"], toFailure);
            return "The agent of that chat tells them.";
          }),
        }),
      ],
    };
  }),
);
const NOBODY = Tool.failed("This conversation has no report from a chat, or the person has ended that since.");
