import { renderMention } from "@loft/domain/Mention";
import { showHidden } from "@loft/domain/hiddenText";
import { ThreadId } from "@loft/domain/Thread";
import { makeItemKind } from "@loft/plugin/ItemKind";
import * as Iso from "@loft/utils/Iso";
import * as Schema from "effect/Schema";

/** What other threads have sent to the chat that the owner has with a bot, since they wrote there last. */
export const Others = Schema.Struct({
  /** Of the chat: `Telegram`. */
  serviceName: Schema.String,
  /** One for each thread, with the last that it has sent. */
  all: Schema.Array(
    Schema.Struct({
      threadId: ThreadId,
      /** As it was called then. */
      title: Schema.String,
      /** In milliseconds since the epoch. */
      at: Schema.Finite,
      /** How it began. */
      words: Schema.String,
    }),
  ),
});
export type Others = typeof Others.Type;

/** In a line, for people. */
export const saysOf = ({ serviceName, all }: Others): string => {
  const [first, ...more] = all;
  return `${more.length === 0 ? `“${first?.title ?? ""}”` : `${all.length} threads`} wrote to you in ${serviceName}`;
};

export const OTHERS = makeItemKind({
  plugin: "chat",
  name: "others",
  version: 1,
  data: Others,
  text: (others) =>
    [
      saysOf(others),
      `The person you work for has got these in ${others.serviceName} from other conversations, and may write to you about one of them. If a message is about one, give it to that conversation with \`chat__hand_on\`, and do not answer it yourself. If you cannot tell which one is meant, ask in one sentence.`,
      ...others.all.map(
        ({ threadId, title, at, words }) =>
          `- ${renderMention({ kind: "thread", id: threadId, label: title })}, ${Iso.minute(at)} UTC${words === "" ? "" : `: “${showHidden(words)}”`}`,
      ),
    ].join("\n"),
});
