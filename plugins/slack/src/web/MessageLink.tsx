import type { FoundPage, MentionLook } from "@loft/plugin/web/Mentions";
import type { ComponentProps, ReactNode } from "react";

import { idOfMessage } from "../messageAddress.ts";
import type { MessageAddress } from "../messageAddress.ts";
import { MARK as Mark } from "./mark.ts";
import { useChannels } from "./slack.ts";

/** Where it leads: `Thread in #tide-worker`. With whom a direct chat is, is not said. */
function useNameOf({ host, channel, ts }: MessageAddress): string {
  const channels = useChannels();
  if (channel.startsWith("D")) {
    return "Direct chat in Slack";
  }
  const known = channels?.find((one) => one.host === host && one.id === channel)?.name;
  return ts === undefined ? (known ?? "Channel in Slack") : `Thread in ${known ?? "Slack"}`;
}

/** A thread or a channel of Slack that somebody speaks of, in the words that they gave it. */
export const MessageLink = ({ written, children }: ComponentProps<MentionLook["Label"]>) =>
  children({ title: written, icon: <Mark className="size-3.5 shrink-0" /> });

interface MessagePageProps {
  readonly message: MessageAddress;
  readonly children: (page: FoundPage) => ReactNode;
}
/** The same by its address, which says nothing to people. */
export const MessagePage = ({ message, children }: MessagePageProps) =>
  children({ id: idOfMessage(message), name: useNameOf(message) });
