import type { Connection, Service } from "@loft/domain/Connection";
import type { ConnectionStatus } from "@loft/domain/ConnectionStatus";
import { useConnections, useEquipment } from "@loft/plugin/client/known";
import { ConnectedThings } from "@loft/plugin/kit/ConnectedThings";
import { useTurnedOff } from "@loft/plugin/kit/TurnedOff";
import { useSignInField } from "@loft/plugin/kit/CredentialField";
import { AccountZones } from "@loft/plugin/kit/AccountZones";
import { useSignInAgain } from "@loft/plugin/kit/SignIn";
import { useZonesOf } from "@loft/plugin/kit/ZonesField";
import { Level } from "@loft/plugin/kit/Level";
import { Button } from "@loft/ui/button";
import { ConnectionDialog, ConnectionMark } from "@loft/ui/ConnectionStatus";
import { DialogPresence, FormDialog } from "@loft/ui/dialogs";
import { Field, text } from "@loft/ui/fields";
import { ApertureIcon, ExternalLinkIcon, LogInIcon } from "lucide-react";

import { SERVICE } from "../Browser.ts";
import type { Server } from "../Browser.ts";
import { PLUGIN } from "../mention.ts";
import { useAddServer, useBrowsers, useLookAt, useRemoveServer, useServerList, useServers } from "./aperture.ts";
import { UNABLE, useStatusOf } from "./ServersKnown.tsx";

const NO_SERVERS: ReadonlyArray<Server> = [];

/** Those that one can sign in to, and the sign-ins that no server uses yet. */
function useApertureSignIns() {
  const servers = useServers() ?? NO_SERVERS;
  const { services, connections } = useConnections();
  return {
    service: services.find(({ id }) => id === SERVICE),
    free: connections.filter(
      (one) => one.service === SERVICE && !servers.some(({ credential }) => credential === one.ref),
    ),
  };
}

/** The Apertures that Loft has browsers on. */
export function Servers() {
  const { data: servers, error } = useServerList();
  const { browsers, isKnown } = useBrowsers();
  const { whereElse } = useEquipment();
  const zonesOf = useZonesOf();
  const remove = useRemoveServer();
  const { signInAgain: again, dialog } = useSignInAgain("browsers");
  const statusOf = useStatusOf();
  const { isOff, entry } = useTurnedOff(PLUGIN);
  return (
    <>
      <ConnectedThings
        title="Aperture"
        one="Aperture"
        things={servers}
        error={error}
        keyOf={({ id }) => id}
        iconOf={() => ApertureIcon}
        nameOf={({ account, address }) => `${account} on ${new URL(address).host}`}
        detail={({ id, name, credential, place }) =>
          [
            `${PLUGIN}/${name}`,
            place === null ? "Its own sessions" : `Workspace ${place}`,
            credential,
            ...zonesOf(credential),
            whereElse(PLUGIN, id),
          ]
            .filter((part) => part !== undefined)
            .join(" · ")
        }
        warning={({ id }) => {
          const count = browsers.filter(({ serverId }) => serverId === id).length;
          return `Threads lose their browsers there${isKnown ? ` (${count})` : ""}. The sessions stay in Aperture until you delete them there.`;
        }}
        state={(server) => (
          <>
            <ConnectionMark state={statusOf(server).state} />
            {!isOff(server.id) && <Level page={PLUGIN} row={server.id} />}
          </>
        )}
        opens={() => "look"}
        dialog={(server, onClose) =>
          server === undefined ? (
            <></>
          ) : (
            <OpenServer
              server={server}
              status={statusOf(server)}
              onSignIn={again(server.credential, onClose)}
              onClose={onClose}
            />
          )
        }
        entries={({ id, address, credential }) => {
          const onSelect = again(credential);
          return [
            {
              label: "Open Aperture",
              icon: ExternalLinkIcon,
              onSelect: () => {
                window.open(address, "_blank", "noopener");
              },
            },
            onSelect !== undefined && { label: "Change token…", icon: LogInIcon, onSelect },
            entry(id),
          ];
        }}
        onRemove={({ id }) => remove.run({ id })}
      />
      <DialogPresence>{dialog}</DialogPresence>
    </>
  );
}

interface OpenServerProps {
  readonly server: Server;
  readonly status: ConnectionStatus;
  /** Nothing for one whose token somebody has entered in the keychain. */
  readonly onSignIn: (() => void) | undefined;
  readonly onClose: () => void;
}

function OpenServer({ server: { id, account, address, credential }, status, onSignIn, onClose }: OpenServerProps) {
  useLookAt(id);
  return (
    <ConnectionDialog
      title="Aperture"
      detail={`${account} · ${new URL(address).host}`}
      status={status}
      actions={
        status.state._tag === "Broken" &&
        status.state !== UNABLE &&
        onSignIn !== undefined && <Button onClick={onSignIn}>Change token</Button>
      }
      onClose={onClose}
    >
      <AccountZones credential={credential} page={PLUGIN} row={id} />
    </ConnectionDialog>
  );
}

/** Adds one, as soon as the plugin has said how to sign in there. */
export function AddServer({ onClose }: { readonly onClose: () => void }) {
  const { service, free } = useApertureSignIns();
  return service === undefined ? null : <ServerDialog service={service} free={free} onClose={onClose} />;
}

interface ServerDialogProps {
  readonly service: Service;
  /** Signed in to, but not used here yet. */
  readonly free: ReadonlyArray<Connection>;
  readonly onClose: () => void;
}

function ServerDialog({ service, free, onClose }: ServerDialogProps) {
  const add = useAddServer();
  const signIn = useSignInField({
    service,
    settings: "browsers",
    whyNot: ({ ref }) => (free.some((one) => one.ref === ref) ? undefined : "Already in use"),
    action: "Add",
  });
  return (
    <FormDialog
      title="New Aperture server"
      description="Loft creates, suspends and deletes sessions as the owner of this token."
      action={signIn.action}
      onClose={onClose}
      onSubmit={(form) => {
        const place = text(form, "place");
        return signIn.save(form, (signedIn) => add.run({ ...signedIn, place: place === "" ? null : place }));
      }}
    >
      {signIn.field}
      <Field
        label="Aperture workspace"
        name="place"
        placeholder="None"
        hint="Members of the workspace can see Loft's sessions and anything they open in your environments. Leave empty to keep the sessions private to the account."
      />
    </FormDialog>
  );
}
