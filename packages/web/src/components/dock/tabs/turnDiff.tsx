import { decodeTurnDiff } from "@loft/client/tabs/tabParams";
import { later } from "@loft/ui/later";

import type { DockTab, PanelProps, TabProps } from "#/components/dock/DockTab.ts";
import { InDock } from "#/components/dock/InDock.tsx";
import { OwnTab } from "#/components/dock/OwnTab.tsx";
import { PanelBody, useShown } from "#/components/dock/PanelBody.tsx";
import { LABELS } from "#/dock/tabKinds.ts";

const TurnDiff = later(() => import("#/components/thread/TurnDiff.tsx").then((part) => part.TurnDiff));

function Panel(props: PanelProps) {
  const shown = useShown(props.api);
  return (
    <PanelBody {...props}>
      <InDock dock={props.dock}>
        <TurnDiff address={decodeTurnDiff(props.params)} tab={props.api.id} shown={shown} />
      </InDock>
    </PanelBody>
  );
}

function Tab(props: TabProps) {
  const { ordinal } = decodeTurnDiff(props.params);
  return <OwnTab {...props} title={`${LABELS.turnDiff.title} · ${ordinal}`} icon={<LABELS.turnDiff.icon />} />;
}

export const TURN_DIFF: DockTab = { Panel, Tab, goesOn: false, mention: undefined };
