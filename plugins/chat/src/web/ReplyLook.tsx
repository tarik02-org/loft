import type { ThreadId } from "@loft/domain/Thread";
import type { Known } from "@loft/domain/Who";
import { CheckIcon } from "lucide-react";
import type { ReactNode } from "react";

import { useMentioned, useReplies } from "../client/chat.ts";
import type { ShownMessage, ShownReplies, ShownReply } from "../ChatRpcs.ts";
import { placeNamed } from "../names.ts";

export interface WhereProps {
  readonly threadId: ThreadId;
  readonly to: string;
  readonly position: number | undefined;
  readonly nth: number;
  readonly children: ReactNode;
}

/** Why one did not get there. */
const missingOf = (
  { state, reason }: ShownReply,
  place: ShownReplies["places"][number] | undefined,
): string | undefined => {
  switch (state) {
    case "writing":
    case "sent":
      return undefined;
    case "waiting":
      return "Not delivered yet: the chat isn't accepting it right now";
    case "refused":
      return place === undefined
        ? "Not sent: this chat doesn't exist"
        : place.isGone
          ? "Not sent: this chat now goes to another thread"
          : "Not sent: no one in the chat asked during this turn";
    case "failed":
      return `Not sent. ${reason ?? ""}`;
  }
};

/** Whose message it is about, which opens in its service. */
function Written({ message: { by, url }, before }: { readonly message: ShownMessage; readonly before: string }) {
  const words = `${before} ${by ?? "you"}`;
  return url === null ? (
    <span className="truncate">{words}</span>
  ) : (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      className="truncate rounded-sm outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring"
    >
      {words}
    </a>
  );
}

/** Where a reply goes, and whether it got there. */
export function Where({ threadId, to, position, nth, children }: WhereProps) {
  const { data } = useReplies(threadId);
  const place = placeNamed(data?.places ?? [], to);
  const reply = data?.replies.find((one) => one.position === position && one.nth === nth);
  const missing = reply === undefined ? undefined : missingOf(reply, place);
  return (
    <>
      {place === undefined ? children : <span className="truncate">To {place.called}</span>}
      {reply !== undefined && reply.on !== null && <Written message={reply.on} before="in answer to" />}
      {reply?.forwarded.map((message, index) => (
        <Written key={message.url ?? index} message={message} before={index === 0 ? "from" : "and"} />
      ))}
      {reply?.state === "sent" && <CheckIcon aria-label="Sent" className="size-3 shrink-0" />}
      {missing !== undefined && <span className="text-warning">{missing}</span>}
    </>
  );
}

export interface MentionedProps {
  readonly threadId: ThreadId;
  readonly to: string;
  readonly id: string;
  readonly children: (name: string, who: Known | undefined) => ReactNode;
}
/** Whom a reply mentions. */
export function Mentioned({ threadId, to, id, children }: MentionedProps) {
  const { data } = useMentioned(threadId, to, id);
  return children(data?.name ?? id, data?.who ?? undefined);
}

export interface UnansweredProps {
  readonly threadId: ThreadId;
  readonly sentAs: string;
}
/** At a message from a chat: that its writer has changed it since, or that nobody has answered it. */
export function Unanswered({ threadId, sentAs }: UnansweredProps) {
  const { data } = useReplies(threadId);
  return (
    <>
      {data?.edited.includes(sentAs) === true && <span>· Edited</span>}
      {data?.silences.includes(sentAs) === true && <span className="text-warning">No answer</span>}
    </>
  );
}
