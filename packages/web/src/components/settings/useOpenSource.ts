import type { Source } from "@loft/domain/Settings";
import type { SettingsPageName } from "@loft/domain/SettingsPlace";
import { useNavigate } from "@tanstack/react-router";

import { EVERYWHERE, useOpenSettings } from "#/components/frame/SettingsLink.tsx";

/** Goes to where a value is said, on the page of the settings that has it, and marks a row there. */
export function useOpenSource(page: SettingsPageName = "general") {
  const navigate = useNavigate();
  const openSettings = useOpenSettings();
  return ({ kind, id }: Source, row?: string) => {
    if (kind === "project" && id !== null) {
      void navigate({
        to: "/projects/$projectId/about",
        params: { projectId: id },
        search: { view: "settings", ...(row === undefined ? {} : { row }) },
      });
    } else if (kind !== "thread") {
      openSettings(page, row, id ?? EVERYWHERE);
    }
  };
}
