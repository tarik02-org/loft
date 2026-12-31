import { newChoiceOf } from "@loft/client/projects/projectChoices";
import { useProjects } from "@loft/client/queries/lists";
import type { useCreateProject } from "@loft/client/queries/projects";
import { Button } from "@loft/ui/button";
import { Input } from "@loft/ui/input";
import { useNavigate } from "@tanstack/react-router";
import type { ComponentProps } from "react";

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
  const { parentId, name = "" } = place.value;
  const choice = newChoiceOf(useProjects(), name, parentId);

  const makeEmpty = () => {
    if (choice === undefined) {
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
    <div className="mx-auto max-w-(--chat-content-max-width) max-md:px-4">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h1 className="text-xl font-semibold tracking-tight">New project</h1>
        <PlacePickers {...place} />
      </div>
      <form
        className="flex items-center gap-2 max-sm:flex-wrap"
        onSubmit={(event) => {
          event.preventDefault();
          makeEmpty();
        }}
      >
        <Input
          aria-label="Project name"
          placeholder="Project name (optional)"
          value={name}
          onChange={(event) => onName(event.currentTarget.value)}
        />
        <Button size="sm" variant="outline" disabled={choice === undefined} isBusy={create.isPending} type="submit">
          Create empty project
        </Button>
      </form>
      <p role="status" className="my-1 min-h-lh text-xs text-muted-foreground">
        {choice?.isTaken && "There is one with this name already"}
      </p>
    </div>
  );
}
