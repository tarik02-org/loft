import type { Answering } from "@loft/utils/answering";
import type { SecretUser } from "@loft/domain/Secret";
import { Button } from "@loft/ui/button";
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@loft/ui/dialog";
import { ConfirmDialog, Modal } from "@loft/ui/dialogs";

import { UserList } from "#/components/settings/keychain/SecretDetails.tsx";

interface DeleteSecretDialogProps {
  readonly title: string;
  readonly users: ReadonlyArray<SecretUser>;
  /** What becomes of it elsewhere, such as at the service. */
  readonly note: string;
  /** What is said of those that need it. */
  readonly missing?: string;
  readonly onConfirm: () => Answering;
  readonly onClose: () => void;
}

const LIST = "max-h-40 overflow-y-auto text-sm text-muted-foreground";

const Users = ({ lead, users }: { readonly lead: string; readonly users: ReadonlyArray<SecretUser> }) =>
  users.length > 0 && (
    <div className="grid gap-1 text-sm">
      <p>{lead}</p>
      <UserList users={users} className={LIST} />
    </div>
  );

/** Says what would miss a secret before it is deleted, or what does not let go of it. */
export function DeleteSecretDialog({
  title,
  users,
  note,
  missing = "These will stop working:",
  onConfirm,
  onClose,
}: DeleteSecretDialogProps) {
  const holding = users.filter(({ holdsIt }) => holdsIt);
  if (holding.length > 0) {
    return (
      <Modal onClose={onClose}>
        <DialogHeader>
          <DialogTitle>{title} is in use</DialogTitle>
          <DialogDescription>
            These need it. Choose another credential for them first, or remove them.
          </DialogDescription>
          <UserList users={holding} className={LIST} />
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </Modal>
    );
  }
  const needing = users.filter(({ needsIt }) => needsIt);
  return (
    <ConfirmDialog
      title={`Delete ${title}?`}
      description={note}
      action="Delete"
      onConfirm={onConfirm}
      onClose={onClose}
    >
      <Users lead={missing} users={needing} />
      <Users lead="These mention it:" users={users.filter(({ needsIt }) => !needsIt)} />
    </ConfirmDialog>
  );
}
