import * as Effect from "effect/Effect";
import type { Environment, SaveEnvironment } from "@loft/domain/Environment";
import type { ZoneId } from "@loft/domain/Zone";
import { VitalsDetails } from "@loft/plugin/kit/Vitals";
import { FORM_WIDTH, Modal, ModalForm } from "@loft/ui/dialogs";
import { useState } from "react";

import { TrustFollowed } from "#/components/environments/TrustNamed.tsx";
import { Trust } from "#/components/environments/Trust.tsx";
import type { TrustProps } from "#/components/environments/Trust.tsx";
import { useEnvironmentFields } from "#/components/environments/useEnvironmentFields.tsx";

interface EnvironmentDialogProps {
  /** Without one, a new one that is reached over SSH. */
  readonly environment?: Environment;
  /** What a new one begins as. */
  readonly like?: SaveEnvironment | undefined;
  readonly zoneId?: ZoneId | undefined;
  readonly onSaved?: ((environment: Environment) => void) | undefined;
  readonly onClose: () => void;
}

/** What is said of an environment that Loft did not make. */
export function EnvironmentDialog({ environment, like, zoneId, onSaved, onClose }: EnvironmentDialogProps) {
  const { isSsh, fields, save } = useEnvironmentFields({ environment, like, zoneId });
  const [saved, setSaved] = useState<Omit<TrustProps, "onClose">>();
  const target = saved?.environment.target;
  if (saved !== undefined && target?._tag === "Ssh" && target.follows !== undefined) {
    return <TrustFollowed name={saved.environment.name} follows={target.follows} onClose={onClose} />;
  }
  return (
    <Modal className={FORM_WIDTH} onClose={onClose}>
      {saved === undefined ? (
        <ModalForm
          title={environment?.name ?? "New environment"}
          {...(isSsh
            ? { description: "You don't need to install anything on the server." }
            : environment?.target._tag === "Computer"
              ? { description: "Choose on the computer itself what agents may do there." }
              : {})}
          onCancel={onClose}
          onSaved={() => {
            if (!isSsh) {
              onClose();
            }
          }}
          onSubmit={(form) =>
            Effect.map(save(form), (result) => {
              onSaved?.(result.environment);
              // An SSH host goes on to its key in the same dialog.
              if (isSsh) {
                setSaved(result);
              }
            })
          }
        >
          {environment !== undefined && environment.isTurnedOff !== true && <VitalsDetails of={environment.id} />}
          {fields}
        </ModalForm>
      ) : (
        <Trust {...saved} isNew={environment === undefined} onClose={onClose} />
      )}
    </Modal>
  );
}
