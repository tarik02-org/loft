import { useZonesField } from "@loft/plugin/kit/ZonesField";
import { FORM_WIDTH, Modal, ModalForm, STAYS } from "@loft/ui/dialogs";
import { Field } from "@loft/ui/fields";
import * as Effect from "effect/Effect";
import { useState } from "react";

import { NAME } from "../Connection.ts";
import type { ConnectionId, S3Connection } from "../Connection.ts";
import { useSaveConnection } from "../client/connections.ts";
import { ChooseBuckets } from "./ChooseBuckets.tsx";
import { EndpointField, RegionField, serviceIn } from "./ServiceFields.tsx";
import { useAccessKey } from "./useAccessKey.ts";

interface ConnectionDialogProps {
  /** Without one, a new one. */
  readonly connection?: S3Connection | undefined;
  readonly onClose: () => void;
}

export function ConnectionDialog({ connection, onClose }: ConnectionDialogProps) {
  const [made, setMade] = useState<ConnectionId>();
  return (
    <Modal className={FORM_WIDTH} onClose={onClose}>
      {made === undefined ? (
        <ConnectionForm connection={connection} onMade={setMade} onClose={onClose} />
      ) : (
        // A new one opens nothing by itself, so its buckets are chosen in the same dialog.
        <ChooseBuckets id={made} onClose={onClose} />
      )}
    </Modal>
  );
}

interface ConnectionFormProps extends ConnectionDialogProps {
  readonly onMade: (id: ConnectionId) => void;
}

function ConnectionForm({ connection, onMade, onClose }: ConnectionFormProps) {
  const save = useSaveConnection();
  const [newId] = useState(() => crypto.randomUUID());
  const [name, setName] = useState(connection?.name ?? "");
  const { zones, field: zonesField } = useZonesField({ of: "use", first: connection?.zones });
  const accessKey = useAccessKey({
    before: connection?.credential,
    name: name || "s3",
    purpose: `Signs in at ${name}`,
    hint: "Agents never see it. A key that may only read is the safest limit.",
    zones,
  });
  return (
    <ModalForm
      title={connection?.name ?? "New S3 connection"}
      action={connection === undefined ? "Continue" : "Save"}
      onCancel={onClose}
      onSaved={onClose}
      onSubmit={(form) =>
        Effect.map(
          accessKey.save(form, (credential) =>
            save.run({
              newId,
              id: connection?.id ?? null,
              name: name.trim(),
              ...serviceIn(form),
              credential,
              hasAll: connection?.hasAll ?? false,
              except: connection?.except ?? [],
              zones,
            }),
          ),
          ({ id }) => {
            if (connection !== undefined) {
              return undefined;
            }
            onMade(id);
            return STAYS;
          },
        )
      }
    >
      {connection === undefined && (
        <Field
          label="Name"
          required
          {...NAME}
          placeholder="garage"
          hint="You can't change it later."
          value={name}
          onChange={({ currentTarget }) => {
            setName(currentTarget.value);
          }}
        />
      )}
      <EndpointField before={connection} />
      <RegionField before={connection} />
      {accessKey.field}
      {zonesField}
    </ModalForm>
  );
}
