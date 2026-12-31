import { NOTHING_KNOWN } from "@loft/domain/ConnectionStatus";
import { PluginId } from "@loft/domain/Plugin";
import { zonesInRow } from "@loft/domain/Zones";
import { notDone } from "@loft/plugin/client/NotDone";
import { useZones } from "@loft/plugin/client/known";
import { ZonesInPlace } from "@loft/plugin/kit/AccountZones";
import { ConnectedThings } from "@loft/plugin/kit/ConnectedThings";
import { useTurnedOff } from "@loft/plugin/kit/TurnedOff";
import { useZonesField, zonesHint } from "@loft/plugin/kit/ZonesField";
import { Button } from "@loft/ui/button";
import { DialogPresence, FORM_WIDTH, FormDialog, Modal, ModalForm } from "@loft/ui/dialogs";
import { Field, FieldGroup, OneOf, text } from "@loft/ui/fields";
import { ConnectionDialog, ConnectionMark } from "@loft/ui/ConnectionStatus";
import { Failed } from "@loft/ui/notes";
import { Select } from "@loft/ui/select";
import * as Redacted from "effect/Redacted";
import { LockIcon, LockOpenIcon, PencilIcon, RefreshCwIcon } from "lucide-react";
import { useState } from "react";

import { CLOUDS, Lasting, LASTING, PLUGIN } from "../Vault.ts";
import type { Part, Vault } from "../Vault.ts";
import { MARK } from "./mark.ts";
import {
  useAdd,
  useChangeVault,
  useLock,
  useParts,
  useRemove,
  useSync,
  useUnlock,
  useVaults,
  useVaultStatuses,
} from "./queries.ts";
import { standing } from "./VaultsKnown.tsx";

const passwordIn = (form: FormData, name: string) => {
  const value = form.get(name);
  return Redacted.make(typeof value === "string" ? value : "");
};

/** The Bitwardens that Loft has logins and keys from. */
export function Vaults() {
  const { data: vaults, error } = useVaults();
  const statusOf = useVaultStatuses();
  const [asking, setAsking] = useState<{ readonly _tag: "Unlock" | "Change"; readonly vault: Vault }>();
  const change = useChangeVault();
  const lock = useLock();
  const sync = useSync();
  const remove = useRemove();
  const zones = useZones();
  const { isOff, statusOf: orOff, entry } = useTurnedOff(PAGE);
  const close = () => {
    setAsking(undefined);
  };
  return (
    <>
      <ConnectedThings
        title="Bitwarden"
        one="Bitwarden"
        things={vaults}
        error={error}
        keyOf={({ id }) => id}
        iconOf={() => MARK}
        nameOf={({ name, email }) => `${name} · ${email}`}
        detail={({ address, part, zones: own }) =>
          [new URL(address).host, part?.name, ...zonesInRow(own, zones)].filter(Boolean).join(" · ")
        }
        state={({ id }) => <ConnectionMark state={orOff(id, statusOf(id) ?? NOTHING_KNOWN).state} />}
        more={(vault) => <p className="pt-0.5 text-xs text-faint-foreground">{standing(vault)}</p>}
        opens={() => "look"}
        dialog={(opened, onClose) => {
          // It may be in other zones by now than when it was opened.
          const vault = vaults?.find(({ id }) => id === opened?.id) ?? opened;
          return vault === undefined ? (
            <></>
          ) : (
            <ConnectionDialog
              title="Bitwarden"
              detail={`${vault.name} · ${vault.email}`}
              status={orOff(vault.id, statusOf(vault.id) ?? NOTHING_KNOWN)}
              onClose={onClose}
            >
              {vault.isChosen && (
                <ZonesInPlace
                  value={vault.zones}
                  hint={(chosen) => zonesHint("ask", chosen)}
                  save={(own) => change.run({ id: vault.id, part: vault.part, mayWrite: vault.mayWrite, zones: own })}
                />
              )}
            </ConnectionDialog>
          );
        }}
        control={(vault) =>
          !vault.isOpen &&
          !isOff(vault.id) && (
            <Button
              size="xs"
              variant="outline"
              onClick={() => {
                setAsking({ _tag: "Unlock", vault });
              }}
            >
              Unlock
            </Button>
          )
        }
        entries={(vault) => [
          vault.isOpen && {
            label: "Lock",
            icon: LockIcon,
            onSelect: () => {
              lock.mutate(vault.id, { failed: "Couldn't lock the vault" });
            },
          },
          vault.isOpen && {
            label: "Keep unlocked longer…",
            icon: LockOpenIcon,
            onSelect: () => {
              setAsking({ _tag: "Unlock", vault });
            },
          },
          vault.isOpen && {
            label: "Change…",
            icon: PencilIcon,
            onSelect: () => {
              setAsking({ _tag: "Change", vault });
            },
          },
          vault.isOpen && {
            label: "Sync now",
            icon: RefreshCwIcon,
            onSelect: () => {
              sync.mutate(vault.id, { failed: "Couldn't sync with Bitwarden" });
            },
          },
          entry(vault.id),
        ]}
        warning={() => "Agents can no longer use what's in it. Everything stays in Bitwarden."}
        onRemove={({ id }) => remove.run(id)}
      />
      <DialogPresence>
        {asking === undefined ? undefined : asking._tag === "Unlock" ? (
          <UnlockDialog vault={asking.vault} onClose={close} />
        ) : (
          <PartDialog vault={asking.vault} onClose={close} />
        )}
      </DialogPresence>
    </>
  );
}

const PAGE = PluginId.make(PLUGIN);
function useLastingField(first: Lasting) {
  const [lasting, setLasting] = useState(first);
  const { hint } = LASTING[lasting];
  const field = (
    <FieldGroup label="Keep unlocked for" {...(hint === undefined ? {} : { hint })}>
      <Select
        aria-label="Keep unlocked for"
        value={lasting}
        options={Lasting.literals.map((one) => [one, LASTING[one].title] as const)}
        onChange={setLasting}
      />
    </FieldGroup>
  );
  return { lasting, field };
}

const MasterPassword = () => (
  <Field label="Master password" name="master" type="password" autoComplete="off" required />
);

function UnlockDialog({ vault, onClose }: { readonly vault: Vault; readonly onClose: () => void }) {
  const unlock = useUnlock();
  const { lasting, field } = useLastingField(vault.lasting);
  return (
    <FormDialog
      title={`Unlock ${vault.name}`}
      action="Unlock"
      onClose={onClose}
      onSubmit={(form) => unlock.run({ id: vault.id, password: passwordIn(form, "master"), lasting })}
    >
      <MasterPassword />
      {field}
    </FormDialog>
  );
}

const OWN = "own";

/** Signs in first, and then asks what Loft is to see of it. */
export function AddVaultDialog({ onClose }: { readonly onClose: () => void }) {
  const add = useAdd();
  const zones = useZonesField({ of: "ask", first: undefined });
  const { lasting, field } = useLastingField("hours");
  const [at, setAt] = useState<string>(CLOUDS[0].address);
  if (add.data !== undefined) {
    return <PartDialog vault={add.data} onClose={onClose} />;
  }
  return (
    <Modal className={FORM_WIDTH} onClose={onClose}>
      <ModalForm
        title="New Bitwarden vault"
        action="Next"
        onCancel={onClose}
        // What comes next is shown in its place.
        onSaved={() => undefined}
        onSubmit={(form) =>
          add.run({
            address: at === OWN ? text(form, "address") : at,
            clientId: text(form, "clientId"),
            clientSecret: passwordIn(form, "clientSecret"),
            password: passwordIn(form, "master"),
            lasting,
            zones: zones.zones,
          })
        }
      >
        <FieldGroup label="Server">
          <Select
            aria-label="Server"
            value={at}
            options={[...CLOUDS.map(({ address, title }): [string, string] => [address, title]), [OWN, "Your own"]]}
            onChange={setAt}
          />
        </FieldGroup>
        {at === OWN && (
          <Field
            label="Address"
            name="address"
            type="url"
            pattern="https://.+"
            placeholder="https://vault.example.com"
            required
          />
        )}
        <Field
          label="Client ID"
          name="clientId"
          placeholder="user.…"
          hint="In Bitwarden: Settings → Security → Keys → View API key"
          autoComplete="off"
          required
        />
        <Field label="Client secret" name="clientSecret" type="password" autoComplete="off" required />
        <MasterPassword />
        {field}
        {zones.field}
      </ModalForm>
    </Modal>
  );
}

const ALL = "all";
const WRITING = [
  { id: "read", name: "Read only" },
  { id: "write", name: "Read and write" },
] as const;
const keyOf = ({ kind, id }: Part) => `${kind} ${id}`;

function PartDialog({ vault, onClose }: { readonly vault: Vault; readonly onClose: () => void }) {
  const change = useChangeVault();
  const { data: parts, error } = useParts(vault.id);
  const zones = useZonesField({ of: "ask", first: vault.zones });
  const [chosen, setChosen] = useState(vault.part === null ? (vault.isChosen ? ALL : undefined) : keyOf(vault.part));
  const [mayWrite, setMayWrite] = useState(vault.mayWrite);
  const [first] = parts ?? [];
  // Rather a part of it than all, until somebody has said it. Before the parts are there, nobody knows.
  const at = chosen ?? (parts === undefined ? "" : first === undefined ? ALL : keyOf(first));
  return (
    <FormDialog
      title={vault.name}
      action="Save"
      onClose={onClose}
      onSubmit={() => {
        const part = at === ALL ? null : (parts ?? [vault.part]).find((one) => one !== null && keyOf(one) === at);
        if (part === undefined) {
          return notDone("Choose what Loft can see");
        }
        return change.run({ id: vault.id, part, mayWrite, zones: zones.zones });
      }}
    >
      <FieldGroup label="What Loft can see">
        <Select
          aria-label="What Loft can see"
          value={at}
          disabled={parts === undefined}
          options={[
            ...(parts ?? []).map(
              (one) => [keyOf(one), `${one.kind === "folder" ? "Folder" : "Collection"}: ${one.name}`] as const,
            ),
            [ALL, "Everything"] as const,
          ]}
          onChange={setChosen}
        />
      </FieldGroup>
      <OneOf
        label="Loft may"
        options={WRITING}
        value={mayWrite ? "write" : "read"}
        onChange={(what) => {
          setMayWrite(what === "write");
        }}
      />
      {zones.field}
      <Failed error={error} />
    </FormDialog>
  );
}
