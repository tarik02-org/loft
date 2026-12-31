import type { Project } from "@loft/domain/Project";
import { byId } from "@loft/domain/projectTree";
import type { Thread } from "@loft/domain/Thread";
import { Button } from "@loft/ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "@loft/ui/popover";
import { ChevronDownIcon, FolderKanbanIcon, MessageSquareIcon } from "lucide-react";
import { useState } from "react";

import { WhereList } from "#/components/projects/WhereList.tsx";
import type { Where } from "@loft/client/projects/projectChoices";
import { fullName } from "@loft/client/projects/threadList";

interface WherePickerProps {
  /** Nothing while it is not known where the thread itself is. */
  readonly value: Where | undefined;
  readonly threads: ReadonlyArray<Thread>;
  readonly projects: ReadonlyArray<Project>;
  /** All that there are, to say what one is inside of. */
  readonly all: ReadonlyArray<Project>;
  readonly onPick: (where: Where) => void;
}

/** Lets a person choose one thread, or a project with all of its threads. */
export function WherePicker({ value, threads, projects, all, onPick }: WherePickerProps) {
  const [open, setOpen] = useState(false);
  const thread = value?.kind === "thread" ? threads.find(({ id }) => id === value.id) : undefined;
  const project = all.find(({ id }) => id === value?.id);
  const shown = thread?.title ?? (project === undefined ? "" : fullName(byId(all), project.id));
  const Icon = value?.kind === "thread" ? MessageSquareIcon : FolderKanbanIcon;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={<Button variant="outline" className="w-full justify-start" aria-label={`In: ${shown}`} />}
      >
        <Icon />
        <span className="min-w-0 flex-1 truncate text-start font-normal">{shown}</span>
        <ChevronDownIcon />
      </PopoverTrigger>
      <PopoverPopup padding="none" width="md" align="start" side="bottom">
        <WhereList
          value={value}
          threads={threads}
          projects={projects}
          all={all}
          headings={[
            ["project", "Projects"],
            ["thread", "Threads"],
          ]}
          onPick={(where) => {
            onPick(where);
            setOpen(false);
          }}
        />
      </PopoverPopup>
    </Popover>
  );
}
