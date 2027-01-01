import { newChoiceOf } from "@loft/client/projects/projectChoices";
import { useProjects } from "@loft/client/queries/lists";
import type { useCreateProject } from "@loft/client/queries/projects";
import { Button } from "@loft/ui/button";
import { useNavigate } from "@tanstack/react-router";
import { useRef, useState, type ComponentProps } from "react";

import { PlacePickers } from "#/components/equipment/pickers.tsx";
import { toProjectSettings } from "#/components/frame/SettingsLink.tsx";

export interface ProjectNaming {
  readonly onName: (name: string) => void;
  readonly create: ReturnType<typeof useCreateProject>;
}

type ProjectStartProps = ProjectNaming & Pick<ComponentProps<typeof PlacePickers>, "value" | "zoneId" | "onChange">;

/** A name is needed only if there's no first message to name the project after. */
export function ProjectStart({ onName, create, ...place }: ProjectStartProps) {
  const navigate = useNavigate();
  const title = useRef<HTMLInputElement>(null);
  const [isNaming, setIsNaming] = useState(false);
  const { parentId, name = "" } = place.value;
  const choice = newChoiceOf(useProjects(), name, parentId);

  const makeEmpty = () => {
    if (choice === undefined) {
      title.current?.focus();
      return;
    }
    create.mutate(
      { parentId, name: choice.name, settings: {}, ...(parentId === null ? { zoneId: place.zoneId } : {}) },
      {
        failed: "Couldn't create the project",
        onSuccess: ({ id }) => {
          onName("");
          void navigate({
            to: "/projects/$projectId",
            params: { projectId: id },
            search: toProjectSettings(id, "events"),
            replace: true,
          });
        },
      },
    );
  };

  return (
    <form
      className="mx-auto mb-3 max-w-(--chat-content-max-width) max-md:px-5"
      onSubmit={(event) => {
        event.preventDefault();
        makeEmpty();
      }}
    >
      <h1 className="text-xl font-semibold tracking-tight" aria-label={choice?.name ?? "New project"}>
        <input
          ref={title}
          dir="auto"
          className="block w-full bg-transparent outline-none placeholder:text-foreground/55"
          aria-label="Project name"
          placeholder={isNaming ? "Name your project" : "New project"}
          value={name}
          onFocus={() => setIsNaming(true)}
          onBlur={() => setIsNaming(false)}
          onChange={(event) => onName(event.currentTarget.value)}
        />
      </h1>
      {choice?.isTaken && (
        <p role="status" className="text-xs text-muted-foreground">
          There is one with this name already
        </p>
      )}
      <div className="-mx-2 mt-1 flex items-center gap-1">
        <div className="flex min-w-0 items-center *:min-w-0 [&_button]:shrink">
          <PlacePickers {...place} />
        </div>
        <Button
          size="xs"
          variant={choice === undefined ? "ghost-muted" : "ghost"}
          className="ms-auto"
          isBusy={create.isPending}
          type="submit"
        >
          Create empty
        </Button>
      </div>
    </form>
  );
}
