import { byId, lineTo } from "@loft/domain/projectTree";
import { useProjects } from "@loft/plugin/client/known";
import type { WakingThing } from "@loft/plugin/web/Listed";
import type { SettingsThingsProps } from "@loft/plugin/web/SettingsPage";
import { CalendarClockIcon } from "lucide-react";
import type { ReactNode } from "react";

import { AutomationId } from "../Automation.ts";
import { useAutomations, useTurnAutomation } from "../client/automation.ts";

/** For the search: each with the project that it is of. */
export function AutomationsFound({ children }: SettingsThingsProps) {
  const known = byId(useProjects());
  return children(
    useAutomations().map(({ id, title, prompt, projectId }) => ({
      key: id,
      title,
      detail: lineTo(known, projectId)
        .map(({ name }) => name)
        .join(" / "),
      words: prompt,
    })),
  );
}

/** One that goes on in a thread, as what will wake that. */
export function WakingAutomation({
  id,
  children,
}: {
  readonly id: string;
  readonly children: (thing: WakingThing) => ReactNode;
}) {
  const turn = useTurnAutomation();
  return children({
    icon: CalendarClockIcon,
    entries: [
      {
        label: "Turn off",
        onSelect: () => {
          turn.mutate(
            { automationId: AutomationId.make(id), isOn: false },
            { failed: "Couldn't turn off the automation" },
          );
        },
      },
    ],
  });
}
