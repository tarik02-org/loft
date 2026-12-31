import { standIn } from "@loft/client/projects/listed";
import type { Branch } from "@loft/client/projects/threadList";
import { useBranch } from "@loft/client/queries/together";
import { Button } from "@loft/ui/button";
import { ContextMenu } from "@loft/ui/ContextMenu";
import { FoldChevron } from "@loft/ui/FoldChevron";
import { Popover, PopoverPopup, PopoverTrigger } from "@loft/ui/popover";
import { useNow } from "@loft/ui/useNow";
import { useParams } from "@tanstack/react-router";
import type { DockviewGroupPanel } from "dockview-react";
import { FolderIcon } from "lucide-react";
import { useState } from "react";

import { useProject } from "#/components/dock/DockContext.tsx";
import { useProjectMenu } from "#/components/projects/menus.ts";
import { ProjectThreads, useHasThreads } from "#/components/projects/ProjectThreads.tsx";
import { Sign } from "#/components/sidebar/marks.tsx";
import type { Arrangement } from "#/dock/Arrangement.ts";
import { useDock } from "#/dock/useDock.ts";

function Head({ branch, now }: { readonly branch: Branch; readonly now: number }) {
  const { project } = branch;
  const { threadId } = useParams({ strict: false });
  const [isOpen, setIsOpen] = useState(false);
  const entries = useProjectMenu(branch);
  return (
    <Popover open={isOpen} onOpenChange={setIsOpen}>
      <ContextMenu entries={entries} render={<div className="flex h-full items-center px-1.5" />}>
        <PopoverTrigger
          render={<Button size="xs" variant="ghost-muted" aria-label={`All threads of ${project.name}`} />}
        >
          <FolderIcon />
          <span className="max-w-40 truncate">{project.name}</span>
          <Sign stand={standIn(branch, { threadId }, now)} />
          <FoldChevron isOpen={isOpen} points="down" className="size-3.5" />
        </PopoverTrigger>
      </ContextMenu>
      <PopoverPopup align="start" padding="none" width="md">
        <div className="max-h-[min(70vh,var(--available-height))] overflow-y-auto overscroll-contain p-1">
          <ProjectThreads
            branch={branch}
            now={now}
            at={threadId}
            onDone={() => {
              setIsOpen(false);
            }}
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
  return branch !== undefined && has && first === group?.id && <Head branch={branch} now={now} />;
}
