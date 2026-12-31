import { NO_CONNECTIONS, useConnections } from "@loft/client/queries/connections";
import { useSecrets } from "@loft/client/queries/credentials";
import { useEnvironments, useProjects, useZones } from "@loft/client/queries/lists";
import { plainRef } from "@loft/domain/Credential";
import { byId } from "@loft/domain/projectTree";
import { siteName } from "@loft/domain/siteWords";
import { isBroken } from "@loft/domain/Secret";
import type { Secret } from "@loft/domain/Secret";
import { useView } from "@loft/plugin/client/view";
import type { SettingsThingsProps } from "@loft/plugin/web/SettingsPage";
import { ShownThing } from "@loft/ui/ShownThing";
import { Things } from "@loft/ui/Things";
import { Button } from "@loft/ui/button";
import { DialogPresence } from "@loft/ui/dialogs";
import { Problem, State } from "@loft/ui/notes";
import { useIsSearched } from "@loft/ui/settingsSearch";
import { useNow } from "@loft/ui/useNow";
import { AppWindowIcon, KeyRoundIcon, LogInIcon } from "lucide-react";
import { useContext, useDeferredValue, useState } from "react";

import type { OwnPage } from "#/components/frame/page.ts";
import { KeychainDialog, appOf, secretTitle } from "#/components/settings/keychain/KeychainDialog.tsx";
import type { Asking } from "#/components/settings/keychain/KeychainDialog.tsx";
import { SECRET_ICONS, SecretDialog, summaryOf } from "#/components/settings/keychain/SecretDialog.tsx";
import { KeychainFilter } from "#/components/settings/keychain/KeychainFilter.tsx";
import { useSecretActions } from "#/components/settings/keychain/useSecretActions.ts";
import { ServerKeyTrouble } from "#/components/settings/keychain/ServerKeyTrouble.tsx";
import {
  IN_NO_ZONE,
  SECRET_KIND,
  SecretFilter,
  TROUBLES,
  belowApps,
  keepersOf,
  shownSecrets,
} from "@loft/client/settings/secrets";

/** Shows one whole. It may change meanwhile, or go. */
interface Look {
  readonly _tag: "Look";
  readonly id: string;
}

const NO_FILTER: SecretFilter = { words: "", kind: "", zone: "", use: "", state: "", keptIn: "", project: "" };

/** The one that matters most says how it is. */
function Trouble({ secret: { troubles } }: { readonly secret: Secret }) {
  const worst = troubles.find(isBroken) ?? troubles[0];
  return worst !== undefined && <State tone={isBroken(worst) ? "bad" : "warning"}>{TROUBLES[worst.kind]}</State>;
}

/** All that is secret here: what it is for, what uses it, when that was, and what is wrong with it. */
function Keychain() {
  const zones = useZones();
  const environments = useEnvironments();
  const signIns = useConnections();
  const { connections, apps } = signIns.data ?? NO_CONNECTIONS;
  const { data, error } = useSecrets();
  const [kept, setFilter] = useView("settings/keychain", SecretFilter, NO_FILTER);
  // One that is gone would hide all, and with a single zone there is nothing to choose.
  const hasZone = zones.length > 1 && (kept.zone === IN_NO_ZONE || zones.some(({ id }) => id === kept.zone));
  const { id: cameFor } = useContext(ShownThing);
  const now = useNow();
  const projects = byId(useProjects());
  const [asking, setAsking] = useState<Asking | Look>();
  const { actionsOf, signInAgain } = useSecretActions(setAsking);
  const all = data?.secrets ?? [];
  const keepers = keepersOf(all);
  const isKeeper = keepers.some(({ name, folders }) => [name, ...folders.map((one) => one.name)].includes(kept.keptIn));
  const project = all.some(({ projectId }) => projectId === kept.project) ? kept.project : "";
  const filter = { ...kept, zone: hasZone ? kept.zone : ("" as const), keptIn: isKeeper ? kept.keptIn : "", project };
  const words = useDeferredValue(filter.words.trim());
  const isSearched = useIsSearched();

  const titleOf = (secret: Secret) => secretTitle(secret, connections);
  const listed = shownSecrets(all, isSearched ? NO_FILTER : { ...filter, words }, titleOf);
  // One that somebody came for is shown whatever they have looked for before.
  const shown = [...all.filter((secret) => secret.id === cameFor && !listed.includes(secret)), ...listed];
  const { inOrder, within } = belowApps(shown);
  /** One that is looked at is shown as it is now, and not when it is gone. */
  const looked = asking?._tag === "Look" ? all.find(({ id }) => id === asking.id) : undefined;
  const close = () => {
    setAsking(undefined);
  };

  return (
    <>
      <Problem error={error} />
      <Problem error={signIns.error} />
      <ServerKeyTrouble />
      <Things
        id={null}
        title="Keychain"
        description="All credentials in Loft, with what uses them and when."
        learnMore={
          <>
            <p>
              Values are encrypted. Only you can show or copy a password or token, after you confirm that it&apos;s you.
            </p>
            <p>Private keys and sign-ins to services never leave the server.</p>
            <p>Agents see only names and descriptions, and only those of their zone and their project.</p>
          </>
        }
        ways={[
          {
            label: "Token, login or key…",
            icon: KeyRoundIcon,
            onSelect: () => {
              setAsking({ _tag: "New" });
            },
          },
          {
            label: "Sign in to a service…",
            icon: LogInIcon,
            onSelect: () => {
              setAsking({ _tag: "Connect" });
            },
          },
          {
            label: "OAuth app…",
            icon: AppWindowIcon,
            onSelect: () => {
              setAsking({ _tag: "NewApp" });
            },
          },
        ]}
        filter={
          <KeychainFilter
            filter={filter}
            secrets={all}
            keepers={keepers}
            onChange={(change) => {
              setFilter({ ...filter, ...change });
            }}
          />
        }
        empty={data === undefined ? null : all.length === 0 ? "No credentials yet." : "No results"}
        things={inOrder}
        isWithin={({ ref }) => ref !== null && within.has(ref)}
        keyOf={({ id }) => id}
        nameOf={titleOf}
        iconOf={({ kind }) => SECRET_ICONS[kind]}
        detail={(secret) =>
          [
            ...([secret.name, plainRef(secret.name)].includes(titleOf(secret)) ? [] : [secret.name]),
            ...(secret.login === undefined
              ? []
              : [secret.login.username ?? "", ...secret.login.sites.map((site) => siteName(site, environments))]),
            secret.description,
          ]
            .filter(Boolean)
            .join(" · ")
        }
        state={(secret) => <Trouble secret={secret} />}
        control={(secret) => {
          const again = secret.troubles.some(isBroken) ? signInAgain(secret) : undefined;
          return (
            again !== undefined && (
              <Button size="xs" variant="outline" onClick={again.onSelect}>
                {again.label}
              </Button>
            )
          );
        }}
        entries={actionsOf}
        wordsOf={(secret) => `${summaryOf(secret, now, projects)} ${secret.users.map(({ name }) => name).join(" ")}`}
        more={(secret) => <p className="pt-0.5 text-xs text-faint-foreground">{summaryOf(secret, now, projects)}</p>}
        onOpen={(secret) => {
          setAsking({ _tag: "Look", id: secret.id });
        }}
        isLasting={(secret) =>
          secret.keptIn !== undefined || (secret.ref === null && appOf(secret, apps) === undefined)
        }
        removal={(secret, onClose) => <KeychainDialog asking={{ _tag: "Delete", secret }} onClose={onClose} />}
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

function SecretsFound({ children }: SettingsThingsProps) {
  const { connections } = useConnections().data ?? NO_CONNECTIONS;
  const { data } = useSecrets();
  return children(
    (data?.secrets ?? []).map((secret) => ({
      key: secret.id,
      title: secretTitle(secret, connections),
      words: `${secret.name} ${secret.description} ${SECRET_KIND[secret.kind]}`,
    })),
  );
}

export const keychainPage: OwnPage = {
  name: "keychain",
  title: "Keychain",
  icon: KeyRoundIcon,
  words: "secrets credentials tokens passwords logins ssh keys oauth sign-in api key vault",
  Things: SecretsFound,
  body: Keychain,
};
