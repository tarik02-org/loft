import type { Reacting } from "@loft/plugin-chat/contract/Connections";
import * as SlackChat from "@effect/chat-slack/SlackChat";
import type { SlackWebApi } from "@effect/chat-slack/SlackWebApi";
import { ChatError, InvalidRequest } from "effect/chat/ChatError";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { PLUGIN } from "../Workspace.ts";

/** One of the workspace's own, as people write it. */
const OWN = /^:([a-z0-9_'+-]+):$/;
/** Slack says so where it is as it was to be. */
const IS_SO = new Set(["already_reacted", "no_reaction"]);

const nameOf = (emoji: string): string | undefined =>
  OWN.exec(emoji)?.[1] ?? Option.getOrUndefined(SlackChat.emojiToName(emoji));
const isSo = ({ reason }: ChatError): boolean => "detail" in reason && IS_SO.has(reason.detail ?? "");
const unknown = () =>
  new ChatError({ platform: PLUGIN, op: "react", reason: new InvalidRequest({ detail: "invalid_name" }) });

/** Puts reactions on messages in Slack, and takes the bot's own back. */
export const reactingWith = (api: SlackWebApi["Service"]): Reacting => ({
  kinds: "any emoji, and those of the workspace by their names, such as `:shipit:`",
  set: Effect.fnUntraced(function* (thread, messageId, { emoji, isBack }) {
    const channel = Option.getOrUndefined(SlackChat.parts(thread))?.channel;
    const name = nameOf(emoji);
    if (channel === undefined || name === undefined) {
      return yield* unknown();
    }
    return yield* api.call(isBack ? "reactions.remove" : "reactions.add", { channel, timestamp: messageId, name }).pipe(
      Effect.asVoid,
      Effect.catchTag("ChatError", (error) => (isSo(error) ? Effect.void : Effect.fail(error))),
    );
  }),
});
