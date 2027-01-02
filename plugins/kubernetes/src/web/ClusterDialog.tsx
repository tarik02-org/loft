import { NEW_TOKEN } from "@loft/plugin/client/credentialEntered";
import { useZones } from "@loft/plugin/client/known";
import { lackedBy, notForSaid, zonesWithoutKey } from "@loft/domain/Zones";
import { useCredentialField } from "@loft/plugin/kit/CredentialField";
import { useZonesField } from "@loft/plugin/kit/ZonesField";
import { FORM_WIDTH, Modal, ModalForm, STAYS } from "@loft/ui/dialogs";
import { Field, Labeled, text } from "@loft/ui/fields";
import { Note } from "@loft/ui/notes";
import { Select } from "@loft/ui/select";
import { Textarea } from "@loft/ui/textarea";
import * as Effect from "effect/Effect";
import { useState } from "react";

import { ADDRESS, CLUSTER_NAME, SERVER_NAME, WayId } from "../Cluster.ts";
import type { Cluster, FoundCluster } from "../Cluster.ts";
import { useReadConfig, useSaveCluster, useWays } from "../client/clusters.ts";
import { AccessForLoft } from "./AccessForLoft.tsx";

interface ClusterDialogProps {
  /** Without one, a new one. */
  readonly cluster?: Cluster | undefined;
  readonly onClose: () => void;
}

export const ClusterDialog = ({ cluster, onClose }: ClusterDialogProps) => (
  <Modal className={FORM_WIDTH} onClose={onClose}>
    <ClusterForm cluster={cluster} onClose={onClose} />
  </Modal>
);

interface ClusterFormProps extends ClusterDialogProps {
  /** What a kubeconfig says of a new one. */
  readonly found?: FoundCluster | undefined;
}

const DIRECTLY = "";
const orNull = (value: string): string | null => (value === "" ? null : value);
/** What one calls it in a kubeconfig may have signs that a name can't. */
const nameFrom = (context: string) => context.replaceAll(/[^A-Za-z0-9_.-]+/g, "-").replace(/^[^A-Za-z0-9]+/, "");

function ClusterForm({ cluster, found, onClose }: ClusterFormProps) {
  const known = useZones();
  const ways = useWays();
  const save = useSaveCluster();
  const [newId] = useState(() => crypto.randomUUID());
  const [name, setName] = useState(cluster?.name ?? nameFrom(found?.name ?? ""));
  const [way, setWay] = useState<string>(cluster?.way ?? DIRECTLY);
  const { zones, field: zonesField } = useZonesField({ of: "use", first: cluster?.zones });
  const token = useCredentialField({
    label: "Token",
    before: cluster?.credential,
    kinds: ["secret"],
    ways: [NEW_TOKEN],
    name: `${name || "cluster"}-token`,
    purpose: `Signs in at the Kubernetes cluster ${name}`,
    ...(found?.token === undefined || found.token === null ? {} : { entered: found.token }),
    whyNot: (credential) => notForSaid(zonesWithoutKey(credential.zones, zones), known),
  });
  return (
    <ModalForm
      title={cluster?.name ?? "New cluster"}
      onCancel={onClose}
      onSaved={onClose}
      onSubmit={(form) =>
        token.save(form, (credential) =>
          save.run({
            newId,
            id: cluster?.id ?? null,
            name: cluster?.name ?? name.trim(),
            address: text(form, "address"),
            ca: orNull(text(form, "ca")),
            serverName: orNull(text(form, "serverName")),
            way: way === DIRECTLY ? null : WayId.make(way),
            credential,
            about: text(form, "about"),
            zones,
          }),
        )
      }
    >
      {found !== undefined && found.notes.length > 0 && <Note tone="warning">{found.notes.join(" ")}</Note>}
      <Field
        label="Name"
        required
        {...CLUSTER_NAME}
        disabled={cluster !== undefined}
        {...(cluster === undefined ? {} : { hint: "Permissions use this name, so it can't change." })}
        placeholder="home"
        value={name}
        onChange={({ currentTarget }) => {
          setName(currentTarget.value);
        }}
      />
      <Field
        label="API address"
        name="address"
        type="url"
        required
        {...ADDRESS}
        placeholder="https://10.0.4.11:6443"
        defaultValue={cluster?.address ?? found?.address}
      />
      {token.field}
      <AccessForLoft isOpen={found !== undefined && found.token === null} />
      <Labeled
        label="CA certificate"
        hint="From certificate-authority-data, decoded. Leave it empty if the certificate is publicly trusted."
      >
        <Textarea
          name="ca"
          rows={3}
          className="font-mono text-xs"
          placeholder="-----BEGIN CERTIFICATE-----"
          defaultValue={cluster?.ca ?? found?.ca ?? ""}
        />
      </Labeled>
      <Field
        label="Certificate name"
        name="serverName"
        {...SERVER_NAME}
        placeholder="Same as the address"
        hint="Only if the certificate is for another name."
        defaultValue={cluster?.serverName ?? found?.serverName ?? ""}
      />
      <Labeled label="Connects through" hint="An SSH host, with its jump hosts.">
        <Select<string>
          aria-label="Connects through"
          value={way}
          options={[
            [DIRECTLY, "Directly"],
            ...ways.map((one) => {
              const why = notForSaid(lackedBy(zones, one.zones), known) ?? one.whyNot ?? undefined;
              return [one.id, one.name, undefined, one.id === way ? undefined : why] as const;
            }),
            // Its host was removed, or its plugin is off.
            ...(way === DIRECTLY || ways.some(({ id }) => id === way) ? [] : [[way, "A host that is gone"] as const]),
          ]}
          onChange={setWay}
        />
      </Labeled>
      <Labeled label="What it is for" hint="Agents read this too.">
        <Textarea name="about" rows={2} defaultValue={cluster?.about} />
      </Labeled>
      {zonesField}
    </ModalForm>
  );
}

/** Takes a cluster of a kubeconfig that the person pastes, and goes on to the form in the same dialog. */
export function KubeconfigDialog({ onClose }: { readonly onClose: () => void }) {
  const [all, setAll] = useState<ReadonlyArray<FoundCluster>>([]);
  const [chosen, setChosen] = useState<FoundCluster>();
  const [isChosen, setIsChosen] = useState(false);
  const read = useReadConfig();
  if (isChosen && chosen !== undefined) {
    return (
      <Modal className={FORM_WIDTH} onClose={onClose}>
        <ClusterForm found={chosen} onClose={onClose} />
      </Modal>
    );
  }
  return (
    <Modal className={FORM_WIDTH} onClose={onClose}>
      <ModalForm
        title="Cluster from a kubeconfig"
        action="Continue"
        onCancel={onClose}
        onSaved={onClose}
        onSubmit={(form) =>
          all.length > 0
            ? Effect.sync(() => {
                setIsChosen(true);
                return STAYS;
              })
            : Effect.map(read(text(form, "config")), (clusters) => {
                setAll(clusters);
                setChosen(clusters[0]);
                setIsChosen(clusters.length === 1);
                return STAYS;
              })
        }
      >
        {all.length === 0 ? (
          <Textarea
            name="config"
            required
            rows={12}
            aria-label="Kubeconfig"
            className="font-mono text-xs"
            placeholder="Paste the output of kubectl config view --raw --flatten"
          />
        ) : (
          <Labeled label="Context">
            <Contexts all={all} chosen={chosen} onChoose={setChosen} />
          </Labeled>
        )}
      </ModalForm>
    </Modal>
  );
}

interface ContextsProps {
  readonly all: ReadonlyArray<FoundCluster>;
  readonly chosen: FoundCluster | undefined;
  readonly onChoose: (chosen: FoundCluster) => void;
}

const Contexts = ({ all, chosen, onChoose }: ContextsProps) => (
  <Select<string>
    aria-label="Context"
    value={chosen?.name ?? null}
    options={all.map(({ name, address }) => [name, name, address] as const)}
    onChange={(name) => {
      const found = all.find((one) => one.name === name);
      if (found !== undefined) {
        onChoose(found);
      }
    }}
  />
);
