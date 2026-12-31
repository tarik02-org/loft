import type { EnvironmentId } from "@loft/domain/Environment";
import type { ProjectId } from "@loft/domain/Project";

import type { PickedFile } from "#/connection/place.ts";
import type { FileDoing } from "#/files/rowActions.ts";
import { useRemoveFile, useUploadFiles } from "#/queries/files.ts";
import { useAddFolder, useRemoveFolder, useSetMainFolder } from "#/queries/folders.ts";

interface FileDoingOptions {
  /** Shows the home folder of an environment, or does not; turned over without `isShown`. */
  readonly showHome: (id: EnvironmentId, isShown?: boolean) => void;
}

/** What is done with the files and folders of a project on the server, and what is said where that fails. */
export function useFileDoing(projectId: ProjectId, { showHome }: FileDoingOptions) {
  const addFolder = useAddFolder(projectId);
  const removeFolder = useRemoveFolder();
  const setMain = useSetMainFolder();
  const upload = useUploadFiles(projectId);
  const remove = useRemoveFile(projectId);
  const doing: Pick<FileDoing<never>, "workIn" | "takeAway" | "setMain" | "toggleHome"> = {
    workIn: (folder) => {
      addFolder.mutate(folder, {
        failed: "Couldn't add the folder",
        onSuccess: () => {
          showHome(folder.environmentId, false);
        },
      });
    },
    takeAway: (gone) => {
      for (const id of gone) {
        removeFolder.mutate(id, { failed: "Couldn't remove the folder" });
      }
    },
    setMain: (id) => {
      setMain.mutate(id, { failed: "Couldn't change the default folder" });
    },
    toggleHome: showHome,
  };
  return {
    doing,
    add: (folder: string, files: ReadonlyArray<PickedFile>) => {
      if (files.length > 0) {
        upload.mutate({ folder, files }, { failed: "Couldn't upload the files" });
      }
    },
    isUploading: upload.isPending,
    /** Whoever asked shows why it failed. */
    remove: (path: string) => remove.mutateAsync(path),
  };
}
