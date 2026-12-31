import { settingsFor } from "@loft/client/settings/settingsFor";
import { isSkill } from "@loft/domain/Mention";
import type { Mention } from "@loft/domain/Mention";
import { MCP, SKILL } from "@loft/domain/Equipment";
import { calledSkillOf } from "@loft/domain/Skill";
import { MentionProblemContext } from "@loft/ui/MentionChip";
import type { ReactNode } from "react";

import { useEquipmentLists } from "@loft/client/queries/together";
import { placed } from "@loft/client/equipment/equipment";
import type { Written } from "@loft/client/equipment/equipment";
import { calledServer } from "@loft/client/connection/serverTitles";

interface SkillCallsProps {
  /** Where the messages are. */
  readonly at: Written;
  readonly children: ReactNode;
}

/** Has messages in it, and the field for one, say of a skill that they call when it cannot be used there. */
export function SkillCalls({ at, children }: SkillCallsProps) {
  const lists = useEquipmentLists();
  const problemOf = (mention: Mention) => {
    if (!isSkill(mention)) {
      return undefined;
    }
    const { server, name } = calledSkillOf(mention.id);
    const ref = server === null ? `${SKILL}/${name}` : `${MCP}/${server}`;
    if (!lists.equipment.some((one) => one.ref === ref)) {
      return server === null ? "This skill doesn't exist" : `The MCP server ${calledServer(server)} doesn't exist`;
    }
    const found = placed(lists, at, settingsFor(lists, at)).find(({ instance }) => instance.ref === ref);
    return found !== undefined && found.standing !== "off"
      ? undefined
      : server === null
        ? "Turned off here"
        : `The MCP server ${calledServer(server)} is turned off here`;
  };
  return <MentionProblemContext value={problemOf}>{children}</MentionProblemContext>;
}
