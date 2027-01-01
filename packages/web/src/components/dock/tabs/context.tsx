import { LABELS } from "#/dock/tabKinds.ts";
import { later } from "@loft/ui/later";
import { Trouble } from "@loft/ui/Trouble";
import { Waiting } from "@loft/ui/Waiting";

import { useThread, useTitleOf } from "@loft/client/queries/broughtThreads";
import type { DockTab, PanelProps, TabProps } from "#/components/dock/DockTab.ts";
import { OwnTab } from "#/components/dock/OwnTab.tsx";
import { PanelBody, useShown } from "#/components/dock/PanelBody.tsx";
import { decodeContextTab } from "@loft/client/tabs/tabParams";

const ContextView = later(() => import("#/components/context/ContextPanel.tsx").then((part) => part.ContextPanel));

function ContextPanel(props: PanelProps) {
  const { threadId } = decodeContextTab(props.params);
  const { thread, isAsked } = useThread(threadId);
  const shown = useShown(props.api);
  return thread !== undefined ? (
    <PanelBody {...props}>
      <ContextView threadId={threadId} projectId={thread.projectId} shown={shown} />
    </PanelBody>
  ) : isAsked ? (
    <Waiting className="h-full" />
  ) : (
    <Trouble kind="missing" says="This thread doesn't exist" />
  );
}

function ContextTab(props: TabProps) {
  const { threadId } = decodeContextTab(props.params);
  const title = useTitleOf(threadId);
  return (
    <OwnTab
      {...props}
      title={title === undefined ? LABELS.context.title : `${LABELS.context.title}: ${title}`}
      icon={<LABELS.context.icon />}
    />
  );
}

export const CONTEXT: DockTab = { Panel: ContextPanel, Tab: ContextTab, goesOn: true, mention: undefined };
