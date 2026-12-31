import { NEW_PAIR, NEW_PRIVATE_KEY } from "@loft/plugin/client/credentialEntered";
import type { Reason } from "@loft/utils/Reason";
import * as Effect from "effect/Effect";
import type { CredentialRef } from "@loft/domain/Credential";
import { ENVIRONMENT_NAME } from "@loft/domain/Environment";
import type * as Environment from "@loft/domain/Environment";
import { nameOf } from "@loft/domain/Equipment";
import { useEquipment } from "@loft/client/queries/lists";
import type * as Zone from "@loft/domain/Zone";
import { onlyIn } from "@loft/domain/Zones";
import { useCredentialField } from "@loft/plugin/kit/CredentialField";
import { useZonesField } from "@loft/plugin/kit/ZonesField";
import { Field, text } from "@loft/ui/fields";
import { useState } from "react";

import { CopyRuleField } from "#/components/environments/CopyRuleField.tsx";
import { ShellField, USERS_OWN } from "#/components/environments/ShellField.tsx";
import type { TrustProps } from "#/components/environments/Trust.tsx";
import { useSaveEnvironment } from "@loft/client/queries/environments";

interface EnvironmentFieldsOptions {
  /** Without one, a new one that is reached over SSH. */
  readonly environment: Environment.Environment | undefined;
  /** What a new one begins as. */
  readonly like?: Environment.SaveEnvironment | undefined;
  readonly zoneId: Zone.ZoneId | undefined;
}

/** The part of a form that says all of an environment that the person has themselves. */
export function useEnvironmentFields({ environment, like, zoneId }: EnvironmentFieldsOptions) {
  const from = environment ?? like;
  const save = useSaveEnvironment();
  const zones = useZonesField({
    of: "use",
    first: from?.zones ?? (zoneId === undefined ? undefined : onlyIn(zoneId)),
  });
  const [copies, setCopies] = useState(environment?.copies ?? "bySize");
  const [shell, setShell] = useState(environment?.shell ?? USERS_OWN);
  const ssh = from?.target._tag === "Ssh" ? from.target : undefined;
  /** One that is something of a plugin is reached as that says. */
  const follows = ssh?.follows;
  const followed = useEquipment().find(({ place }) => place.page === follows?.page && place.row === follows.row);
  /** Another kind says nothing of how it is reached, and stays what it is. */
  const other = ssh === undefined ? environment?.target : undefined;
  const [called, setCalled] = useState(from?.name ?? "");
  const key = useCredentialField({
    label: "Key",
    none: "From a key file or the SSH agent",
    before: ssh?.credential,
    kinds: ["ssh"],
    ways: [NEW_PAIR, NEW_PRIVATE_KEY],
    name: `${called || "environment"}-key`,
    purpose: `Reaches the environment ${called}`,
  });
  return {
    isSsh: other === undefined,
    save: (form: FormData): Effect.Effect<Omit<TrustProps, "onClose">, Reason> => {
      const [user, port, identityFile] = [text(form, "user"), text(form, "port"), text(form, "identityFile")];
      const folder = text(form, "folder");
      const said = {
        id: environment?.id,
        name: called.trim(),
        zones: zones.zones,
        ...(copies === "bySize" ? {} : { copies }),
        ...(folder === "" ? {} : { folder }),
        ...(shell === USERS_OWN ? {} : { shell }),
      };
      const lasting = other ?? (follows === undefined ? undefined : ssh);
      if (lasting !== undefined) {
        return Effect.map(save.run({ ...said, target: lasting }), (made) => ({ environment: made }));
      }
      const saveWith = (reached: { readonly credential?: CredentialRef; readonly identityFile?: string }) => {
        const target = {
          _tag: "Ssh" as const,
          host: text(form, "host"),
          ...(user === "" ? {} : { user }),
          ...(port === "" ? {} : { port: Number(port) }),
          ...reached,
        };
        return Effect.map(save.run({ ...said, target }), (made) => ({
          environment: made,
          pair: key.way?.isPair === true ? reached.credential : undefined,
        }));
      };
      return key.save(
        form,
        (credential) => saveWith({ credential }),
        () => saveWith(identityFile === "" ? {} : { identityFile }),
      );
    },
    fields: (
      <>
        <Field
          label="Name"
          hint="Agents use this name."
          required
          {...ENVIRONMENT_NAME}
          placeholder="nimbus"
          value={called}
          onChange={({ target }) => {
            setCalled(target.value);
          }}
        />
        {follows !== undefined && (
          <Field label="Host" disabled value={followed === undefined ? ssh?.host : nameOf(followed.ref)} />
        )}
        {other === undefined && follows === undefined && (
          <>
            <Field label="Host" hint="Or an alias from ~/.ssh/config." name="host" required defaultValue={ssh?.host} />
            <div className="grid grid-cols-2 gap-3">
              <Field label="User" name="user" defaultValue={ssh?.user} />
              <Field label="Port" name="port" type="number" min={1} max={65535} defaultValue={ssh?.port} />
            </div>
            {key.field}
            {key.choice?._tag === "None" && (
              <Field
                label="Key file"
                name="identityFile"
                placeholder="From ~/.ssh/config or the SSH agent"
                defaultValue={ssh?.identityFile}
              />
            )}
          </>
        )}
        <CopyRuleField value={copies} onChange={setCopies} />
        <Field
          label="Folder"
          hint="Where commands start, unless a project sets another folder."
          name="folder"
          className="font-mono"
          placeholder="Home folder"
          defaultValue={environment?.folder}
        />
        {environment !== undefined && <ShellField environment={environment} value={shell} onChange={setShell} />}
        {zones.field}
      </>
    ),
  };
}
