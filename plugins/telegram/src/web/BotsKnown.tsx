import { WELL } from "@loft/domain/ConnectionStatus";
import { onlyIn } from "@loft/domain/Zones";
import type { ConnectionsKnownProps } from "@loft/plugin/web/Connections";

import { PLUGIN } from "../Bot.ts";
import { MARK } from "./mark.ts";
import { useBots } from "./telegram.ts";

export const NEEDS_YOU = "Needs you";

const OFFERED = [{ key: PLUGIN, title: "Telegram", icon: MARK }];

export function BotsKnown({ children }: ConnectionsKnownProps) {
  return children({
    connected: useBots().data?.map(({ id, username, zoneId, problem }) => ({
      key: id,
      title: "Telegram",
      detail: `@${username}`,
      inZones: onlyIn(zoneId),
      state: problem === null ? WELL : { _tag: "Broken", says: NEEDS_YOU, why: problem, needsPerson: true },
    })),
    offered: OFFERED,
  });
}
