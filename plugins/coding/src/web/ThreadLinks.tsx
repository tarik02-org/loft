import type { Thread } from "@loft/domain/Thread";
import type { TabAddress } from "@loft/plugin/client/Tab";
import type { WakingThing } from "@loft/plugin/web/Listed";
import { useStart } from "@loft/plugin/client/start";
import { useTabs } from "@loft/plugin/client/Tabs";
import { carrying } from "@loft/plugin/kit/carried";
import { ContextMenu } from "@loft/ui/ContextMenu";
import { copyText } from "@loft/ui/copying";
import { GlanceRow, GlanceRows } from "@loft/ui/glance";
import { OPENS } from "@loft/ui/opens";
import { cn } from "@loft/ui/utils";
import {
  BellIcon,
  BellOffIcon,
  BellRingIcon,
  ExternalLinkIcon,
  LinkIcon,
  TriangleAlertIcon,
  UnlinkIcon,
} from "lucide-react";
import type { ComponentProps, ReactNode } from "react";

import type { Link } from "../Link.ts";
import { useForgeOf, useOpened, useOverview, useUnlink, useWatch } from "../client/coding.ts";
import { inStacks, isOver, shortNameOf } from "../contract/Forge.ts";
import type { ItemRef } from "../contract/Forge.ts";
import { SpokenItems } from "./SpokenItems.tsx";
import { StackMark } from "./StackRows.tsx";
import { CHECKED_LOOKS, lookOf } from "./presentation.tsx";
import { useItemMention } from "./useItemLabel.tsx";

interface ThreadLinksProps {
  readonly thread: Thread;
  readonly open: (ref: ItemRef) => TabAddress;
}

/** Merged or closed. */
const hasEnded = ({ glance }: Link): boolean => glance !== null && isOver(glance.state);

/** Those of a subagent are those of the thread that it works for. What has ended comes last. */
const useLinks = ({ id, parent }: Thread) =>
  inStacks(
    useOverview().links.filter(({ threadId }) => threadId === (parent?.threadId ?? id)),
    ({ ref, glance }) => ({ ref, stack: glance?.stack }),
  ).toSorted((one, other) => Number(hasEnded(one)) - Number(hasEnded(other)));

/** While a thread is open: what it is about is looked at more often. */
export function ThreadOpened({ thread }: Pick<ThreadLinksProps, "thread">) {
  useOpened(thread.parent?.threadId ?? thread.id);
  return null;
}

/** Beside the thread, at a glance: the pull requests and issues that it is about, and others that it spoke of. */
export function ThreadLinkRows({ thread, open }: ThreadLinksProps) {
  const links = useLinks(thread);
  return (
    <>
      <GlanceRows
        rows={links.map((link) => (
          <LinkRow key={link.id} link={link} open={open} />
        ))}
        of="pull requests and issues"
      />
      <SpokenItems thread={thread} links={links} open={open} />
    </>
  );
}

/** In the row of the thread: its pull request, or of several the first that is open, and how many more there are. */
export function ThreadPulls({ thread }: Pick<ThreadLinksProps, "thread">) {
  const pulls = useLinks(thread).filter(({ ref }) => ref.kind === "pull");
  const [shown] = pulls;
  return shown === undefined ? null : <PullMark link={shown} more={pulls.length - 1} />;
}

function PullMark({ link: { ref, glance }, more }: Pick<LinkProps, "link"> & { readonly more: number }) {
  const { forge } = useForgeOf(ref);
  const look = lookOf(ref, glance?.state ?? "open", glance?.status);
  const name = shortNameOf(ref, forge);
  return (
    <span
      role="img"
      aria-label={`${name}, ${look.label}${more === 0 ? "" : `, and ${more} more`}`}
      data-tells-outcome={glance !== null && isOver(glance.state) ? "" : undefined}
      className={cn("flex shrink-0 items-center gap-1 tabular-nums", look.tone)}
    >
      <look.icon className="size-3.5" />
      {name}
      {more > 0 && <span className="text-faint-foreground">+{more}</span>}
    </span>
  );
}

interface LinkProps {
  readonly link: Link;
  readonly open: ThreadLinksProps["open"];
}

function useLink({ link, open }: LinkProps) {
  const { ref, glance, isWatched, problem } = link;
  const tabs = useTabs();
  const start = useStart();
  const { forge } = useForgeOf(ref);
  const look = lookOf(ref, glance?.state ?? "open", glance?.status);
  const checked =
    glance === null || glance.checked === null || hasEnded(link) ? undefined : CHECKED_LOOKS[glance.checked];
  const says = [
    glance?.title,
    look.label,
    checked?.label,
    glance?.hasConflicts === true ? "Has conflicts" : "",
    problem,
  ]
    .filter((part) => part !== undefined && part !== null && part !== "")
    .join("\n");
  return {
    look,
    says,
    name: shortNameOf(ref, forge),
    signs: (
      <>
        {checked !== undefined && <checked.icon className={cn("size-3 shrink-0", checked.tone)} />}
        {(glance?.hasConflicts === true || problem !== null) && (
          <TriangleAlertIcon className="size-3 shrink-0 text-warning-foreground" />
        )}
        {isWatched && <BellRingIcon className="size-3 shrink-0" />}
      </>
    ),
    show: () => {
      start(tabs.open(open(ref)));
    },
  };
}

function LinkRow(props: LinkProps) {
  const { look, says, name, signs, show } = useLink(props);
  const mention = useItemMention(props.link.ref);
  const title = props.link.glance?.title;
  return (
    <LinkMenu link={props.link} render={<div />}>
      <GlanceRow
        {...OPENS}
        icon={<look.icon className={look.tone} />}
        tip={says}
        className={cn(hasEnded(props.link) && "text-muted-foreground")}
        detail={
          <>
            {props.link.glance?.stack !== undefined && <StackMark {...props.link.glance.stack} />}
            {title !== undefined && name}
            {signs}
          </>
        }
        onCarry={carrying(mention)}
        onClick={show}
      >
        {title ?? name}
      </GlanceRow>
    </LinkMenu>
  );
}

interface WakingLinkProps {
  readonly id: string;
  readonly open: ThreadLinksProps["open"];
  readonly children: (thing: WakingThing) => ReactNode;
}

/** One that a thread waits for, as what will wake that. */
export function WakingLink({ id, open, children }: WakingLinkProps) {
  const link = useOverview().links.find((one) => one.id === id);
  return link === undefined ? (
    children({ icon: BellRingIcon, entries: [] })
  ) : (
    <Waking link={link} open={open}>
      {children}
    </Waking>
  );
}

function Waking({ link, open, children }: LinkProps & Pick<WakingLinkProps, "children">) {
  const { id, ref, glance } = link;
  const tabs = useTabs();
  const start = useStart();
  const watch = useWatch();
  return children({
    icon: lookOf(ref, glance?.state ?? "open", glance?.status).icon,
    mention: useItemMention(ref),
    open: () => {
      start(tabs.open(open(ref)));
    },
    entries: [
      {
        label: "Stop waking the thread",
        icon: BellOffIcon,
        onSelect: () => {
          watch.mutate({ id, isWatched: false }, { failed: "Couldn't change what wakes the thread" });
        },
      },
    ],
  });
}

interface LinkMenuProps {
  readonly link: Link;
  readonly render: ComponentProps<typeof ContextMenu>["render"];
  readonly children: ReactNode;
}

function LinkMenu({ link, render, children }: LinkMenuProps) {
  const { id, ref, glance, isWatched } = link;
  const watch = useWatch();
  const unlink = useUnlink();
  const { forge } = useForgeOf(ref);
  return (
    <ContextMenu
      render={render}
      entries={() => [
        !hasEnded(link) && {
          label: isWatched ? "Stop waking the thread" : "Wake the thread on updates",
          icon: isWatched ? BellOffIcon : BellIcon,
          onSelect: () => {
            watch.mutate({ id, isWatched: !isWatched }, { failed: "Couldn't change what wakes the thread" });
          },
        },
        glance !== null && {
          label: `Open on ${forge?.name ?? "its host"}`,
          icon: ExternalLinkIcon,
          onSelect: () => {
            window.open(glance.url, "_blank", "noopener,noreferrer");
          },
        },
        glance !== null && {
          label: "Copy link",
          icon: LinkIcon,
          onSelect: () => {
            copyText(glance.url);
          },
        },
        "separator",
        {
          label: "Unlink from this thread",
          icon: UnlinkIcon,
          onSelect: () => {
            unlink.mutate({ id }, { failed: "Couldn't unlink it" });
          },
        },
      ]}
    >
      {children}
    </ContextMenu>
  );
}
