import { useProjects } from "@loft/client/queries/lists";
import { fullName } from "@loft/client/projects/threadList";
import type { ProjectId } from "@loft/domain/Project";
import { byId } from "@loft/domain/projectTree";
import { Button } from "@loft/ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "@loft/ui/popover";
import { PlusIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { ProjectList } from "#/components/projects/ProjectPicker.tsx";

interface ProjectChipsProps {
  readonly projectIds: ReadonlyArray<ProjectId>;
  readonly onChange: (projectIds: ReadonlyArray<ProjectId>) => void;
}

/** Any number of projects. */
export function ProjectChips({ projectIds, onChange }: ProjectChipsProps) {
  const projects = useProjects();
  const known = byId(projects);
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-wrap gap-1.5">
      {projectIds.map((id) => {
        const name = fullName(known, id);
        return (
          <span
            key={id}
            className="inline-flex h-7 max-w-full items-center gap-1 rounded-md border border-primary/50 bg-primary/10 ps-2.5 pe-1 text-sm"
          >
            <span className="truncate">{name}</span>
            <Button
              size="icon-micro"
              variant="ghost-muted"
              aria-label={`Without ${name}`}
              onClick={() => {
                onChange(projectIds.filter((other) => other !== id));
              }}
            >
              <XIcon />
            </Button>
          </span>
        );
      })}
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger render={<Button size="xs" variant="outline" className="h-7" />}>
          <PlusIcon />
          Add a project
        </PopoverTrigger>
        <PopoverPopup padding="none" width="sm" align="start" side="bottom">
          <ProjectList
            projects={projects.filter(({ id }) => !projectIds.includes(id))}
            value={undefined}
            onPick={(id) => {
              setOpen(false);
              if (id !== null) {
                onChange([...projectIds, id]);
              }
            }}
          />
        </PopoverPopup>
      </Popover>
    </div>
  );
}
