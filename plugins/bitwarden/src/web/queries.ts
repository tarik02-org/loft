import { asking } from "@loft/plugin/client/ask";
import { usePluginChange } from "@loft/plugin/client/change";
import { useStatuses } from "@loft/plugin/client/connectionStatus";
import { makePluginContext } from "@loft/plugin/client/shared";
import { useQuery } from "@tanstack/react-query";
import type * as Effect from "effect/Effect";

import type { Client } from "../client/client.ts";
import { TOPICS } from "../topics.ts";
import { PLUGIN } from "../Vault.ts";
import type { AddVault, ChangeVault, Lasting, VaultId } from "../Vault.ts";

type Known = Client["Service"];
export const { within, useShared: useClient } = makePluginContext<Known>();

export function useVaults() {
  const client = useClient();
  return useQuery({ queryKey: [PLUGIN, TOPICS.vaults], queryFn: asking(() => client.vaults()) });
}
/** How each does, by its ID. */
export function useVaultStatuses() {
  const client = useClient();
  return useStatuses(PLUGIN, () => client.statuses());
}
/** The folders and collections of one that is open. */
export function useParts(id: VaultId) {
  const client = useClient();
  return useQuery({
    queryKey: [PLUGIN, "parts", id],
    queryFn: asking(() => client.parts({ id })),
    retry: false,
    gcTime: 0,
  });
}

function useChange<Input, A>(change: (client: Known, input: Input) => Effect.Effect<A, Error>) {
  const client = useClient();
  return usePluginChange(PLUGIN, (input: Input) => change(client, input));
}
export const useAdd = () => useChange((client, wanted: AddVault) => client.add(wanted));
export const useChangeVault = () => useChange((client, wanted: ChangeVault) => client.change(wanted));
export const useUnlock = () =>
  useChange(
    (client, wanted: { readonly id: VaultId; readonly password: AddVault["password"]; readonly lasting: Lasting }) =>
      client.unlock(wanted),
  );
export const useLock = () => useChange((client, id: VaultId) => client.lock({ id }));
export const useSync = () => useChange((client, id: VaultId) => client.sync({ id }));
export const useRemove = () => useChange((client, id: VaultId) => client.remove({ id }));
