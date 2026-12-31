import type { PluginId } from "@loft/domain/Plugin";
import { Blocks } from "@loft/plugin/web/Blocks";
import type { GlanceBlock } from "@loft/plugin/web/Blocks";
import { CoinsIcon, GaugeIcon, HourglassIcon, NetworkIcon, PlayIcon, ServerIcon } from "lucide-react";

import { ContextBlock } from "#/components/glance/ContextBlock.tsx";
import { CostBlock } from "#/components/glance/CostBlock.tsx";
import { Lineage } from "#/components/glance/Lineage.tsx";
import { RunsNow } from "#/components/glance/RunsNow.tsx";
import { WaitsFor } from "#/components/glance/WaitsFor.tsx";
import { WorksOn } from "#/components/glance/WorksOn.tsx";
import { useArrangement } from "@loft/client/glance/useArrangement";
import { addedAt } from "@loft/plugin/host/contributed";
import { usePlugins } from "#/plugins/plugins.ts";

export interface Block extends GlanceBlock {
  /** None for one of the app. */
  readonly plugin?: PluginId;
}

const RUNS_NOW = "runs";

/** The app's own. What comes and goes all the time is at the end, where it moves nothing. */
const OWN: ReadonlyArray<Block> = [
  { id: "context", title: "Context", icon: GaugeIcon, order: 100, body: ContextBlock },
  { id: "cost", title: "Cost", icon: CoinsIcon, order: 200, body: CostBlock },
  { id: "works", title: "Environments", icon: ServerIcon, order: 300, body: WorksOn },
  { id: "waits", title: "Waiting for", icon: HourglassIcon, order: 600, body: WaitsFor },
  {
    id: "lineage",
    title: "Lineage",
    icon: NetworkIcon,
    order: 700,
    body: function LineageBlock({ thread, project }) {
      const { hidden } = useArrangement(project).arrangement;
      return <Lineage thread={thread} isWithoutRunning={!hidden.includes(RUNS_NOW)} />;
    },
  },
  { id: RUNS_NOW, title: "Running now", icon: PlayIcon, order: 900, body: RunsNow },
];

/** All that there are, with those of plugins that run. */
export function useBlocks(): ReadonlyArray<Block> {
  const { contributed } = usePlugins();
  return [
    ...OWN,
    ...addedAt(contributed, Blocks, "glance").map(({ plugin, thing: { id, title, icon, order, body } }) => ({
      id: `${plugin}/${id}`,
      title,
      icon,
      order,
      body,
      plugin,
    })),
  ];
}
