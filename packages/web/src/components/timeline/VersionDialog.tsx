import type { useVersions } from "@loft/client/drafts/useVersions";
import { ConfirmDialog, DialogPresence } from "@loft/ui/dialogs";

/** Asks before another version is shown, where that ends what the agent does. */
export const VersionDialog = ({ asking }: Pick<ReturnType<typeof useVersions>, "asking">) => (
  <DialogPresence>
    {asking === undefined ? undefined : (
      <ConfirmDialog
        title={asking.title}
        description={asking.description}
        action={asking.action}
        onConfirm={asking.confirm}
        onClose={asking.close}
      />
    )}
  </DialogPresence>
);
