import { useOpenShell, useShells } from "@loft/client/queries/terminals";
import type { EnvironmentId } from "@loft/domain/Environment";
import type { Project } from "@loft/domain/Project";
import type { Terminal } from "@loft/domain/Terminal";

import type { Arrangement } from "#/dock/Arrangement.ts";
import {
  showOrHideBottom,
  showTerminal,
  showTerminalAgain,
  showTerminalAtBottom,
  splitTerminal,
  terminalTabId,
  toggle,
} from "#/dock/opening.ts";

const isTerminal = ({ api }: Arrangement["api"]["panels"][number]) => api.component === "terminal";

/** What a person does with the terminals in the dock of a project. */
export function useTerminals(dock: Arrangement, project: Project) {
  const shells = useShells(project.id) ?? [];
  const openShell = useOpenShell(project.id);
  const [firstEnvironment] = project.environmentIds;

  const environmentOf = (panelId: string | undefined) =>
    shells.find(({ id }) => terminalTabId(id) === panelId)?.environmentId;
  const openIn = (environmentId: EnvironmentId | undefined, show: (terminal: Terminal) => void) => {
    if (environmentId !== undefined && !openShell.isPending) {
      openShell.mutate({ environmentId }, { failed: "Couldn't open the terminal", onSuccess: show });
    }
  };
  const openWith = (show: (terminal: Terminal) => void) => {
    openIn(environmentOf(dock.api.activePanel?.id) ?? firstEnvironment, show);
  };
  const openNew = () => {
    openWith((terminal) => {
      showTerminal(dock, terminal);
    });
  };

  const showAtBottom = (terminal: Terminal) => {
    showTerminalAtBottom(dock, terminal);
  };

  return {
    hasAny: () => firstEnvironment !== undefined || shells.length > 0 || dock.api.panels.some(isTerminal),
    isInOne: () => environmentOf(dock.api.activePanel?.id) !== undefined,
    openNew: firstEnvironment === undefined ? undefined : openNew,
    split: (direction: "right" | "below") => {
      openIn(environmentOf(dock.api.activePanel?.id), (terminal) => {
        splitTerminal(dock, terminal, direction);
      });
    },
    toggle: () => {
      // There the key and the button do the same.
      if (dock.frontAt("bottom").some(isTerminal)) {
        showOrHideBottom(dock);
        return;
      }
      toggle(dock, {
        name: "terminals",
        isOne: isTerminal,
        again: (tab) => showTerminalAgain(dock, tab, shells),
        open: () => {
          const last = shells.at(-1);
          if (last === undefined) {
            openNew();
          } else {
            showTerminal(dock, last);
          }
        },
      });
    },
    /** A shell that has no tab, or else a new one. */
    openAtBottom: () => {
      const last = shells.findLast(({ id }) => dock.api.getPanel(terminalTabId(id)) === undefined);
      if (last === undefined) {
        openWith(showAtBottom);
      } else {
        showAtBottom(last);
      }
    },
  };
}
