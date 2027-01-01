import * as SlackChat from "@effect/chat-slack/SlackChat";
import type { SlackWebApi } from "@effect/chat-slack/SlackWebApi";
import { keepSaying } from "@loft/plugin-chat/contract/WorkSign";
import type { WorkSign } from "@loft/plugin-chat/contract/WorkSign";
import type { ChatAdapter } from "effect/chat/ChatAdapter";
import { ChatError, Unsupported } from "effect/chat/ChatError";
import type { ChatThread } from "effect/chat/ChatThread";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { PLUGIN } from "../Workspace.ts";

/** Slack takes a status away after two minutes. */
const STATUS = { pace: "1 second", lasts: "50 seconds" } as const;
const TAKEN_BACK_WITHIN = "3 seconds";

/** As Slack shows it: `Loft is running a command…` in the thread. What stands in no thread has no such status. */
export const atWorkIn = (api: SlackWebApi["Service"], thread: ChatThread): WorkSign | undefined => {
  const { channel, threadTs } = Option.getOrUndefined(SlackChat.parts(thread)) ?? {};
  if (channel === undefined || threadTs === undefined) {
    return undefined;
  }
  const say = (status: string) =>
    api.call("assistant.threads.setStatus", { channel_id: channel, thread_ts: threadTs, status }, { retry: false });
  return {
    hasAnswer: false,
    show: (now) =>
      keepSaying({ ...STATUS, now: Effect.map(now, ({ step = "thinking" }) => `is ${step}…`), say }).pipe(
        // An answer takes it away too, but not every turn ends with one.
        Effect.onInterrupt(() => Effect.ignore(Effect.timeoutOption(Effect.interruptible(say("")), TAKEN_BACK_WITHIN))),
      ),
  };
};

const edit = (_reason: ChatError["reason"], error: ChatError) =>
  error.retry === "uncertain"
    ? Effect.fail(error)
    : Effect.andThen(
        Effect.logDebug("Slack does not stream an answer", { error }),
        new ChatError({
          platform: PLUGIN,
          op: error.op,
          reason: new Unsupported({ capability: "nativeStream", cause: error }),
        }),
      );

/** Has answers grow by edits where Slack does not take its own way to stream, for whatever reason. */
export const editingInstead = (adapter: ChatAdapter): ChatAdapter => {
  const { nativeStream } = adapter;
  return nativeStream === undefined
    ? adapter
    : {
        ...adapter,
        nativeStream: {
          ...nativeStream,
          start: (thread, options) =>
            nativeStream.start(thread, options).pipe(
              // One that may have begun is there, and one that is too long is only cut.
              Effect.catchReasons("ChatError", {
                RateLimited: edit,
                Transport: edit,
                PlatformUnavailable: edit,
                NoAdapter: edit,
                Unauthenticated: edit,
                Forbidden: edit,
                NotFound: edit,
                InvalidRequest: edit,
                InvalidResponse: edit,
                Unknown: edit,
              }),
            ),
        },
      };
};
