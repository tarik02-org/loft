import { useSecrets } from "@loft/client/queries/credentials";
import { NO_CONNECTIONS, useConnections } from "@loft/client/queries/connections";
import { isBroken } from "@loft/domain/Secret";
import type { Secret } from "@loft/domain/Secret";
import type { Project } from "@loft/domain/Project";
import type { Source } from "@loft/domain/Settings";
import type { SettingsPart } from "@loft/domain/SettingsPart";
import type { Zone } from "@loft/domain/Zone";
import { isIn } from "@loft/domain/Zones";
import { DialogPresence } from "@loft/ui/dialogs";
import { State } from "@loft/ui/notes";
import { Things } from "@loft/ui/Things";
import { useNow } from "@loft/ui/useNow";
import { useState } from "react";

import { KeychainDialog, secretTitle } from "#/components/settings/keychain/KeychainDialog.tsx";
import type { Asking } from "#/components/settings/keychain/KeychainDialog.tsx";
import { SECRET_ICONS, SecretDialog, summaryOf } from "#/components/settings/keychain/SecretDialog.tsx";
import { useSecretActions } from "#/components/settings/keychain/useSecretActions.ts";
import { TROUBLES } from "@loft/client/settings/secrets";

interface ProjectCredentialsProps extends SettingsPart {
  readonly project: Project;
  readonly zone: Zone | undefined;
  /** Those that it is inside of, from the top. */
  readonly parents: ReadonlyArray<Project>;
}

const OWN = 0;
/** Whose one is, its row says anyway. */
const NOT_SAID: ReadonlyMap<Project["id"], Project> = new Map();

/** What its threads may ask for: its own, and those that it has from above, with where they are from. */
export function ProjectCredentials({ project, zone, parents, ...part }: ProjectCredentialsProps) {
  const { data, error } = useSecrets();
  const { connections } = useConnections().data ?? NO_CONNECTIONS;
  const now = useNow();
  const [asking, setAsking] = useState<Asking | { readonly _tag: "Look"; readonly id: Secret["id"] }>();
  const { actionsOf } = useSecretActions(setAsking);
  const line = [project, ...parents.toReversed()];
  /** How far above it is, and where. Vaults are left out, which may have thousands: they are in the keychain. */
  const placeOf = ({ ref, keptIn, projectId, zones }: Secret): { far: number; from?: Source } | undefined => {
    const far = line.findIndex(({ id }) => id === projectId);
    const above = line[far];
    if (above !== undefined) {
      return far === OWN ? { far } : { far, from: { kind: "project", id: above.id, name: above.name } };
    }
    return ref !== null && keptIn === undefined && zone !== undefined && zones !== null && isIn(zones, zone.id)
      ? { far: line.length, from: { kind: "zone", id: zone.id, name: zone.name } }
      : undefined;
  };
  const things = (data?.secrets ?? [])
    .flatMap((secret) => {
      const place = placeOf(secret);
      return place === undefined ? [] : [{ secret, ...place }];
    })
    .toSorted((one, other) => one.far - other.far || one.secret.name.localeCompare(other.secret.name));
  const titleOf = (secret: Secret) => secretTitle(secret, connections);
  const looked = asking?._tag === "Look" ? data?.secrets.find(({ id }) => id === asking.id) : undefined;
  const close = () => {
    setAsking(undefined);
  };
  return (
    <>
      <Things
        {...part}
        error={error}
        empty={data === undefined ? null : "No credentials yet."}
        things={things}
        keyOf={({ secret }) => secret.id}
        nameOf={({ secret }) => titleOf(secret)}
        iconOf={({ secret }) => SECRET_ICONS[secret.kind]}
        detail={({ secret }) => secret.description}
        from={({ from }) => from}
        state={({ secret: { troubles } }) => {
          const broken = troubles.find(isBroken);
          return broken !== undefined && <State tone="bad">{TROUBLES[broken.kind]}</State>;
        }}
        more={({ secret }) => (
          <p className="pt-0.5 text-xs text-faint-foreground">{summaryOf(secret, now, NOT_SAID)}</p>
        )}
        entries={({ secret }) => actionsOf(secret)}
        dialog={(_thing, onClose) => (
          <KeychainDialog asking={{ _tag: "New", projectId: project.id }} onClose={onClose} />
        )}
        onOpen={({ secret }) => {
          setAsking({ _tag: "Look", id: secret.id });
        }}
        isLasting={({ far }) => far !== OWN}
        removal={({ secret }, onClose) => <KeychainDialog asking={{ _tag: "Delete", secret }} onClose={onClose} />}
      />
      <DialogPresence>
        {asking === undefined ? undefined : asking._tag !== "Look" ? (
          <KeychainDialog asking={asking} onClose={close} />
        ) : looked === undefined ? undefined : (
          <SecretDialog secret={looked} title={titleOf(looked)} actions={actionsOf(looked)} onClose={close} />
        )}
      </DialogPresence>
    </>
  );
}
