import { calledOf } from "@loft/domain/Who";
import * as Excerpt from "@loft/utils/Excerpt";
import type { ChatAdapter, File } from "effect/chat/ChatAdapter";
import type { ChatMessage } from "effect/chat/ChatMessage";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import type { ChatConnection } from "../contract/Connections.ts";
import { viaOf } from "./bringing.ts";
import { threadAt } from "./store/ties.ts";
import type { Tie } from "./store/ties.ts";

/** What a thread hangs below is in the channel. */
export const messageOf = (
  { adapter }: ChatConnection,
  { place, channel }: Pick<Tie, "place" | "channel">,
  id: string,
) =>
  Effect.catchTag(adapter.fetchMessage(threadAt(place), id), "ChatError", (error) =>
    error.retry === "denied" && place !== channel ? adapter.fetchMessage(threadAt(channel), id) : Effect.fail(error),
  );

/** A name that somebody gave themselves, without signs that would be more than that in Markdown. */
const plain = (name: string): string => Excerpt.line(name).replaceAll(/[*_`~[\]()<>\\]/g, "");
const missing = (names: ReadonlyArray<string>) =>
  names.length === 0 ? [] : [`(${names.map((name) => `“${plain(name)}”`).join(", ")} did not come through.)`];

/**
 * What somebody wrote, for a place that its service cannot forward it to: with who that was and where, and with its files.
 * It leads to the message, for those who can open that.
 */
export const quotationOf = Effect.fnUntraced(function* (
  { adapter, serviceName, who, readable, linkTo }: ChatConnection,
  { called }: Pick<Tie, "called">,
  message: ChatMessage,
  { descriptor: { capabilities, limits } }: ChatAdapter,
) {
  const { known } = yield* who(message.author.id);
  const url = linkTo(message.thread, message.id);
  const about = `${plain(calledOf(known))} in ${plain(viaOf(serviceName, called))}`;
  const files: Array<File> = [];
  const lost: Array<string> = [];
  for (const file of message.attachments) {
    const { name = "file", contentType = "application/octet-stream" } = file;
    const content =
      capabilities.has("files") && files.length < limits.filesPerMessage
        ? yield* Stream.mkUint8Array(adapter.download(message.thread, file, { maxBytes: limits.uploadBytes })).pipe(
            Effect.tapError((error) => Effect.logWarning("A file was not forwarded", { error })),
            Effect.catchTag("ChatError", (error) => (error.retry === "denied" ? Effect.undefined : Effect.fail(error))),
          )
        : undefined;
    if (content === undefined) {
      lost.push(name);
    } else {
      files.push({ name, contentType, content });
    }
  }
  const text = (yield* readable(message)).trim();
  return {
    markdown: [
      `**${url === null ? about : `[${about}](${url})`}**`,
      ...(text === "" ? [] : [text.replaceAll(/^/gm, "> ")]),
      ...missing(lost),
    ].join("\n\n"),
    files,
    unattachedNote: (all: ReadonlyArray<File>) => missing(all.map(({ name }) => name)).join(""),
  };
});
