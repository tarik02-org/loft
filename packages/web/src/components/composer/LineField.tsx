import type { Written } from "@loft/client/equipment/equipment";
import { useZoneForNew } from "@loft/client/finding/shownZone";
import { suggested } from "@loft/client/message/mentionable";
import { useServerSkills } from "@loft/client/message/useServerSkills";
import { knownNow, useSettingsFor } from "@loft/client/queries/together";
import type { CommentFieldHandle, LineFieldProps } from "@loft/ui/commentField";
import { useContext, useEffect, useRef } from "react";

import { CommentField } from "#/components/composer/CommentField.tsx";
import { ProjectContext } from "#/components/dock/DockContext.tsx";
import { SkillCalls } from "#/components/editor/SkillCalls.tsx";

const none = () => false;
const noFiles = () => [];

/** What a person says of lines, beside these: it goes with the message, and has the signs of that. */
function LineField({ isFresh, ...field }: LineFieldProps) {
  const project = useContext(ProjectContext);
  const zoneId = useZoneForNew();
  const at: Written = project ?? { parentId: null, environmentIds: [], zoneId, equipment: [] };
  const settings = useSettingsFor(at);
  const serverSkills = useServerSkills(at, settings);
  const handle = useRef<CommentFieldHandle>(null);
  useEffect(() => {
    if (isFresh) {
      handle.current?.focus("end");
    }
  }, [isFresh]);
  return (
    <SkillCalls at={at}>
      <CommentField
        {...field}
        ref={handle}
        zoneId={at.zoneId}
        projectId={project?.id}
        onAbove={none}
        onBelow={none}
        onSend={field.onLeave}
        onFiles={noFiles}
        onSuggest={(sign, query) =>
          suggested(knownNow(), { equipment: at, project, terminals: [], settings }, sign, query, serverSkills.skills)
        }
        ofServers={serverSkills}
      />
    </SkillCalls>
  );
}

export const renderLineField = (field: LineFieldProps) => <LineField {...field} />;
