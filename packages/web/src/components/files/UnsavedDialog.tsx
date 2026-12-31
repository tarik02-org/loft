import { useSaveFile } from "@loft/client/queries/environmentFiles";
import type { FileAddress } from "@loft/domain/FilePlace";
import type { ProjectId } from "@loft/domain/Project";
import { AskToSave } from "@loft/plugin/kit/Editing";
import type { AskToSaveProps } from "@loft/plugin/kit/Editing";

export interface UnsavedDialogProps extends Omit<AskToSaveProps, "path" | "saving"> {
  readonly projectId: ProjectId;
  readonly address: FileAddress;
}

export const UnsavedDialog = ({ projectId, address, ...asked }: UnsavedDialogProps) => (
  <AskToSave path={address.path} saving={useSaveFile(projectId, address)} {...asked} />
);
