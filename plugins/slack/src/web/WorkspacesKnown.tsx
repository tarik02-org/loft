import { WELL } from "@loft/domain/ConnectionStatus";
import { onlyIn } from "@loft/domain/Zones";
import type { ConnectionsKnownProps } from "@loft/plugin/web/Connections";

import { PLUGIN } from "../Workspace.ts";
import type { Way } from "../Workspace.ts";
import { MARK } from "./mark.ts";
import { useWorkspaces } from "./slack.ts";

export const HEARD: Readonly<Record<Way, string>> = {
  socket: "Loft connects to Slack",
  webhook: "Slack sends to Loft",
};

export const NEEDS_YOU = "Needs you";

const OFFERED = [{ key: PLUGIN, title: "Slack", icon: MARK }];

export function WorkspacesKnown({ children }: ConnectionsKnownProps) {
  return children({
    connected: useWorkspaces().data?.map(({ id, name, way, zoneId, problem }) => ({
      key: id,
      title: "Slack",
      detail: name,
      inZones: onlyIn(zoneId),
      state: problem === null ? WELL : { _tag: "Broken", says: NEEDS_YOU, why: problem, needsPerson: true },
      words: HEARD[way],
    })),
    offered: OFFERED,
  });
}
