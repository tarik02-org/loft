import type { CredentialRef } from "@loft/domain/Credential";
import { lackedBy, notForSaid } from "@loft/domain/Zones";
import { useZones } from "@loft/plugin/client/known";
import { useZonesField } from "@loft/plugin/kit/ZonesField";
import { FORM_WIDTH, Modal, ModalForm, STAYS } from "@loft/ui/dialogs";
import { Field, Labeled, text } from "@loft/ui/fields";
import { Textarea } from "@loft/ui/textarea";
import * as Effect from "effect/Effect";
import { useState } from "react";

import { ADDRESS, HOST_NAME, USER, USUAL_PORT } from "../Host.ts";
import type { Host, HostId } from "../Host.ts";
import { useHosts, useSaveHost } from "../client/hosts.ts";
import { JumpHosts } from "./JumpHosts.tsx";
import { TrustHost } from "./TrustHost.tsx";
import { useKeyField } from "./useKeyField.tsx";

interface HostDialogProps {
  /** Without one, a new one. */
  readonly host?: Host | undefined;
  readonly onClose: () => void;
}

export function HostDialog({ host, onClose }: HostDialogProps) {
  const [saved, setSaved] = useState<{ readonly id: HostId; readonly pair: CredentialRef | undefined }>();
  return (
    <Modal className={FORM_WIDTH} onClose={onClose}>
      {saved === undefined ? (
        <HostForm host={host} onUntrusted={setSaved} onClose={onClose} />
      ) : (
        // A new host goes on to its key in the same dialog.
        <TrustHost hostId={saved.id} isNew={host === undefined} pair={saved.pair} onClose={onClose} />
      )}
    </Modal>
  );
}

interface HostFormProps extends HostDialogProps {
  readonly onUntrusted: (saved: { readonly id: HostId; readonly pair: CredentialRef | undefined }) => void;
}

function HostForm({ host, onUntrusted, onClose }: HostFormProps) {
  const hosts = useHosts();
  const known = useZones();
  const save = useSaveHost();
  const [newId] = useState(() => crypto.randomUUID());
  const [name, setName] = useState(host?.name ?? "");
  const [jumpIds, setJumpIds] = useState<ReadonlyArray<HostId>>(host?.jumpIds ?? []);
  const { zones, field: zonesField } = useZonesField({ of: "use", first: host?.zones });
  const key = useKeyField({
    label: "Key or password",
    before: host?.credential ?? undefined,
    name: `${name || "host"}-key`,
    purpose: `Signs in at ${name}`,
    zones,
  });
  return (
    <ModalForm
      title={host?.name ?? "New host"}
      onCancel={onClose}
      onSaved={onClose}
      onSubmit={(form) => {
        const [group, port] = [text(form, "group"), text(form, "port")];
        const saveWith = (credential: CredentialRef | null) =>
          save.run({
            newId,
            id: host?.id ?? null,
            name: name.trim(),
            address: text(form, "address"),
            port: port === "" ? USUAL_PORT : Number(port),
            user: text(form, "user"),
            credential,
            jumpIds,
            group: group === "" ? null : group,
            about: text(form, "about"),
            zones,
          });
        return Effect.map(
          key.save(form, saveWith, () => saveWith(null)),
          ({ id, isTrusted, credential }) => {
            if (isTrusted) {
              return undefined;
            }
            onUntrusted({ id, pair: key.way?.isPair === true ? (credential ?? undefined) : undefined });
            return STAYS;
          },
        );
      }}
    >
      <div className="grid grid-cols-2 gap-3">
        <Field
          label="Name"
          required
          {...HOST_NAME}
          placeholder="web-1"
          value={name}
          onChange={({ currentTarget }) => {
            setName(currentTarget.value);
          }}
        />
        <Field label="Group" name="group" placeholder="None" defaultValue={host?.group ?? ""} />
      </div>
      <div className="grid grid-cols-[1fr_6rem] gap-3">
        <Field
          label="Address"
          name="address"
          required
          {...ADDRESS}
          placeholder="10.0.4.11"
          defaultValue={host?.address}
        />
        <Field
          label="Port"
          name="port"
          type="number"
          min={1}
          max={65_535}
          placeholder={String(USUAL_PORT)}
          defaultValue={host === undefined || host.port === USUAL_PORT ? "" : host.port}
        />
      </div>
      <Field label="User" name="user" required {...USER} defaultValue={host?.user} />
      {key.field}
      <JumpHosts
        hosts={hosts.filter(({ id }) => id !== host?.id)}
        name={name}
        jumpIds={jumpIds}
        onChange={setJumpIds}
        whyNot={(one) => notForSaid(lackedBy(zones, one.zones), known)}
      />
      <Labeled label="What it is for" hint="Agents read this too.">
        <Textarea name="about" rows={2} defaultValue={host?.about} />
      </Labeled>
      {zonesField}
    </ModalForm>
  );
}
