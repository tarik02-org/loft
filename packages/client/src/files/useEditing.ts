import type { FileAddress } from "@loft/domain/FilePlace";
import type { ProjectId } from "@loft/domain/Project";
import { useEditing as useEditingOf } from "@loft/plugin/client/editing";

import { fileDraftName } from "#/files/editing.ts";
import { useSaveFile } from "#/queries/environmentFiles.ts";

/** What a person makes of the text of a file of a project, which has `now` in it. */
export const useEditing = (projectId: ProjectId, address: FileAddress, now: string | null | undefined) =>
  useEditingOf(fileDraftName(address), now, useSaveFile(projectId, address));
