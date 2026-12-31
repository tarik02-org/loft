import { NOTHING_KNOWN, signInAgain } from "@loft/domain/ConnectionStatus";
import type { ConnectionStatus } from "@loft/domain/ConnectionStatus";
import { useConnections } from "@loft/plugin/client/known";
import { useTurnedOff } from "@loft/plugin/kit/TurnedOff";
import { useZonesOf } from "@loft/plugin/kit/ZonesField";
import type { ConnectionsKnownProps } from "@loft/plugin/web/Connections";

import { ACCOUNTS } from "../Account.ts";
import type { Account } from "../Account.ts";
import { PLUGIN } from "../Workspace.ts";
import { MARK } from "./mark.ts";
import { useAccounts, useAccountStatuses } from "./slack.ts";

export const AS_YOU = "Slack as you";

/** The keychain knows first that a sign-in is over. */
export function useStatusOf() {
  const { connections } = useConnections();
  const statusOf = useAccountStatuses();
  const { statusOf: orOff } = useTurnedOff(ACCOUNTS);
  return ({ id, credential }: Account): ConnectionStatus => {
    const { state, facts } = statusOf(id) ?? NOTHING_KNOWN;
    const problem = connections.find(({ ref }) => ref === credential)?.problem ?? null;
    return orOff(id, { state: problem === null ? state : signInAgain(problem), facts });
  };
}

const OFFERED = [{ key: "account", title: AS_YOU, icon: MARK }];

export function AccountsKnown({ children }: ConnectionsKnownProps) {
  const accounts = useAccounts().data;
  const zonesOf = useZonesOf();
  const statusOf = useStatusOf();
  return children({
    connected: accounts?.map((account) => ({
      key: account.id,
      title: AS_YOU,
      detail: [account.team, account.person, ...zonesOf(account.credential)].join(" · "),
      inZones: account.credential,
      state: statusOf(account).state,
      words: `${PLUGIN}/${account.name}`,
    })),
    offered: OFFERED,
  });
}
