import { useMoreCommands } from "@loft/client/commands/offers";
import { useNavigate } from "@tanstack/react-router";

import { useAppRows } from "#/components/frame/appRows.ts";
import { useOpenSettings } from "#/components/frame/SettingsLink.tsx";

/** Leads to each page of the app from the list of commands, also to one that the person has hidden. */
export function RowCommands() {
  const { rows } = useAppRows();
  const navigate = useNavigate();
  const openSettings = useOpenSettings();
  useMoreCommands(() =>
    rows.map((row) => ({
      command: { id: `page ${row.id}`, title: `Go to ${row.title}`, group: "App", keys: [] },
      offer: {
        run: () => {
          if (row._tag === "Settings") {
            openSettings(row.section);
          } else {
            void navigate(row.link);
          }
        },
        when: () => true,
        isInDialog: false,
      },
    })),
  );
  return null;
}
