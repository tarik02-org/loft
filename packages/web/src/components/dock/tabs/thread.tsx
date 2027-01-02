import { useIsUnsure } from "@loft/client/connection/connection";
import { isAwaited } from "@loft/domain/Request";
import { isAtWork } from "@loft/domain/Thread";
import { Trouble } from "@loft/ui/Trouble";
import { Waiting } from "@loft/ui/Waiting";
import { BotIcon, MessageSquareIcon } from "lucide-react";

import { useThread } from "@loft/client/queries/broughtThreads";
import { useRequestsOf, useWaitsOf } from "@loft/client/queries/lists";
import { useThreadMenu } from "#/components/projects/menus.ts";
import { isNews, standingOf } from "@loft/client/projects/threadList";
import { needsPerson } from "@loft/client/timeline/awaited";
import { Awaits } from "#/components/sidebar/marks.tsx";
import { StateDot } from "@loft/ui/StateDot";
import { ThreadPage } from "#/components/thread/ThreadPage.tsx";
import { useProjectAlone } from "#/components/dock/DockContext.tsx";
import type { DockTab, PanelProps, TabProps } from "#/components/dock/DockTab.ts";
import { InDock } from "#/components/dock/InDock.tsx";
import { OwnTab } from "#/components/dock/OwnTab.tsx";
import { PanelBody } from "#/components/dock/PanelBody.tsx";
import { decodeThreadTab } from "@loft/client/tabs/tabParams";

function ThreadPanel(props: PanelProps) {
  const { dock } = props;
  const { threadId } = decodeThreadTab(props.params);
  const project = useProjectAlone();
  const { thread, isAsked } = useThread(threadId);
  if (thread === undefined) {
    return isAsked ? <Waiting className="h-full" /> : <Trouble kind="missing" says="This thread doesn't exist" />;
  }
  return (
    <PanelBody {...props}>
      <InDock dock={dock}>
        <ThreadPage thread={thread} project={project} />
      </InDock>
    </PanelBody>
  );
}

function ThreadTab(props: TabProps) {
  const isUnsure = useIsUnsure();
  const { threadId } = decodeThreadTab(props.params);
  const { thread } = useThread(threadId);
  const requests = useRequestsOf(threadId);
  const waiting = useWaitsOf(threadId);
  const { awaited: all } = standingOf(thread === undefined ? [] : [thread], [], [{ threadId, waits: waiting }]);
  const awaited = all[threadId] ?? [];
  const menu = useThreadMenu(thread);
  const waits = requests.some(isAwaited) || (thread !== undefined && needsPerson(thread));
  const state = waits
    ? "needs you"
    : thread === undefined
      ? false
      : isAtWork(thread)
        ? !isUnsure && thread.state
        : isNews(all, thread)
          ? thread.state === "failed"
            ? thread.state
            : "unread"
          : awaited.length === 0 && thread.state === "failed" && thread.state;
  return (
    <OwnTab
      {...props}
      title={thread?.title ?? "Missing thread"}
      icon={thread === undefined || thread.parent === null ? <MessageSquareIcon /> : <BotIcon />}
      dot={state === false ? awaited.length > 0 && <Awaits awaited={awaited} /> : <StateDot state={state} />}
      begins={thread === undefined ? undefined : menu}
    />
  );
}

export const THREAD: DockTab = {
  Panel: ThreadPanel,
  goesOn: true,
  Tab: ThreadTab,
  mention: (params, { label }) => ({ kind: "thread", id: decodeThreadTab(params).threadId, label }),
};
