import * as PosixPath from "@loft/utils/PosixPath";

import { Button } from "#/base/button.tsx";
import { ViewDialog } from "#/base/dialogs.tsx";

export interface UnsavedDialogProps {
  readonly path: string;
  readonly error: { readonly message: string } | null;
  readonly isSaving: boolean;
  readonly onSave: () => void;
  readonly onDiscard: () => void;
  readonly onClose: () => void;
}

/** Asks before a tab is closed whose file is not saved. */
export const UnsavedDialog = ({ path, error, isSaving, onSave, onDiscard, onClose }: UnsavedDialogProps) => (
  <ViewDialog
    title={`Save ${PosixPath.name(path)}?`}
    error={error}
    closing="Cancel"
    refusal={
      <Button variant="ghost-muted" onClick={onDiscard}>
        Don't save
      </Button>
    }
    actions={
      <Button isBusy={isSaving} onClick={onSave}>
        Save
      </Button>
    }
    onClose={onClose}
  />
);
