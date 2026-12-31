import { describePart } from "@loft/client/equipment/machines";
import { useRenewCost, useRenewMachine } from "@loft/client/queries/machines";
import type { Machine } from "@loft/domain/Machine";
import { foldersThatStay } from "@loft/domain/templateUpdate";
import type { TemplateUpdate } from "@loft/domain/templateUpdate";
import { FormDialog, STAYS } from "@loft/ui/dialogs";
import { Failed, Note } from "@loft/ui/notes";
import * as Effect from "effect/Effect";

const ACTIONS = { live: "Update", restart: "Update and restart", anew: "Make anew" } as const;

interface RenewDialogProps {
  readonly name: string;
  readonly machine: Machine;
  readonly update: TemplateUpdate;
  readonly onClose: () => void;
}

/** Brings an environment that Loft made to what its template says by now, and says before what differs and what is lost. */
export function RenewDialog({ name, machine: { environmentId, spec, state }, update, onClose }: RenewDialogProps) {
  const cost = useRenewCost(environmentId);
  const renew = useRenewMachine();
  const may = cost.data ?? "live";
  const says = {
    live: state === "archived" ? "It's created with this when it wakes." : "Programs in it keep running.",
    restart: "It restarts, and programs in it stop.",
    anew: `It's made anew. Only ${foldersThatStay(spec, update.spec).join(", ")} stays: programs stop, and everything else in it is lost.`,
  }[may];
  return (
    <FormDialog
      title={`Update ${name} to its template`}
      action={ACTIONS[may]}
      isDestructive={may === "anew"}
      onClose={onClose}
      onSubmit={() =>
        Effect.map(renew.run({ environmentId, may }), (paid) =>
          // It costs more than was said here, so nothing was done.
          paid !== may ? STAYS : undefined,
        )
      }
    >
      <ul className="grid gap-1 text-sm">
        {update.parts.map((part) => (
          <li key={part} className="wrap-anywhere">
            {describePart(part, spec, update.spec)}
          </li>
        ))}
      </ul>
      <div className="min-h-9">
        {cost.error === null ? (
          cost.data !== undefined && <Note tone={may === "live" ? "good" : "warning"}>{says}</Note>
        ) : (
          <Failed error={cost.error} />
        )}
      </div>
    </FormDialog>
  );
}
