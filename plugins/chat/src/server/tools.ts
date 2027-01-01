import { ask } from "@loft/database/Store";
import { parseMentionHref, renderMention } from "@loft/domain/Mention";
import { ProjectId } from "@loft/domain/Project";
import { ThreadId } from "@loft/domain/Thread";
import { ATTACHMENTS, WORKSPACE } from "@loft/domain/WorkspaceFile";
import type { NotFound, Rejected } from "@loft/domain/error";
import * as Tool from "@loft/engine/Tool";
import { Caller } from "@loft/plugin/server/Caller";
import * as PluginTool from "@loft/plugin/server/PluginTool";
import type { NamedFile } from "@loft/plugin/server/ProjectFiles";
import { Projects } from "@loft/plugin/server/Projects";
import { Threads } from "@loft/plugin/server/Threads";
import { Tools } from "@loft/plugin/server/Tools";
import * as Excerpt from "@loft/utils/Excerpt";
import * as PosixPath from "@loft/utils/PosixPath";
import type { ChatError } from "effect/chat/ChatError";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { CHAT } from "../contract/Chat.ts";
import { Chats } from "./Chats.ts";
import { ChatStore } from "./ChatStore.ts";
import { HAND_ON_TOOL } from "./handing.ts";
import type { Destination } from "./handing.ts";
import { isPersonsOwn } from "./telling.ts";

/** By the project that a place goes to. */
const HAND_ON = PluginTool.makeAction({
  plugin: CHAT,
  name: "hand-on",
  does: "hand a chat on to a thread in",
});

const SEND_FILES = PluginTool.makeAction({ plugin: CHAT, name: "send-files", does: "send files to" });

const linkedTo = (link: string, kind: "project" | "thread") => {
  const mention = parseMentionHref(link.trim());
  return mention === undefined || mention.plugin !== undefined || mention.kind !== kind
    ? Tool.failed(`${link} is no link to a ${kind}`)
    : Effect.succeed(mention.id);
};

const MOST_FILES = 10;
/** Telegram takes 1024 signs beside a file, and has some of its own among them. */
const LONGEST_TEXT = 900;
/** What came to the conversation or was made in it is only in the workspace, and agents know it by its path alone. */
const named = ({ at, path }: { readonly at?: string; readonly path: string }): NamedFile => ({
  at: at ?? (PosixPath.isWithin(path, ATTACHMENTS) ? WORKSPACE : undefined),
  path,
});

const input = Schema.Struct({
  place: Schema.NonEmptyString.annotate({ description: "Its short name, as for a reply: `harbour`" }),
  message: Schema.optionalKey(
    Schema.NonEmptyString.annotate({
      description:
        "Of a channel that you read in bundles: words of the one message there that is a matter of its own, exactly as they stand. The channel stays with you, and the conversation below that message goes on. In the person's direct chat: the number of their message. With `title`, start a thread below just that message. With `thread`, omit the number for their last message",
    }),
  ),
  title: Schema.optionalKey(
    Schema.NonEmptyString.check(Schema.isMaxLength(80)).annotate({
      description: "What the new thread is called, in 2 to 6 words. Not with `thread`",
    }),
  ),
  project: Schema.optionalKey(
    Schema.String.annotate({
      description: "Where the new thread is, `loft:project/…`; in the project of this one without it",
    }),
  ),
  thread: Schema.optionalKey(
    Schema.String.annotate({
      description:
        "An existing thread, `loft:thread/…`. For a direct message from the person, only the thread that wrote there and that they are answering. Otherwise only if the person says so",
    }),
  ),
});

const toFailure = (error: ChatError | NotFound | Rejected) =>
  new Tool.ToolFailure({
    message:
      error._tag === "ChatError"
        ? "The service does not say now what was written there. Try it later."
        : error._tag === "NotFound"
          ? "The thread or the project is gone."
          : error.detail,
  });

/** Lets an agent give a chat that it has to another thread. */
export const tools = Tools.addMade(
  Effect.gen(function* () {
    const store = yield* ChatStore;
    const projects = yield* Projects;
    const threads = yield* Threads;
    const { files: sending, handing, filesOf } = yield* Chats;

    const destinationOf = Effect.fnUntraced(function* ({ title, project, thread }: typeof input.Type) {
      const { projectId: own } = yield* Caller;
      if (thread !== undefined && (title !== undefined || project !== undefined)) {
        return yield* Tool.failed("Give either `thread`, or the `title` and `project` of a new one.");
      }
      const there = thread === undefined ? undefined : ThreadId.make(yield* linkedTo(thread, "thread"));
      const known = there === undefined ? undefined : yield* Effect.option(threads.get(there));
      if (known?._tag === "None") {
        return yield* Tool.failed("There is no such thread.");
      }
      if (there === undefined && title === undefined) {
        return yield* Tool.failed("Give the new thread a `title`.");
      }
      const wanted =
        known?.value.projectId ?? (project === undefined ? own : ProjectId.make(yield* linkedTo(project, "project")));
      const all = yield* projects.list;
      const [from, to] = [own, wanted].map((id) => all.find((one) => one.id === id));
      if (from === undefined || to === undefined || (to.id !== own && to.zoneId !== from.zoneId)) {
        return yield* Tool.failed("There is no such project, or it is in a zone you cannot reach.");
      }
      const destination: Destination =
        there === undefined
          ? { _tag: "New", projectId: to.id, title: title ?? "" }
          : { _tag: "There", threadId: there };
      return { destination, project: to, isOwn: to.id === own, title: known?.value.title ?? title ?? "" };
    });

    return {
      instructions:
        "A conversation in a chat that is a matter of its own does not have to stay here: `chat__hand_on` gives its place to a thread that is begun for it. `chat__fetch_files` gets what came with a message there and was not fetched. `chat__send_files` answers there with files and pictures.",
      areUseful: Effect.gen(function* () {
        const { threadId } = yield* Caller;
        return (yield* ask(store.ties.ofThread(threadId))).length > 0;
      }),
      tools: [
        PluginTool.make({
          name: "fetch_files",
          category: "read",
          mayRepeat: true,
          description:
            "Get the files that came with a message of a chat of yours, where it says that they were not fetched. You see pictures at once, and find all of them in your workspace.",
          input: Schema.Struct({
            message: Schema.NonEmptyString.annotate({ description: "The number that it has as `message`: `418`" }),
          }),
          run: Effect.fnUntraced(function* ({ message }, { callId }) {
            const { threadId } = yield* Caller;
            const files = yield* Effect.catchTag(
              filesOf({ threadId, callId }, message),
              ["ChatError", "Rejected", "NotFound"],
              (error) =>
                error._tag === "ChatError"
                  ? new Tool.ToolFailure({
                      message: "The service does not give out these files now, or they are too large.",
                    })
                  : toFailure(error),
            );
            return files.length === 0
              ? yield* Tool.failed("No files came with that message.")
              : {
                  text: files.map(({ name, path }) => `${Excerpt.line(name)}: ${path} at workspace`).join("\n"),
                  images: files.flatMap(({ image = [] }) => image),
                };
          }),
        }),
        PluginTool.make({
          name: "send_files",
          category: "write",
          leavable: true,
          description:
            "Answer in a place of this conversation in a chat with files, together with what you say of them as `text`. Pictures are shown there, and all else is there to download.",
          input: Schema.Struct({
            to: Schema.NonEmptyString.annotate({ description: "The place by its short name, as for a reply" }),
            files: Schema.Array(Schema.Struct({ at: Schema.optionalKey(Schema.String), path: Schema.NonEmptyString }))
              .check(Schema.isMinLength(1), Schema.isMaxLength(MOST_FILES))
              .annotate({
                description:
                  "Of `workspace`, where pictures are too that you have made, or of an environment. Together up to 50 MB",
              }),
            text: Schema.optionalKey(
              Schema.String.check(Schema.isMaxLength(LONGEST_TEXT)).annotate({
                description: "What is said of them, in a sentence or two. More goes into a reply",
              }),
            ),
          }),
          asks: {
            action: SEND_FILES,
            of: Effect.fnUntraced(function* ({ to, files, text = "" }, { callId, isForOutside }) {
              const { called, names, pictures } = yield* sending.foresee({ to, files: files.map(named), text }, callId);
              return [
                {
                  target: called,
                  detail: text,
                  about: names.join(", "),
                  ...(pictures.length === 0 ? {} : { pictures }),
                  // It has only files that the agent may read in this turn, and could tell what is in them.
                  isAnswer: true,
                  ...(isForOutside
                    ? { doubt: "Somebody other than you has a hand in this. Look at what goes out." }
                    : {}),
                },
              ];
            }),
          },
          run: ({ to, files, text = "" }, { callId }) => sending.send({ to, files: files.map(named), text }, callId),
        }),
        PluginTool.make({
          name: HAND_ON_TOOL,
          category: "write",
          mayRepeat: true,
          description: [
            "Hand a place of this conversation on to a thread of its own, which is begun for it. Its agent gets the last message from there anew, with what was said there before, and all that is written there later goes to it and not to you. It knows nothing else of what you know, so nothing is told for you.",
            "In the person's direct chat, only the selected message goes to the other thread, without the chat history. Replies below it follow it. The chat stays here.",
            "For a matter that takes work or goes on for longer, and not for what you can answer now. Do not answer there yourself then: the new agent does.",
            "The person may have to agree.",
          ].join(" "),
          input,
          asks: {
            action: HAND_ON,
            of: Effect.fnUntraced(function* (given, { callId, isForOutside }) {
              const { threadId } = yield* Caller;
              // It runs again after a restart, and the place is gone from here by then.
              if (yield* handing.isDone({ threadId, callId, place: given.place, message: given.message })) {
                return [];
              }
              const handed = yield* Effect.catchTag(
                handing.handable(threadId, given.place, given.message),
                ["ChatError", "NotFound", "Rejected"],
                toFailure,
              );
              const { destination, project, isOwn, title } = yield* destinationOf(given);
              yield* Effect.catchTag(handing.mayGo(handed, destination, given), ["NotFound", "Rejected"], toFailure);
              const { called } = handed.tie;
              const isOwnWord = !isForOutside && isPersonsOwn(handed.turn);
              const isDirect = handed._tag === "Message" && handed.isDirect;
              if (isDirect && !isOwnWord) {
                return yield* Tool.failed("Only the person you work for can have you hand on their direct message.");
              }
              if (destination._tag === "There" && !isOwnWord) {
                // It knows more than whoever writes there may hear.
                return yield* Tool.failed(
                  "Only the person you work for can have you hand a place on to a thread that is there. Begin a new one for it.",
                );
              }
              // Their own message goes on as theirs, to where they have got something from.
              const needsNoCheck = isDirect ? destination._tag === "There" : isOwn;
              return isOwnWord && needsNoCheck
                ? []
                : [
                    {
                      target: project.name,
                      detail: `${handed._tag === "Place" ? called : `“${Excerpt.start(Excerpt.line(handed.message.text), 200)}” in ${called}`} goes on in ${destination._tag === "New" ? "a new thread, " : ""}“${title}”`,
                    },
                  ];
            }),
          },
          run: Effect.fnUntraced(function* (given, { callId }) {
            const { threadId } = yield* Caller;
            const { destination } = yield* destinationOf(given);
            const { id, title } = yield* Effect.catchTag(
              handing.handOn({ threadId, callId, place: given.place, message: given.message }, destination),
              ["ChatError", "NotFound", "Rejected"],
              toFailure,
            );
            const other = renderMention({ kind: "thread", id, label: title });
            return (yield* handing.isOwners(threadId, given.place))
              ? `It is with ${other} now, which answers below their message. Say nothing about it, not even that it goes on there: \`<reply to="nobody"/>\`.`
              : `${given.message === undefined ? given.place : "It"} goes on in ${other}, whose agent has the last message from there now. Do not answer it here.`;
          }),
        }),
      ],
    };
  }),
);
