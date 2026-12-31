import { OFF } from "@loft/domain/ConnectionStatus";
import type { ConnectionStatus } from "@loft/domain/ConnectionStatus";
import type { SettingsPageId } from "@loft/domain/SettingsPlace";
import type { MenuEntry } from "@loft/ui/ContextMenu";
import { PowerIcon, PowerOffIcon } from "lucide-react";
import { useContext } from "react";

import { TurnedOffContext } from "../host/clientContexts.ts";
import { missing } from "../host/missing.ts";

/** Whether a person has turned a connection off, by its row in the settings. */
export function useIsOff() {
  const { list } = useContext(TurnedOffContext) ?? missing();
  return (page: SettingsPageId, row: string): boolean => list.some((one) => one.page === page && one.row === row);
}

/** For a list of connections in the settings: which of them are off, and how one is turned off and on. */
export function useTurnedOff(page: SettingsPageId) {
  const { set } = useContext(TurnedOffContext) ?? missing();
  const isOffAt = useIsOff();
  const isOff = (row: string) => isOffAt(page, row);
  return {
    isOff,
    /** How it does: nothing but that it is off, whatever was known of it before. */
    statusOf: (row: string, status: ConnectionStatus): ConnectionStatus => (isOff(row) ? OFF : status),
    /** For the menu of its row. */
    entry: (row: string): MenuEntry =>
      isOff(row)
        ? {
            label: "Turn on",
            icon: PowerIcon,
            onSelect: () => {
              set({ page, row }, false);
            },
          }
        : {
            label: "Turn off",
            icon: PowerOffIcon,
            onSelect: () => {
              set({ page, row }, true);
            },
          },
  };
}
