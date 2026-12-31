import type { Environment } from "@loft/domain/Environment";
import type { ZoneId } from "@loft/domain/Zone";
import { FORM_WIDTH, Modal } from "@loft/ui/dialogs";

import { ConnectComputer } from "#/components/environments/ConnectComputer.tsx";
import { EnvironmentDialog } from "#/components/environments/EnvironmentDialog.tsx";
import type { NewWay } from "#/components/environments/newWays.ts";

export interface NewEnvironmentDialogProps {
  readonly way: NewWay;
  readonly zoneId?: ZoneId | undefined;
  readonly onSaved?: (environment: Environment) => void;
  readonly onClose: () => void;
}

/** Asks for what has to be known of an environment that is there already. */
export function NewEnvironmentDialog({ way, zoneId, onSaved, onClose }: NewEnvironmentDialogProps) {
  switch (way) {
    case "ssh":
      return <EnvironmentDialog zoneId={zoneId} onSaved={onSaved} onClose={onClose} />;
    case "link":
      return (
        <Modal className={FORM_WIDTH} onClose={onClose}>
          <ConnectComputer onConnected={onSaved} onClose={onClose} />
        </Modal>
      );
  }
}
