import { describeMachine, describeSpec } from "@loft/client/equipment/machines";
import type { Environment } from "@loft/domain/Environment";
import type { Machine } from "@loft/domain/Machine";
import { VitalsDetails } from "@loft/plugin/kit/Vitals";
import { FORM_WIDTH, ViewDialog } from "@loft/ui/dialogs";
import { useNow } from "@loft/ui/useNow";

interface MadeDialogProps {
  readonly environment: Environment;
  readonly machine: Machine;
  readonly onClose: () => void;
}

/** An environment that Loft made. What can be done to it is in the menu of its row. */
export function MadeDialog({ environment: { id, name }, machine, onClose }: MadeDialogProps) {
  const now = useNow();
  return (
    <ViewDialog
      width={FORM_WIDTH}
      title={name}
      description={[describeSpec(machine.spec), describeMachine(machine, now)]
        .filter((part) => part !== "")
        .join(" · ")}
      closing="Close"
      onClose={onClose}
    >
      <VitalsDetails of={id} />
    </ViewDialog>
  );
}
