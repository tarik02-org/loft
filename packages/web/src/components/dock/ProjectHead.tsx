import { standIn } from "@loft/client/projects/listed";
import type { Branch } from "@loft/client/projects/threadList";
import { useBranch } from "@loft/client/queries/together";
import type { At } from "@loft/client/tabs/placement";
import type { ThreadId } from "@loft/domain/Thread";
import { carrying } from "@loft/plugin/kit/carried";
import { Button } from "@loft/ui/button";
import { ContextMenu } from "@loft/ui/ContextMenu";
import { Popover, PopoverPopup, PopoverTrigger } from "@loft/ui/popover";
import { useNow } from "@loft/ui/useNow";
import { useParams } from "@tanstack/react-router";
import { positionToDirection } from "dockview-react";
import type { DockviewDidDropEvent, DockviewGroupPanel } from "dockview-react";
import { FolderIcon } from "lucide-react";
import { useState } from "react";

import { useProject } from "#/components/dock/DockContext.tsx";
import { useProjectMenu } from "#/components/projects/menus.ts";
import { ProjectThreads, useHasThreads } from "#/components/projects/ProjectThreads.tsx";
import { Sign } from "#/components/sidebar/marks.tsx";
import type { Arrangement } from "#/dock/Arrangement.ts";
import { dropThread } from "#/dock/opening.ts";
import { TAKES_TABS } from "#/dock/tabMentions.ts";
import { useDockEvent } from "#/dock/useDockEvent.ts";
import { useDock } from "#/dock/useDock.ts";

function droppedAt({ position, group, index }: DockviewDidDropEvent): At | undefined {
  const direction = positionToDirection(position);
  if (direction !== "within") {
    return { beside: group?.id, direction };
  }
  return group === undefined ? undefined : { group: group.id, index: index ?? group.panels.length };
}

function Head({ dock, branch, now }: { readonly dock: Arrangement; readonly branch: Branch; readonly now: number }) {
  const { project } = branch;
  const { threadId } = useParams({ strict: false });
  const [isOpen, setIsOpen] = useState(false);
  const entries = useProjectMenu(branch);
  const label = `All threads of ${project.name}`;
  const stand = standIn(branch, { threadId }, now);
  const [dragged, setDragged] = useState<ThreadId>();
  useDockEvent(dock.api.onUnhandledDragOver, (event) => {
    const { target } = event.nativeEvent;
    if (dragged !== undefined && target instanceof Element && target.closest(`[${TAKES_TABS}]`) === null) {
      event.accept();
    }
  });
  useDockEvent(dock.api.onDidDrop, (event) => {
    if (dragged !== undefined) {
      dropThread(dock, dragged, droppedAt(event));
    }
  });
  const show = (open: boolean) => {
    setDragged(undefined);
    setIsOpen(open);
  };
  const close = () => {
    show(false);
  };
  return (
    <Popover open={isOpen} onOpenChange={show}>
      <ContextMenu entries={entries} render={<div className="flex h-full items-center px-1.5" />}>
        <PopoverTrigger render={<Button size="icon-sm" variant="ghost-muted" aria-label={label} title={label} />}>
          <FolderIcon />
          {stand !== undefined && (
            <span className="absolute -end-1 -top-0.5 rounded-full bg-sidebar">
              <Sign stand={stand} />
            </span>
          )}
        </PopoverTrigger>
      </ContextMenu>
      <PopoverPopup
        align="start"
        padding="none"
        width="md"
        // Keep the source in the page until the browser has finished dragging it.
        className={dragged === undefined ? undefined : "opacity-0 transition-none"}
        onDragEnd={close}
      >
        <div className="max-h-[min(70vh,var(--available-height))] overflow-y-auto overscroll-contain p-1">
          <ProjectThreads
            branch={branch}
            now={now}
            at={threadId}
            carry={({ id, title }) =>
              (transfer) => {
                setDragged(id);
                carrying({ kind: "thread", id, label: title })(transfer);
              }}
            onDone={close}
          />
        </div>
      </PopoverPopup>
    </Popover>
  );
}

interface ProjectHeadProps {
  readonly dock: Arrangement;
  /** The one that the strip is of; none where all tabs are closed. */
  readonly group: DockviewGroupPanel | undefined;
}

/** Before the first tab: the project that these are of, as its row in the sidebar has it, with all its threads. */
export function ProjectHead({ dock, group }: ProjectHeadProps) {
  const now = useNow();
  const branch = useBranch(useProject().id, now);
  const has = useHasThreads(branch);
  const first = useDock(dock, ({ groupsInOrder, isWanted }) => groupsInOrder().find(isWanted)?.id);
  return branch !== undefined && has && first === group?.id && <Head dock={dock} branch={branch} now={now} />;
}
