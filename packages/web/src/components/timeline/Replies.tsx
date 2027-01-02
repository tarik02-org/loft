import { showHidden } from "@loft/domain/hiddenText";
import { withMentionLinks } from "@loft/domain/mentionTags";
import { isToAgent, NOBODY, repliesIn } from "@loft/domain/replies";
import type { Reply } from "@loft/domain/replies";
import type { ItemHead } from "@loft/domain/Thread";
import type { Known } from "@loft/domain/Who";
import { useThreadId } from "@loft/client/thread/longParts";
import { Markdown } from "@loft/ui/Markdown";
import type { Streaming } from "@loft/ui/Markdown";
import { CalledContext, mentionChip } from "@loft/ui/MentionChip";
import { MentionLink } from "@loft/ui/MentionLink";
import { within } from "@loft/ui/kept";
import * as Plural from "@loft/utils/Plural";
import { MailIcon, MessagesSquareIcon, UserRoundIcon } from "lucide-react";
import { useContext } from "react";
import type { ReactNode } from "react";

import { PluginBoundary } from "#/components/plugins/PluginBoundary.tsx";
import { TimelineContext } from "#/components/timeline/context.ts";
import { lookedOf } from "@loft/plugin/host/contributed";
import { usePlugins } from "#/plugins/plugins.ts";

interface SaidTextProps {
  /** Of the row. */
  readonly id: string;
  readonly text: string;
  /** None for what is still being said. */
  readonly position: number | undefined;
  readonly streaming: Streaming;
  readonly isBrokenOff: boolean;
  /** Whether all of the text is there. */
  readonly isWhole: boolean;
}

/** What an agent wrote, with what of it goes to somebody outside set apart. */
export function SaidText({ id, text, position, streaming, isBrokenOff, isWhole }: SaidTextProps) {
  const { open } = useContext(TimelineContext);
  const parts = repliesIn(text, isWhole && streaming === false);
  const lastReply = parts.findLastIndex(({ _tag }) => _tag === "Reply");
  if (lastReply === -1) {
    // A tag that has only begun is not seen.
    const words = streaming === false ? text : parts.map((one) => one.text).join("");
    return <Markdown text={words} streaming={streaming} isBrokenOff={isBrokenOff} wraps={within(open, id)} />;
  }
  // The chats count only those that they send.
  const replies = parts.filter((one) => one._tag === "Reply" && !isToAgent(one));
  return parts.map((one, index) => {
    const isLast = index === parts.length - 1;
    const words = (
      <Markdown
        text={
          one._tag === "Reply" ? withMentionLinks(one.text, one.isClosed || (isWhole && streaming === false)) : one.text
        }
        streaming={isLast && streaming}
        isBrokenOff={isBrokenOff && isLast}
        wraps={within(open, `${id} ${one.start}`)}
      />
    );
    return one._tag === "Words" ? (
      <div key={one.start}>{words}</div>
    ) : (
      <ReplyBox key={one.start} reply={one} position={position} nth={replies.indexOf(one)}>
        {one.reaction !== undefined ? (
          <p className="text-sm">
            {one.reaction.isBack && <span className="text-muted-foreground">Takes back </span>}
            {showHidden(one.reaction.emoji)}
          </p>
        ) : one.forwards === undefined ? (
          words
        ) : (
          <p className="text-sm text-muted-foreground">Forwards {Plural.count(one.forwards.length, "message")}</p>
        )}
      </ReplyBox>
    );
  });
}

function ReplyBox({
  reply: { to },
  position,
  nth,
  children,
}: {
  readonly reply: Reply;
  readonly position: number | undefined;
  readonly nth: number;
  readonly children: ReactNode;
}) {
  const threadId = useThreadId();
  const { contributed } = usePlugins();
  if (to === NOBODY) {
    return <p className="my-1 text-xs text-muted-foreground">No reply needed</p>;
  }
  const isAgents = isToAgent({ to });
  const Icon = isAgents ? MailIcon : MessagesSquareIcon;
  const services = isAgents ? [] : lookedOf(contributed, "reply");
  const where = services.reduce<ReactNode>(
    (drawn, { plugin, key, thing: { Where } }) => (
      <PluginBoundary key={key} plugin={plugin} instead={drawn}>
        <Where threadId={threadId} to={to} position={position} nth={nth}>
          {drawn}
        </Where>
      </PluginBoundary>
    ),
    <span className="truncate">To {isAgents ? "another agent" : to}</span>,
  );
  return (
    <section className="my-2 rounded-xl border border-border/60 px-3 py-2">
      <div className="mb-1 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground select-none">
        <Icon aria-hidden className="size-3 shrink-0" />
        {where}
      </div>
      <CalledContext value={(id) => <Called to={to} id={id} />}>{children}</CalledContext>
    </section>
  );
}

/** Whom a reply calls: as other people in messages, or by the name alone where nobody was called. */
function Called({ to, id }: { readonly to: string; readonly id: string }) {
  const threadId = useThreadId();
  const { contributed } = usePlugins();
  const [chat] = lookedOf(contributed, "reply");
  if (chat === undefined) {
    return showHidden(id);
  }
  const { Mentioned } = chat.thing;
  return (
    <PluginBoundary plugin={chat.plugin} instead={showHidden(id)}>
      <Mentioned threadId={threadId} to={to} id={id}>
        {(name, who) => (who === undefined ? showHidden(name) : <NamedPerson name={name} who={who} />)}
      </Mentioned>
    </PluginBoundary>
  );
}
function NamedPerson({ name, who }: { readonly name: string; readonly who: Known }) {
  const { contributed } = usePlugins();
  return lookedOf(contributed, "writer").reduce<ReactNode>(
    (drawn, { plugin, key, thing: { Linked } }) => (
      <PluginBoundary key={key} plugin={plugin} instead={drawn}>
        <Linked writer={who}>{(mention) => (mention === undefined ? drawn : <MentionLink mention={mention} />)}</Linked>
      </PluginBoundary>
    ),
    <span className={mentionChip("items-baseline")}>
      <UserRoundIcon aria-hidden className="size-3 shrink-0 self-center text-icon-muted" />
      <span className="truncate">{showHidden(name)}</span>
    </span>,
  );
}

/** That nobody got an answer to a message from a service. */
export function Unanswered({ item }: { readonly item: ItemHead | undefined }) {
  const threadId = useThreadId();
  const { contributed } = usePlugins();
  const sentAs = item?.content._tag === "User" ? item.content.sentAs : undefined;
  return (
    sentAs !== undefined &&
    lookedOf(contributed, "reply").map(({ plugin, key, thing: { Unanswered: View } }) => (
      <PluginBoundary key={key} plugin={plugin} instead={null}>
        <View threadId={threadId} sentAs={sentAs} />
      </PluginBoundary>
    ))
  );
}
