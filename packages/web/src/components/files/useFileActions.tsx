import { fileUrl } from "@loft/client/queries/environmentFiles";
import { useFileDoing } from "@loft/client/files/useFileDoing";
import type { EnvironmentId } from "@loft/domain/Environment";
import type * as Project from "@loft/domain/Project";
import { useEnvironments } from "@loft/client/queries/lists";
import { useStart } from "@loft/plugin/client/start";
import { usePlaceEntries } from "@loft/plugin/web/Entries";
import { useMessage } from "@loft/plugin/client/Message";
import { copyText } from "@loft/ui/copying";
import { DialogPresence } from "@loft/ui/dialogs";
import { download } from "@loft/ui/download";
import * as PosixPath from "@loft/utils/PosixPath";
import { useContext, useRef, useState } from "react";

import { RemoveFile } from "#/components/files/RemoveFile.tsx";
import type { Removing } from "@loft/client/files/rowActions";
import { useFileEntries } from "#/components/files/useFileEntries.ts";
import { placeIn } from "#/components/plugins/usePlaces.tsx";
import type { FileActions } from "#/components/files/rowMenus.ts";
import { useAsk } from "#/components/projects/ProjectDialogs.tsx";
import { OpenFileContext } from "#/dock/fileOpening.tsx";

interface FileActionsOptions {
  /** The folder of the shared files that chosen ones go to. */
  readonly uploadsTo: string;
  /** Shows the home folder of an environment, or does not; turned over without `isShown`. */
  readonly showHome: (id: EnvironmentId, isShown?: boolean) => void;
}

/** All that can be done with the files of a project, with what it needs on the page: `parts`. */
export function useFileActions(project: Project.Project, { uploadsTo, showHome }: FileActionsOptions) {
  const { id: projectId } = project;
  const ask = useAsk();
  const { mention } = useMessage();
  const start = useStart();
  const entriesOf = useFileEntries();
  const placeEntries = usePlaceEntries();
  const environments = useEnvironments();
  const open = useContext(OpenFileContext);
  const { doing, add, isUploading, remove } = useFileDoing(projectId, { showHome });
  const picker = useRef<HTMLInputElement>(null);
  const [removing, setRemoving] = useState<Removing>();

  const actions: FileActions = {
    ...doing,
    open,
    openBeside: (file) => {
      open(file, "side");
    },
    download: (file) => {
      download(fileUrl(projectId, file), PosixPath.name(file.path));
    },
    copy: copyText,
    mention: (one) => {
      start(mention(one));
    },
    entriesOf,
    placeEntries: (id, path, isFile) => {
      const place = placeIn(environments, id, path, isFile ? 1 : undefined);
      return place === undefined ? [] : placeEntries(place);
    },
    upload: () => picker.current?.click(),
    remove: setRemoving,
    chooseFolder: (environmentId) => {
      ask({ kind: "folder", project, ...(environmentId === undefined ? {} : { environmentId }) });
    },
  };
  return {
    actions,
    add,
    isUploading,
    parts: (
      <>
        <input
          ref={picker}
          type="file"
          multiple
          hidden
          onChange={({ currentTarget }) => {
            add(uploadsTo, [...(currentTarget.files ?? [])]);
            currentTarget.value = "";
          }}
        />
        <DialogPresence>
          {removing === undefined ? undefined : (
            <RemoveFile
              removing={removing}
              onConfirm={() => remove(removing.path)}
              onClose={() => {
                setRemoving(undefined);
              }}
            />
          )}
        </DialogPresence>
      </>
    ),
  };
}
