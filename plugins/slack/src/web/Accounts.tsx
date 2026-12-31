import type { Service } from "@loft/domain/Connection";
import type { ConnectionStatus } from "@loft/domain/ConnectionStatus";
import { useConnections, useEquipment } from "@loft/plugin/client/known";
import { AccountZones } from "@loft/plugin/kit/AccountZones";
import { wayBackHere } from "@loft/plugin/kit/AppFields";
import { ConnectedThings } from "@loft/plugin/kit/ConnectedThings";
import { useSignInField } from "@loft/plugin/kit/CredentialField";
import { useSignInAgain } from "@loft/plugin/kit/SignIn";
import { useTurnedOff } from "@loft/plugin/kit/TurnedOff";
import { useZonesOf } from "@loft/plugin/kit/ZonesField";
import { Level } from "@loft/plugin/kit/Level";
import { ConnectionDialog, ConnectionMark } from "@loft/ui/ConnectionStatus";
import { Button } from "@loft/ui/button";
import { DialogPresence, FormDialog } from "@loft/ui/dialogs";
import { FieldGroup, SwitchField } from "@loft/ui/fields";
import { CopyButton } from "@loft/ui/parts";
import * as JsonText from "@loft/utils/JsonText";
import { ExternalLinkIcon, LogInIcon } from "lucide-react";
import { useState } from "react";

import { ACCOUNTS, SERVICE } from "../Account.ts";
import type { Account } from "../Account.ts";
import { manifestFor, newAppAt, personManifestFor } from "../manifest.ts";
import { PLUGIN } from "../Workspace.ts";
import type { Workspace } from "../Workspace.ts";
import { MARK } from "./mark.ts";
import { useAccounts, useAddAccount, useChangeAccount, useRemoveAccount, useWorkspaces } from "./slack.ts";
import { AS_YOU, useStatusOf } from "./AccountsKnown.tsx";

const DIRECT = {
  label: "Agents may read direct chats",
  hint: "Including group chats. If off, Loft doesn't ask Slack for them.",
};

/** The workspaces that agents read as the person. */
export function Accounts() {
  const { data: accounts, error } = useAccounts();
  const { whereElse } = useEquipment();
  const zonesOf = useZonesOf();
  const remove = useRemoveAccount();
  const { signInAgain: again, dialog } = useSignInAgain(ACCOUNTS);
  const statusOf = useStatusOf();
  const { isOff, entry } = useTurnedOff(ACCOUNTS);
  return (
    <>
      <ConnectedThings
        title={AS_YOU}
        one="account"
        things={accounts}
        error={error}
        keyOf={({ id }) => id}
        iconOf={() => MARK}
        nameOf={({ team }) => team}
        detail={({ id, name, person, credential, readsDirect }) =>
          [
            person,
            `${PLUGIN}/${name}`,
            ...zonesOf(credential),
            readsDirect ? "Reads direct chats" : undefined,
            whereElse(ACCOUNTS, id),
          ]
            .filter((part) => part !== undefined)
            .join(" · ")
        }
        warning={() => "The app and its token stay valid in Slack. Revoke the token there."}
        state={(account) => (
          <>
            <ConnectionMark state={statusOf(account).state} />
            {!isOff(account.id) && <Level page={ACCOUNTS} row={account.id} />}
          </>
        )}
        opens={() => "look"}
        dialog={(account, onClose) =>
          account === undefined ? (
            <></>
          ) : (
            <OpenAccount
              // As it is by now: `account` is what it was when the dialog was opened.
              account={accounts?.find(({ id }) => id === account.id) ?? account}
              status={statusOf(account)}
              onSignIn={again(account.credential, onClose)}
              onClose={onClose}
            />
          )
        }
        entries={({ id, credential }) => {
          const onSelect = again(credential);
          return [onSelect !== undefined && { label: "Sign in again…", icon: LogInIcon, onSelect }, entry(id)];
        }}
        onRemove={({ id }) => remove.run(id)}
      />
      <DialogPresence>{dialog}</DialogPresence>
    </>
  );
}

interface OpenAccountProps {
  readonly account: Account;
  readonly status: ConnectionStatus;
  /** Nothing for one whose token somebody has entered in the keychain. */
  readonly onSignIn: (() => void) | undefined;
  readonly onClose: () => void;
}

function OpenAccount({ account, status, onSignIn, onClose }: OpenAccountProps) {
  const { id, team, person, credential, readsDirect } = account;
  const change = useChangeAccount();
  return (
    <ConnectionDialog
      title={team}
      detail={person}
      status={status}
      actions={
        status.state._tag === "Broken" && onSignIn !== undefined && <Button onClick={onSignIn}>Sign in again</Button>
      }
      onClose={onClose}
    >
      <SwitchField
        {...DIRECT}
        checked={change.isPending ? change.variables.readsDirect : readsDirect}
        onChange={(next) => {
          change.mutate({ id, readsDirect: next }, { failed: "Couldn't change this" });
        }}
      />
      <AccountZones credential={credential} page={ACCOUNTS} row={id} />
    </ConnectionDialog>
  );
}

/** Adds one, as soon as the plugin has said how to sign in there. */
export function AddAccount({ onClose }: { readonly onClose: () => void }) {
  const service = useConnections().services.find(({ id }) => id === SERVICE);
  const { data: workspaces } = useWorkspaces();
  return service === undefined || workspaces === undefined ? null : (
    <AccountDialog service={service} workspaces={workspaces} onClose={onClose} />
  );
}

/** The manifest of an app that has a bot of Loft already; nothing while Loft has no address for it. */
const manifestOf = ({ way, address }: Workspace) =>
  way === "socket"
    ? manifestFor({ way }, wayBackHere())
    : address === null
      ? undefined
      : manifestFor({ way, address }, wayBackHere());

interface AccountDialogProps {
  readonly service: Service;
  /** Where a bot of Loft is: its app is the one for this too. */
  readonly workspaces: ReadonlyArray<Workspace>;
  readonly onClose: () => void;
}

function AccountDialog({ service, workspaces, onClose }: AccountDialogProps) {
  const add = useAddAccount();
  const accounts = useAccounts().data ?? [];
  const [readsDirect, setReadsDirect] = useState(false);
  const signIn = useSignInField({
    service,
    settings: ACCOUNTS,
    whyNot: ({ ref }) => (accounts.some(({ credential }) => credential === ref) ? "Already in use" : undefined),
    action: "Add",
  });
  const own = personManifestFor(wayBackHere());
  return (
    <FormDialog
      title={AS_YOU}
      description="Agents can read what you see in Slack, and send messages as you after you approve them."
      action={signIn.action}
      onClose={onClose}
      onSubmit={(form) => signIn.save(form, ({ credential }) => add.run({ credential, readsDirect }))}
    >
      <FieldGroup
        label="Slack app"
        hint={
          workspaces.length === 0
            ? "Slack asks for the workspace. Everything else is filled in. Install the app there and come back with your token."
            : "If Loft already has a bot there, use the same app: replace its manifest with this one, install it again and come back with your token."
        }
      >
        <div className="flex flex-wrap items-center gap-2">
          {workspaces.map((workspace) => {
            const manifest = manifestOf(workspace);
            return (
              manifest !== undefined && (
                <CopyButton
                  key={workspace.id}
                  text={JsonText.of(manifest)}
                  label={`Copy the manifest for ${workspace.name}`}
                  words={`Copy the manifest for ${workspace.name}`}
                  size="default"
                  variant="outline"
                />
              )
            );
          })}
          <Button
            variant="outline"
            render={
              <a href={newAppAt(own)} target="_blank" rel="noopener noreferrer" aria-label="Create the app in Slack" />
            }
          >
            <ExternalLinkIcon />
            {workspaces.length === 0 ? "Create it in Slack" : "Another workspace"}
          </Button>
        </div>
      </FieldGroup>
      {signIn.field}
      <SwitchField {...DIRECT} checked={readsDirect} onChange={setReadsDirect} />
    </FormDialog>
  );
}
