import type { Project } from "@loft/domain/Project";
import { useOffers } from "@loft/plugin/client/Command";
import type { Called } from "@loft/plugin/client/Command";
import { CommandsContext } from "@loft/plugin/host/clientContexts";
import { Commands } from "@loft/plugin/web/Commands";
import { copyText } from "@loft/ui/copying";
import { useContext, useEffect } from "react";

import { useCommands } from "@loft/client/commands/offers";
import type { Arrangement } from "#/dock/Arrangement.ts";
import {
  groupWithFocus,
  isDockTab,
  showBesidePanel,
  showBesideTab,
  showConversation,
  showDraft,
  showFiles,
  showOrHideSide,
  showTabAt,
  toggle,
} from "#/dock/opening.ts";
import { focusPanel } from "#/dock/panel.ts";
import { linkOf } from "#/dock/tabLinks.ts";
import { useCloseTab } from "#/components/dock/useCloseTab.ts";
import { tabsBeside, useCloseTabs } from "#/components/dock/useCloseTabs.ts";
import { useReopenTab } from "#/components/dock/useReopenTab.ts";
import { useTerminals } from "#/components/dock/useTerminals.ts";
import { useRunOf } from "#/components/plugins/pressed.ts";
import { addedTo } from "@loft/plugin/host/contributed";
import { usePlugins } from "#/plugins/plugins.ts";

interface DockCommandsProps {
  readonly dock: Arrangement;
  readonly project: Project;
  /** Answers whether there is one. */
  readonly onTabMenu: (tab: EventTarget | null) => boolean;
}

/** What keys do with the tabs of a project, and what those of plugins do there. */
export function DockCommands({ dock, project, onTabMenu }: DockCommandsProps) {
  const terminals = useTerminals(dock, project);
  const { closeTab } = useCloseTab(dock);
  const closeTabs = useCloseTabs(dock);
  const { canReopen, reopen } = useReopenTab(dock);
  const runOf = useRunOf();
  const { contributed } = usePlugins();

  const offers = useContext(CommandsContext);
  useEffect(() => dock.store.subscribe(() => offers?.changed()), [dock, offers]);

  const isInSight = (isOne: (panel: (typeof dock.api.panels)[number]) => boolean) =>
    dock.api.panels.some((panel) => isOne(panel) && panel.api.isVisible);
  const standings = () => {
    const side = dock.stateOf("side");
    return {
      "side.toggle": { isChecked: side === "shown" || side === "alone" },
      "files.toggle": { isChecked: isInSight(({ id }) => id === "files") },
      "terminal.toggle": { isChecked: isInSight(({ api }) => api.component === "terminal") },
      "tab.maximize": { isChecked: dock.maximizedIn(dock.api.activeGroup) === true },
    };
  };
  useCommands(
    {
      "tabs.tidy": () => {
        dock.tidyUp();
      },
      "side.toggle": () => {
        showOrHideSide(dock);
      },
      "thread.beside": () => {
        showDraft(dock);
      },
      "files.toggle": () => {
        toggle(dock, {
          name: "files",
          isOne: ({ id }) => id === "files",
          again: () => false,
          open: () => {
            showFiles(dock);
          },
        });
      },
    },
    { standings },
  );
  useCommands({ "terminal.toggle": terminals.toggle }, { when: terminals.hasAny, standings });
  useCommands({ "terminal.new": terminals.openNew });
  useCommands(
    {
      "terminal.split": () => {
        terminals.split("right");
      },
      "terminal.splitDown": () => {
        terminals.split("below");
      },
    },
    { when: terminals.isInOne },
  );
  // A thread in sight does it itself.
  useCommands(
    {
      "composer.focus": () => {
        showConversation(dock);
      },
    },
    { when: () => dock.conversation()?.api.isVisible === false },
  );
  useCommands(
    {
      "tab.maximize": () => {
        if (dock.api.activePanel !== undefined) {
          dock.maximize(dock.api.activePanel);
          focusPanel(dock.api.activePanel.api);
        }
      },
    },
    { when: () => dock.maximizedIn(dock.api.activeGroup) !== undefined, standings },
  );
  useCommands(
    {
      "tab.keep": () => {
        dock.keep(dock.api.activePanel?.id ?? "");
      },
    },
    { when: () => dock.api.activePanel !== undefined && dock.isPreview(dock.api.activePanel.id) },
  );
  useCommands(
    {
      "tab.copyLink": () => {
        copyText(linkOf(dock.api.activePanel?.api) ?? "");
      },
    },
    { when: () => linkOf(dock.api.activePanel?.api) !== undefined },
  );
  useCommands(
    {
      "tab.close": () => {
        const { activePanel } = dock.api;
        if (activePanel !== undefined) {
          closeTab(activePanel);
          // By its button, the focus stays where it was. Here it was in what is gone.
          if (dock.api.activePanel !== undefined) {
            focusPanel(dock.api.activePanel.api);
          }
        }
      },
    },
    { when: () => dock.api.activePanel !== undefined },
  );
  const closing = (which: Parameters<typeof tabsBeside>[2]) => () => {
    closeTabs(dock.api.activePanel?.id, which);
  };
  const canClose = (which: Parameters<typeof tabsBeside>[2]) => ({
    when: () => tabsBeside(dock, dock.api.activePanel?.id, which).length > 0,
  });
  useCommands({ "tab.closeOthers": closing("others") }, canClose("others"));
  useCommands({ "tab.closeRight": closing("right") }, canClose("right"));
  useCommands({ "tab.closeLeft": closing("left") }, canClose("left"));
  useCommands({ "tab.closeAll": closing("all") }, canClose("all"));
  useCommands({ "tab.reopen": reopen }, { when: canReopen });
  const goTo = (place: number) => () => {
    showTabAt(dock, place);
  };
  useCommands(
    {
      "tab.go1": goTo(0),
      "tab.go2": goTo(1),
      "tab.go3": goTo(2),
      "tab.go4": goTo(3),
      "tab.go5": goTo(4),
      "tab.go6": goTo(5),
      "tab.go7": goTo(6),
      "tab.go8": goTo(7),
      "tab.last": goTo(-1),
    },
    // Also with fewer tabs: a browser would go to another one of its own.
    { when: () => groupWithFocus(dock) !== undefined },
  );
  useCommands(
    {
      "tab.split": () => {
        const { activePanel } = dock.api;
        activePanel?.api.moveTo({ group: activePanel.group, position: "right" });
      },
    },
    { when: () => (dock.api.activeGroup?.panels.length ?? 0) > 1 },
  );
  useCommands(
    {
      "tab.next": () => {
        showBesideTab(dock, 1);
      },
      "tab.previous": () => {
        showBesideTab(dock, -1);
      },
    },
    // Also with one tab: a terminal would have it typed.
    { when: () => groupWithFocus(dock)?.activePanel !== undefined },
  );
  useCommands(
    {
      "panel.next": () => {
        showBesidePanel(dock, 1);
      },
      "panel.previous": () => {
        showBesidePanel(dock, -1);
      },
    },
    { when: () => dock.api.groups.length > 1 },
  );
  useCommands(
    {
      "tab.menu": () => {
        onTabMenu(document.activeElement);
      },
    },
    { when: () => isDockTab(document.activeElement) },
  );
  useOffers(
    Object.fromEntries(
      addedTo(contributed, Commands).flatMap(({ thing, thing: { command, run } }) =>
        run === undefined
          ? []
          : [
              [
                command.id,
                (called?: Called) => {
                  runOf(run(called), thing);
                },
              ],
            ],
      ),
    ),
  );

  return null;
}
