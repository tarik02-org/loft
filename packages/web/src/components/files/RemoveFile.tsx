import { removingWords } from "@loft/client/files/removing";
import type { Removing } from "@loft/client/files/rowActions";
import { ConfirmDialog } from "@loft/ui/dialogs";

interface RemoveFileProps {
  readonly removing: Removing;
  readonly onConfirm: () => Promise<unknown>;
  readonly onClose: () => void;
}

export const RemoveFile = ({ removing, ...props }: RemoveFileProps) => (
  <ConfirmDialog {...removingWords(removing)} {...props} />
);
