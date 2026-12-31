import { kindOf, MCP, nameOf } from "@loft/domain/Equipment";
import type { Sign } from "@loft/domain/Mention";
import { McpServerName } from "@loft/domain/McpServer";
import type * as Settings from "@loft/domain/Settings";
import { useState } from "react";

import { listOf } from "#/message/serverSkills.ts";
import type { ServerSkillList } from "#/message/serverSkills.ts";
import { placed } from "#/equipment/equipment.ts";
import type { Written } from "#/equipment/equipment.ts";
import { useSkillsOfServers } from "#/queries/skills.ts";
import { knownNow } from "#/queries/together.ts";

const NONE: ReadonlyArray<McpServerName> = [];

export interface CallableOfServers extends ServerSkillList {
  /** To be told which sign somebody has just typed; none once nothing is offered any more. */
  readonly onSign: (sign: Sign | undefined) => void;
}

/** Skills of the MCP servers that threads have there, or could take. They are asked only once `$` is typed. */
export function useServerSkills(at: Written, settings: Settings.Resolved): CallableOfServers {
  const [servers, setServers] = useState(NONE);
  const answers = useSkillsOfServers(servers);
  return {
    ...listOf(servers, answers),
    onSign: (sign) => {
      setServers(
        sign === "$"
          ? placed(knownNow(), at, settings).flatMap(({ instance: { ref }, standing }) =>
              kindOf(ref) === MCP && standing !== "off" ? [McpServerName.make(nameOf(ref))] : [],
            )
          : NONE,
      );
    },
  };
}
