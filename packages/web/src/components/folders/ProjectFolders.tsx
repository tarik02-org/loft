import { environmentIn } from "@loft/client/equipment/environments";
import { useProjectFolders, useRemoveFolder, useSetMainFolder } from "@loft/client/queries/folders";
import { useComputers, useEnvironments, useMachines } from "@loft/client/queries/lists";
import type { Project } from "@loft/domain/Project";
import type { SettingsPart } from "@loft/domain/SettingsPart";
import { SHOWN_HERE } from "@loft/plugin/client/change";
import { Button } from "@loft/ui/button";
import { Empty, Problem } from "@loft/ui/notes";
import { SettingsRow, SettingsSection } from "@loft/ui/settingsLayout";
import { FolderIcon, GitBranchIcon, PlusIcon, XIcon } from "lucide-react";

import { FoundServers } from "#/components/folders/FoundServers.tsx";
import { useAsk } from "#/components/projects/ProjectDialogs.tsx";
import { folderName } from "@loft/client/files/folders";

interface ProjectFoldersProps extends SettingsPart {
  readonly project: Project;
}

/** The folders that a project works in, to add to and to take away from. Nothing happens to files, so nobody is asked. */
export function ProjectFolders({ project, ...part }: ProjectFoldersProps) {
  const lists = { environments: useEnvironments(), machines: useMachines(), computers: useComputers() };
  const { data, error } = useProjectFolders(project.id);
  const folders = data ?? [];
  const setMain = useSetMainFolder();
  const remove = useRemoveFolder();
  const ask = useAsk();
  if (project.environmentIds.length === 0) {
    return null;
  }
  return (
    <>
      <Problem error={setMain.error} />
      <Problem error={remove.error} />
      <Problem error={error} />
      <SettingsSection
        {...part}
        action={
          <Button
            size="xs"
            variant="outline"
            aria-label={`Add to ${part.title}`}
            onClick={() => {
              ask({ kind: "folder", project });
            }}
          >
            <PlusIcon />
            Add
          </Button>
        }
      >
        {data?.length === 0 && <Empty>No folders yet.</Empty>}
        {folders.map(({ id, path, environmentId, isRepository, isMain }) => {
          const name = folderName(path);
          const where = environmentIn(lists, environmentId).name;
          const isAlone = folders.filter((one) => one.environmentId === environmentId).length === 1;
          return (
            <SettingsRow
              key={id}
              id={null}
              title={name}
              icon={isRepository ? GitBranchIcon : FolderIcon}
              description={`${path} · ${where}`}
              control={
                <>
                  <FoundServers projectId={project.id} folderId={id} />
                  {!isAlone &&
                    (isMain ? (
                      <span className="text-xs text-muted-foreground">Main</span>
                    ) : (
                      <Button
                        size="xs"
                        variant="ghost-muted"
                        aria-label={`Make ${name} the default folder`}
                        onClick={() => {
                          setMain.mutate(id, { failed: SHOWN_HERE });
                        }}
                      >
                        Make default
                      </Button>
                    ))}
                  <Button
                    size="icon-xs"
                    variant="ghost-muted"
                    aria-label={`Remove ${name}`}
                    title="Remove"
                    onClick={() => {
                      remove.mutate(id, { failed: SHOWN_HERE });
                    }}
                  >
                    <XIcon />
                  </Button>
                </>
              }
            />
          );
        })}
      </SettingsSection>
    </>
  );
}
