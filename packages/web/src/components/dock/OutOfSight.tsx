import { Button } from "@loft/ui/button";
import { MenuButton } from "@loft/ui/ContextMenu";
import type { DockviewGroupPanel } from "dockview-react";
import { ArrowLeftIcon, Maximize2Icon, Minimize2Icon, PanelsTopLeftIcon } from "lucide-react";

import { ButtonDot } from "@loft/ui/ButtonDot";
import type { Arrangement } from "#/dock/Arrangement.ts";
import { useMaximized } from "#/dock/useArrangement.ts";
import { useShortcuts, withKeys } from "@loft/client/commands/context";
import { showConversation } from "#/dock/opening.ts";
import { useDock } from "#/dock/useDock.ts";

/** What is covered, whether the conversation is, and the group that says so. */
function coveredIn(dock: Arrangement) {
  const hidden = dock.outOfSight();
  const conversation = dock.conversation();
  const isCovered = hidden.some(({ id }) => id === conversation?.id);
  return {
    hidden,
    isCovered,
    at: (isCovered ? dock.api.activeGroup : (conversation?.group ?? dock.api.activeGroup))?.id,
  };
}

/** Where one group of tabs covers others, as it is maximized or as there is no room: the way to those. */
export function OutOfSight({ dock, group }: { readonly dock: Arrangement; readonly group: DockviewGroupPanel }) {
  const isMaximized = useMaximized(dock, group) === true;
  const { hidden, isCovered, at } = useDock(dock, coveredIn);
  // Once is enough: with the conversation, or with what covers it.
  if (hidden.length === 0 || at !== group.id) {
    return null;
  }
  return (
    <>
      {isCovered && !isMaximized && (
        <Button
          size="icon-xs"
          variant="ghost-muted"
          title="Back to the thread"
          aria-label="Back to the thread"
          onClick={() => {
            showConversation(dock);
          }}
        >
          <ArrowLeftIcon />
        </Button>
      )}
      <MenuButton
        entries={hidden.map(({ id, title }) => ({
          label: title,
          onSelect: () => {
            dock.api.getPanel(id)?.api.setActive();
          },
        }))}
        render={
          <Button size="xs" variant="ghost-muted" className="relative" aria-label={`${hidden.length} more tabs`} />
        }
      >
        <PanelsTopLeftIcon />
        {hidden.length}
        {hidden.some(({ isMarked }) => isMarked) && <ButtonDot tone="new" />}
      </MenuButton>
    </>
  );
}

/** At the end of each strip. */
export function Maximize({ dock, group }: { readonly dock: Arrangement; readonly group: DockviewGroupPanel }) {
  const isMaximized = useMaximized(dock, group);
  const { labelOf } = useShortcuts();
  if (isMaximized === undefined) {
    return null;
  }
  const label = isMaximized ? "Restore" : "Maximize";
  return (
    <Button
      size="icon-xs"
      variant="ghost-muted"
      aria-label={label}
      title={withKeys(label, labelOf("tab.maximize"))}
      onClick={() => {
        if (group.activePanel !== undefined) {
          dock.maximize(group.activePanel);
        }
      }}
    >
      {isMaximized ? <Minimize2Icon /> : <Maximize2Icon />}
    </Button>
  );
}
