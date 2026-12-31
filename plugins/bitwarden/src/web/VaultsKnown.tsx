import { zonesInRow } from "@loft/domain/Zones";
import { useZones } from "@loft/plugin/client/known";
import type { ConnectionsKnownProps } from "@loft/plugin/web/Connections";
import * as Plural from "@loft/utils/Plural";

import type { Vault } from "../Vault.ts";
import { MARK } from "./mark.ts";
import { useVaults, useVaultStatuses } from "./queries.ts";

const minute = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

export const standing = ({ isOpen, until, isChosen, logins }: Vault): string =>
  [
    isOpen ? (until === null ? "Unlocked until you lock it" : `Unlocked until ${minute.format(until)}`) : "Locked",
    ...(!isChosen
      ? ["Choose what Loft can see"]
      : // One that was not opened yet has told of none.
        isOpen || logins > 0
        ? [Plural.count(logins, "entry", "entries")]
        : []),
  ].join(" · ");

const OFFERED = [{ key: "vault", title: "Bitwarden", icon: MARK }];

export function VaultsKnown({ children }: ConnectionsKnownProps) {
  const zones = useZones();
  const statusOf = useVaultStatuses();
  return children({
    connected: useVaults().data?.map((vault) => ({
      key: vault.id,
      title: "Bitwarden",
      detail: [vault.name, ...zonesInRow(vault.zones, zones), standing(vault)].join(" · "),
      inZones: vault.zones,
      state: statusOf(vault.id)?.state,
      words: `${vault.email} ${vault.address}`,
    })),
    offered: OFFERED,
  });
}
