import type { Connection, Service } from "@loft/domain/Connection";
import type { ConnectionStatus } from "@loft/domain/ConnectionStatus";
import type { CredentialRef } from "@loft/domain/Credential";
import { SHOWN_HERE } from "@loft/plugin/client/change";
import { notDone } from "@loft/plugin/client/NotDone";
import { useConnections, useEquipment, useSignedIn } from "@loft/plugin/client/known";
import { useSignInField } from "@loft/plugin/kit/CredentialField";
import { useSignInAgain } from "@loft/plugin/kit/SignIn";
import { ConnectedThings } from "@loft/plugin/kit/ConnectedThings";
import { useTurnedOff } from "@loft/plugin/kit/TurnedOff";
import { Level } from "@loft/plugin/kit/Level";
import { AccountZones } from "@loft/plugin/kit/AccountZones";
import { useIsUsableHere } from "@loft/plugin/kit/usableHere";
import { useZonesOf } from "@loft/plugin/kit/ZonesField";
import { ConnectionDialog, ConnectionMark } from "@loft/ui/ConnectionStatus";
import { Button } from "@loft/ui/button";
import { DialogPresence, FormDialog } from "@loft/ui/dialogs";
import { Chips, SwitchField } from "@loft/ui/fields";
import { SettingsRow, SettingsSection } from "@loft/ui/settingsLayout";
import { useNow } from "@loft/ui/useNow";
import { wakeTime } from "@loft/utils/wallClock";
import * as Effect from "effect/Effect";
import { LogInIcon, PlusIcon } from "lucide-react";
import { useState } from "react";

import {
  SETTINGS,
  useAddAccount,
  useAddAccounts,
  useLookAt,
  useOverview,
  usePullUpdates,
  useRemoveAccount,
  useSites,
} from "../client/coding.ts";
import { accountName, accountsOf } from "../contract/Forge.ts";
import type { Account, Forge, HostSite, PullUpdates } from "../contract/Forge.ts";
import { markOf } from "./marks.ts";
import { TITLE, ACCOUNTS, opensSeveral, useFreeConnections, whose, calledOf, useStatusOf } from "./AccountsKnown.tsx";

/** Whom Loft is on code hosts and issue trackers. */
export function Accounts() {
  const { forgeOf, accounts, sites: all, isPending } = useOverview();
  const isUsableHere = useIsUsableHere();
  const sites = all.filter(({ credential }) => isUsableHere(credential));
  const signedIn = useSignedIn();
  const { connections } = useConnections();
  const { whereElse } = useEquipment();
  const zonesOf = useZonesOf();
  const statusOf = useStatusOf();
  const { isOff, entry } = useTurnedOff(SETTINGS);
  const add = useAddAccount();
  const remove = useRemoveAccount();
  const { signInAgain: again, dialog } = useSignInAgain(SETTINGS);
  const [isSeen, setIsSeen] = useState(false);
  // The browser is back from the page of a host, to go on where it left.
  const fresh = useFreeConnections()
    .flatMap(({ free }) => free)
    .find(({ ref }) => signedIn?.end === "done" && ref === signedIn.connection);
  return (
    <>
      <ConnectedThings
        title={TITLE}
        one="account"
        things={isPending ? undefined : accounts}
        error={add.error}
        keyOf={({ id }) => id}
        iconOf={({ kind }) => markOf(kind)}
        nameOf={({ kind }) => calledOf(kind, forgeOf(kind))}
        detail={(account) =>
          [
            whose(account, forgeOf(account.kind)),
            forgeOf(account.kind) === undefined ? "Its plugin isn't running" : undefined,
            ...zonesOf(account.credential),
            whereElse(SETTINGS, account.id),
          ]
            .filter((part) => part !== undefined)
            .join(" · ")
        }
        state={(account) => (
          <>
            <ConnectionMark state={statusOf(account).state} />
            {!isOff(account.id) && <Level page={SETTINGS} row={account.id} />}
          </>
        )}
        opens={() => "look"}
        dialog={(account, onClose) =>
          account === undefined ? (
            <></>
          ) : (
            <OpenAccount
              account={account}
              title={calledOf(account.kind, forgeOf(account.kind))}
              status={statusOf(account)}
              onSignIn={again(account.credential, onClose)}
              onClose={onClose}
            />
          )
        }
        entries={({ id, credential, kind }) => {
          const onSelect = again(credential);
          const more = forgeOf(kind)?.more;
          const scopes = connections.find(({ ref }) => ref === credential)?.scopes;
          const isLacking = scopes !== undefined && more?.scopes.some((scope) => !scopes.includes(scope)) === true;
          const onMore = isLacking ? again(credential, undefined, more) : undefined;
          return [
            onMore !== undefined && { label: `Add ${more?.name}…`, icon: PlusIcon, onSelect: onMore },
            onSelect !== undefined && { label: "Sign in again…", icon: LogInIcon, onSelect },
            entry(id),
          ];
        }}
        wordsOf={({ kind, name, credential }) => `${kind}/${name} ${credential}`}
        calledInFull={accountName}
        warning={() => "Threads lose their links to pull requests and issues there. The credential stays."}
        onRemove={({ id }) => remove.run({ id })}
      />
      {sites.length > 0 && (
        <SettingsSection {...ACCOUNTS.sites}>
          {sites.map(({ kind, credential, address, name }) => (
            <SettingsRow
              key={`${credential} ${address}`}
              id={null}
              title={name}
              description={`${new URL(address).host} · ${credential}`}
              control={
                <Button
                  size="xs"
                  variant="outline"
                  disabled={add.isPending}
                  aria-label={`Add ${name}`}
                  onClick={() => {
                    add.mutate({ kind, address, credential }, { failed: SHOWN_HERE });
                  }}
                >
                  Add
                </Button>
              }
            />
          ))}
        </SettingsSection>
      )}
      <DialogPresence>
        {dialog ??
          (fresh !== undefined && !isSeen ? (
            <AccountDialog
              connection={fresh.ref}
              onClose={() => {
                setIsSeen(true);
              }}
            />
          ) : undefined)}
      </DialogPresence>
    </>
  );
}

const EVENT_STREAMS = "Event Streams";

function howUpdated({ watching, streams, retryAt, name = EVENT_STREAMS }: PullUpdates, now: number): string {
  if (watching === 0) {
    return "Not watching any pull requests";
  }
  if (streams === watching) {
    return `${name} + polling`;
  }
  if (streams > 0) {
    return `${name} (${streams} of ${watching}) + polling`;
  }
  if (name !== EVENT_STREAMS) {
    return "Polling";
  }
  return retryAt !== undefined && retryAt > now
    ? `Polling · Event Streams unavailable · retry at ${wakeTime(retryAt, now).replaceAll(" ", "\u00a0")}`
    : "Polling · Reconnecting to Event Streams";
}

interface OpenAccountProps {
  readonly account: Account;
  readonly title: string;
  readonly status: ConnectionStatus;
  /** Nothing for one whose token somebody has entered in the keychain. */
  readonly onSignIn: (() => void) | undefined;
  readonly onClose: () => void;
}

function OpenAccount({ account, title, status, onSignIn, onClose }: OpenAccountProps) {
  useLookAt(account.id);
  const { updates, retry } = usePullUpdates(account.id);
  const now = useNow();
  const facts = [...status.facts];
  if (updates !== undefined && updates !== null) {
    facts.push({ name: "PR updates", value: { _tag: "Text", text: howUpdated(updates, now), since: null } });
  }

  return (
    <ConnectionDialog
      title={title}
      detail={`${accountName(account)} · ${account.credential}`}
      status={{ state: status.state, facts }}
      actions={
        status.state._tag === "Broken"
          ? onSignIn !== undefined && <Button onClick={onSignIn}>Sign in again</Button>
          : status.state._tag === "Well" &&
            updates?.canRetry === true && (
              <Button
                isBusy={retry.isPending}
                onClick={() => {
                  retry.mutate(undefined, { failed: "Couldn't retry Event Streams" });
                }}
              >
                Retry now
              </Button>
            )
      }
      onClose={onClose}
    >
      <AccountZones credential={account.credential} page={SETTINGS} row={account.id} />
    </ConnectionDialog>
  );
}

interface AddAccountProps {
  readonly which: string;
  readonly onClose: () => void;
}

/** On the kind of host that `which` says. */
export function AddAccount({ which, onClose }: AddAccountProps) {
  const host = useFreeConnections().find(({ forge }) => forge.kind === which);
  return host === undefined ? null : <HostDialog {...host} connection={undefined} onClose={onClose} />;
}

interface AccountDialogProps {
  readonly connection: CredentialRef;
  readonly onClose: () => void;
}

/** On the host that somebody has just signed in to. */
function AccountDialog({ connection, onClose }: AccountDialogProps) {
  const host = useFreeConnections().find(({ free }) => free.some(({ ref }) => ref === connection));
  return host === undefined ? null : <HostDialog {...host} connection={connection} onClose={onClose} />;
}

interface HostDialogProps {
  readonly forge: Forge;
  readonly service: Service | undefined;
  readonly free: ReadonlyArray<Connection>;
  readonly connection: CredentialRef | undefined;
  readonly onClose: () => void;
}

function HostDialog({ service, ...props }: HostDialogProps) {
  return service === undefined ? (
    <FormDialog title="New account" action="Close" onClose={props.onClose} onSubmit={() => Effect.void}>
      <p className="text-muted-foreground">
        The plugin of {accountsOf(props.forge)} does not say how to sign in there.
      </p>
    </FormDialog>
  ) : (
    <NewAccount service={service} {...props} />
  );
}

function NewAccount({ forge, service, free, connection, onClose }: HostDialogProps & { readonly service: Service }) {
  const add = useAddAccount();
  const addAll = useAddAccounts();
  const { more } = forge;
  const [wantsMore, setWantsMore] = useState(false);
  const signIn = useSignInField({
    service,
    settings: SETTINGS,
    whyNot: ({ ref }) => (free.some((one) => one.ref === ref) ? undefined : "Already added as an account"),
    before: free.some(({ ref }) => ref === connection) ? connection : undefined,
    asksMore: (one) => opensSeveral(one, service),
    wants: wantsMore ? more : undefined,
    action: "Add",
  });
  const { known } = signIn;
  const several = known !== undefined && opensSeveral(known, service) ? known.ref : undefined;
  const { accounts } = useOverview();
  const sites = useSites(forge.kind, several);
  const isNew = ({ address }: HostSite) =>
    !accounts.some((account) => account.credential === several && account.address === address);
  /** Those that are wanted of whom; all that are new until somebody says otherwise. */
  const [picked, setPicked] = useState<{ readonly of: string; readonly addresses: ReadonlyArray<string> }>();
  const fresh = (sites.data ?? []).filter(isNew);
  const wanted = picked !== undefined && picked.of === several ? picked.addresses : fresh.map(({ address }) => address);
  return (
    <FormDialog
      title="New account"
      description={`Loft reads and writes on ${accountsOf(forge)} as the account you sign in with.`}
      action={signIn.action}
      onClose={onClose}
      onSubmit={(form) => {
        if (several !== undefined) {
          if (wanted.length === 0) {
            return notDone("Choose a site first");
          }
          return Effect.asVoid(addAll.run({ kind: forge.kind, credential: several, addresses: wanted }));
        }
        return signIn.save(form, (signedIn) => add.run({ kind: forge.kind, ...signedIn }));
      }}
    >
      {signIn.field}
      {more !== undefined && several === undefined && !signIn.isEntered && (
        <SwitchField
          label={`${more.name} too`}
          hint={wantsMore ? more.hint : undefined}
          checked={wantsMore}
          onChange={setWantsMore}
        />
      )}
      {several !== undefined &&
        (sites.error !== null ? (
          <p className="text-error-foreground">{sites.error.message}</p>
        ) : sites.data === undefined ? (
          <p className="text-muted-foreground">Loading sites…</p>
        ) : fresh.length === 0 ? (
          <p className="text-muted-foreground">
            All its sites are already added. Sign in again to give Loft access to others.
          </p>
        ) : (
          <Chips
            label="Sites"
            hint="Each one becomes an account."
            options={fresh.map(({ address, name }) => ({ id: address, name: `${name} (${new URL(address).host})` }))}
            selected={wanted}
            onChange={(addresses) => {
              setPicked({ of: several, addresses });
            }}
          />
        ))}
    </FormDialog>
  );
}
