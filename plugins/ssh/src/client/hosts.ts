import { asking } from "@loft/plugin/client/ask";
import { usePluginChange } from "@loft/plugin/client/change";
import { clientOf } from "@loft/plugin/client/OtherHalf";
import { makePluginContext } from "@loft/plugin/client/shared";
import type { TerminalId } from "@loft/domain/Terminal";
import { useQuery } from "@tanstack/react-query";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import type { Host, HostId, NewHost, SaveHost, Shell, ShownKey } from "../Host.ts";
import { SENT_AGAIN, SshRpcs } from "../SshRpcs.ts";
import { PLUGIN, TOPICS } from "../topics.ts";

export const makeClient = clientOf(SshRpcs, SENT_AGAIN);

/** What the plugin knows here, for whatever draws it. */
export class Client extends Context.Service<Client, Effect.Success<typeof makeClient>>()("ssh/Client") {}

const { within, useShared: useClient } = makePluginContext<Client["Service"]>();
export { useClient, within };

const NO_HOSTS: ReadonlyArray<Host> = [];
/** All of them, with why they are not known. */
export function useHostList() {
  const client = useClient();
  return useQuery({ queryKey: [PLUGIN, TOPICS.hosts], staleTime: Infinity, queryFn: asking(() => client.hosts()) });
}
export const useHosts = (): ReadonlyArray<Host> => useHostList().data ?? NO_HOSTS;
export const useHost = (id: HostId): Host | undefined => useHosts().find((host) => host.id === id);

export function useSaveHost() {
  const client = useClient();
  return usePluginChange([PLUGIN, TOPICS.hosts], ({ newId, ...host }: SaveHost & { readonly newId: string }) =>
    client.saveHost({ ...host, newId }),
  );
}
export function useAddHosts() {
  const client = useClient();
  return usePluginChange([PLUGIN, TOPICS.hosts], (hosts: ReadonlyArray<NewHost>) => client.addHosts({ hosts }));
}
export function useRemoveHost() {
  const client = useClient();
  return usePluginChange([PLUGIN, TOPICS.hosts], (id: HostId) => client.removeHost({ id }));
}
/** Reads a config of `ssh`, and keeps nothing of it. */
export function useReadConfig() {
  const client = useClient();
  return (text: string) => client.readConfig({ text });
}

/** The next key on the way to a host that a person has to look at; `null` once there is none. */
export function useUntrusted(id: HostId, isAnew: boolean) {
  const client = useClient();
  return useQuery({
    queryKey: [PLUGIN, "untrusted", id, isAnew],
    queryFn: asking(() => client.untrusted({ id, isAnew })),
    // Asked anew each time, but not while somebody compares it.
    gcTime: 0,
    staleTime: Infinity,
    retry: false,
  });
}
export function useTrust() {
  const client = useClient();
  return usePluginChange([PLUGIN], ({ hostId, key }: Pick<ShownKey, "hostId" | "key">) =>
    client.trust({ id: hostId, key }),
  );
}

/** `undefined` until it is known, and `null` where there is none. */
export function useShell(hostId: HostId, tab: string | null): Shell | null | undefined {
  const client = useClient();
  const { data } = useQuery({
    queryKey: [PLUGIN, TOPICS.shells],
    staleTime: Infinity,
    queryFn: asking(() => client.shells()),
  });
  return (
    data && (data.find((shell) => (tab === null ? shell.isPage && shell.hostId === hostId : shell.id === tab)) ?? null)
  );
}
export interface OpenShell {
  readonly id: HostId;
  readonly tab: string | null;
  readonly folder?: string;
  readonly instead: TerminalId | null;
}
export function useOpenShell() {
  const client = useClient();
  return usePluginChange([PLUGIN, TOPICS.shells], (wanted: OpenShell) =>
    Effect.as(client.openShell(wanted), null).pipe(
      // A person can do something about it, so it is no failure here.
      Effect.catchTag("HostUntrusted", ({ host }) => Effect.succeed({ untrusted: host })),
    ),
  );
}
/** Whether a host shows another key than before: that is one reason of why a shell has ended. */
export function useLookAgain() {
  const client = useClient();
  return usePluginChange([PLUGIN, "looked"], (id: HostId) =>
    // Where it does not answer, the shell says why.
    Effect.map(Effect.option(client.untrusted({ id, isAnew: true })), (found) => Option.getOrElse(found, () => null)),
  );
}
