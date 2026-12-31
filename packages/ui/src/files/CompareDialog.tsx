import * as PosixPath from "@loft/utils/PosixPath";

import { Button } from "#/base/button.tsx";
import { ViewDialog } from "#/base/dialogs.tsx";
import { TextDiff } from "#/changes/TextDiff.tsx";

export interface CompareDialogProps {
  readonly path: string;
  /** What the file has now, and what the person has made of what it had before. */
  readonly theirs: string;
  readonly mine: string;
  readonly isSaving: boolean;
  readonly error: Error | null;
  readonly onTakeTheirs: () => void;
  readonly onSaveMine: () => void;
  readonly onClose: () => void;
}

/** Where a file was changed elsewhere while somebody changed it here. */
export const CompareDialog = ({
  path,
  theirs,
  mine,
  isSaving,
  error,
  onTakeTheirs,
  onSaveMine,
  onClose,
}: CompareDialogProps) => (
  <ViewDialog
    width="sm:max-w-4xl"
    title={`${PosixPath.name(path)} was changed elsewhere`}
    description="The changes from the current version to yours:"
    error={error}
    closing="Cancel"
    refusal={
      <Button variant="outline" onClick={onTakeTheirs}>
        Use the current version
      </Button>
    }
    actions={
      <Button disabled={isSaving} onClick={onSaveMine}>
        Save my version
      </Button>
    }
    onClose={onClose}
  >
    <TextDiff name={path} before={theirs} after={mine} />
  </ViewDialog>
);
