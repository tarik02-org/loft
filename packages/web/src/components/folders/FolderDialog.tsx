import * as Effect from "effect/Effect";
import type { EnvironmentId } from "@loft/domain/Environment";
import type { Project } from "@loft/domain/Project";
import { ViewDialog } from "@loft/ui/dialogs";
import { Select } from "@loft/ui/select";
import { useState } from "react";

import { useAttached } from "@loft/client/queries/together";
import { useAddFolder, useProjectFolders } from "@loft/client/queries/folders";
import { FolderBrowser } from "#/components/folders/FolderBrowser.tsx";

export interface FolderDialogProps {
  readonly project: Pick<Project, "id" | "environmentIds">;
  /** Where it is to be, if that is known. */
  readonly environmentId?: EnvironmentId | undefined;
  readonly onClose: () => void;
}

/** Has a project work in one more folder. */
export function FolderDialog({ project, environmentId, onClose }: FolderDialogProps) {
  const folders = useProjectFolders(project.id).data ?? [];
  const add = useAddFolder(project.id);
  const attached = useAttached(project.environmentIds);
  const [chosen, setChosen] = useState(environmentId ?? attached[0]?.id);
  return (
    <ViewDialog title="Choose a folder" className="gap-3" onClose={onClose}>
      {attached.length > 1 && environmentId === undefined && (
        <Select
          aria-label="Environment"
          value={chosen ?? null}
          options={attached.map(({ id, name }) => [id, name] as const)}
          onChange={setChosen}
        />
      )}
      {chosen !== undefined && (
        <div className="min-w-0 overflow-hidden rounded-xl border border-border/60 bg-card">
          <FolderBrowser
            key={chosen}
            environmentId={chosen}
            leaveOut={folders.filter((one) => one.environmentId === chosen).map(({ path }) => path)}
            onChoose={(path) => Effect.map(add.run({ environmentId: chosen, path }), onClose)}
          />
        </div>
      )}
    </ViewDialog>
  );
}
