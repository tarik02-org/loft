import type { Connection, Service } from "@loft/domain/Connection";
import { NOTHING_KNOWN, signInAgain } from "@loft/domain/ConnectionStatus";
import type { ConnectionStatus } from "@loft/domain/ConnectionStatus";
import { settingsParts } from "@loft/domain/SettingsPart";
import { useConnections } from "@loft/plugin/client/known";
import type { ConnectionsKnownProps } from "@loft/plugin/web/Connections";
import { useZonesOf } from "@loft/plugin/kit/ZonesField";

import { useAccountStatuses, useOverview } from "../client/coding.ts";
import { accountsOf } from "../contract/Forge.ts";
import type { Account, Forge, ForgeKind } from "../contract/Forge.ts";
import { markOf } from "./marks.ts";

export const TITLE = "Accounts";

/** Whether a sign-in is of one page for several hosts, and not of a host. */
export const opensSeveral = ({ method: id }: Connection, service: Service | undefined): boolean => {
  const method = service?.methods.find((one) => one.id === id);
  return method?._tag === "OAuth" && method.address !== null;
};

/** Those that hosts can be signed in to with, and who is not an account yet, or may be on more hosts. */
export function useFreeConnections() {
  const { connections, services } = useConnections();
  const { accounts, forges } = useOverview();
  return forges.map((forge) => {
    const service = services.find(({ id }) => id === forge.service);
    return {
      forge,
      service,
      free: connections.filter(
        (one) =>
          one.service === forge.service &&
          (opensSeveral(one, service) || !accounts.some(({ credential }) => credential === one.ref)),
      ),
    };
  });
}

export const ACCOUNTS = settingsParts({
  sites: {
    title: "Available sites",
    description: "Sites you can reach with an existing sign-in, but haven't added yet.",
  },
});

/**
 * Whose it is, where, unless that is where everybody has theirs, and for what, if that may be several things:
 * `octo-mira`, `mira · gitlab.example.com`, `ann · acme.atlassian.net · Jira, Confluence`.
 */
export const whose = ({ person, address, opens }: Account, forge: Forge | undefined): string =>
  [
    person.login,
    ...(address === forge?.address ? [] : [new URL(address).host]),
    ...(opens.length === 0 ? [] : [opens.join(", ")]),
  ].join(" · ");

export const calledOf = (kind: ForgeKind, forge: Forge | undefined): string =>
  forge === undefined ? kind : accountsOf(forge);

/** The keychain knows first that a sign-in is over. */
export function useStatusOf() {
  const { connections } = useConnections();
  const statusOf = useAccountStatuses();
  return ({ id, credential }: Account): ConnectionStatus => {
    const status = statusOf(id) ?? NOTHING_KNOWN;
    const problem = connections.find(({ ref }) => ref === credential)?.problem ?? null;
    return problem === null ? status : { ...status, state: signInAgain(problem) };
  };
}

export function AccountsKnown({ children }: ConnectionsKnownProps) {
  const { accounts, forges, forgeOf, isPending } = useOverview();
  const zonesOf = useZonesOf();
  const statusOf = useStatusOf();
  return children({
    connected: isPending
      ? undefined
      : accounts.map((account) => ({
          key: account.id,
          title: calledOf(account.kind, forgeOf(account.kind)),
          icon: markOf(account.kind),
          detail: [whose(account, forgeOf(account.kind)), ...zonesOf(account.credential)].join(" · "),
          inZones: account.credential,
          state: statusOf(account).state,
          words: `${account.kind}/${account.name}`,
        })),
    offered: forges.map((forge) => ({ key: forge.kind, title: accountsOf(forge), icon: markOf(forge.kind) })),
  });
}
