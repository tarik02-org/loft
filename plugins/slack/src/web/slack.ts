import { asking } from "@loft/plugin/client/ask";
import { useStatuses } from "@loft/plugin/client/connectionStatus";
import { usePluginChange } from "@loft/plugin/client/change";
import { makePluginContext } from "@loft/plugin/client/shared";
import { useQuery } from "@tanstack/react-query";

import type { AccountId, AddAccount, ChangeAccount } from "../Account.ts";
import { PLUGIN } from "../Workspace.ts";
import type { SaveWorkspace, WorkspaceId } from "../Workspace.ts";
import type { Client } from "../client/client.ts";
import { TOPICS } from "../topics.ts";

/** How all components here ask the plugin's half in the server. */
export const { within, useShared: useSlack } = makePluginContext<Client["Service"]>();

/** Nothing until they are known. */
export function useWorkspaces() {
  const client = useSlack();
  return useQuery({
    queryKey: [PLUGIN, TOPICS.workspaces],
    queryFn: asking(() => client.workspaces()),
    staleTime: Infinity,
  });
}

/** An address for a workspace that is still to be added: the same one for as long as its form is open. */
export function useDraft() {
  const client = useSlack();
  return useQuery({
    queryKey: [PLUGIN, "draft"],
    queryFn: asking(() => client.draft()),
    staleTime: Infinity,
    gcTime: 0,
  });
}

export function useSaveWorkspace() {
  const client = useSlack();
  return usePluginChange(PLUGIN, (wanted: SaveWorkspace) => client.save(wanted));
}

export function useRemoveWorkspace() {
  const client = useSlack();
  return usePluginChange(PLUGIN, (id: WorkspaceId) => client.remove({ id }));
}

/** The person in workspaces of Slack; nothing until they are known. */
export function useAccounts() {
  const client = useSlack();
  return useQuery({
    queryKey: [PLUGIN, TOPICS.accounts],
    queryFn: asking(() => client.accounts()),
    staleTime: Infinity,
  });
}

/** How each does, by its ID. */
export function useAccountStatuses() {
  const client = useSlack();
  return useStatuses(PLUGIN, () => client.statuses());
}

/** What channels are called, for links to them. Whoever draws one asks for all of them, once. */
export function useChannels() {
  const client = useSlack();
  return useQuery({ queryKey: [PLUGIN, "channels"], queryFn: asking(() => client.channels()), staleTime: Infinity })
    .data;
}

export function useAddAccount() {
  const client = useSlack();
  return usePluginChange(PLUGIN, (wanted: AddAccount) => client.addAccount(wanted));
}

export function useChangeAccount() {
  const client = useSlack();
  return usePluginChange(PLUGIN, (wanted: ChangeAccount) => client.changeAccount(wanted));
}

export function useRemoveAccount() {
  const client = useSlack();
  return usePluginChange(PLUGIN, (id: AccountId) => client.removeAccount({ id }));
}
