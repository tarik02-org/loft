import type { ProjectId } from "@loft/domain/Project";
import { asking } from "@loft/plugin/client/ask";
import { usePluginChange } from "@loft/plugin/client/change";
import { clientOf } from "@loft/plugin/client/OtherHalf";
import { makePluginContext } from "@loft/plugin/client/shared";
import { skipToken, useQuery } from "@tanstack/react-query";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import type { OpenPortal, Portal, PortalId, PortsThere } from "../Portal.ts";
import { PortalRpcs, SENT_AGAIN } from "../PortalRpcs.ts";
import { PLUGIN, TOPICS } from "../topics.ts";

export const makeClient = clientOf(PortalRpcs, SENT_AGAIN);

/** What the plugin knows here, for whatever draws it. */
export class Client extends Context.Service<Client, Effect.Success<typeof makeClient>>()("portal/Client") {}

const { within, useShared: useClient } = makePluginContext<Client["Service"]>();
export { within };

/** Nothing until it is known; `null` where there is none. */
export function useDomain() {
  const client = useClient();
  return useQuery({ queryKey: [PLUGIN, TOPICS.domain], staleTime: Infinity, queryFn: asking(() => client.domain()) });
}

const NO_PORTALS: ReadonlyArray<Portal> = [];
/** All of them, with why they are not known. */
export function usePortalList() {
  const client = useClient();
  return useQuery({ queryKey: [PLUGIN, TOPICS.portals], staleTime: Infinity, queryFn: asking(() => client.portals()) });
}
export const usePortals = (): ReadonlyArray<Portal> => usePortalList().data ?? NO_PORTALS;

const NO_PORTS: ReadonlyArray<PortsThere> = [];
/** What listens in the environments of a project, as it was when somebody looked. */
export function useListening(projectId: ProjectId | null): ReadonlyArray<PortsThere> {
  const client = useClient();
  const { data = NO_PORTS } = useQuery({
    queryKey: [PLUGIN, "listening", projectId],
    queryFn: projectId === null ? skipToken : asking(() => client.listening({ projectId })),
  });
  return data;
}

/** The address that lets the person in, or why there is none. */
export function useWayIn({ label, path }: { readonly label: string; readonly path: string }) {
  const client = useClient();
  return useQuery({
    queryKey: [PLUGIN, "enter", label, path],
    queryFn: asking(() => client.enter({ label, path })),
    // A word is good once, so one from before is good for nothing.
    gcTime: 0,
    staleTime: Infinity,
    retry: false,
  });
}

export function useSetDomain() {
  const client = useClient();
  return usePluginChange(PLUGIN, (domain: string | null) => client.setDomain({ domain }));
}
export function useCheckDomain() {
  const client = useClient();
  return usePluginChange([PLUGIN, TOPICS.domain], () => client.checkDomain());
}
export function useOpenPortal() {
  const client = useClient();
  return usePluginChange([PLUGIN, TOPICS.portals], (wanted: OpenPortal) => client.openPortal(wanted));
}
export function useClosePortal() {
  const client = useClient();
  return usePluginChange([PLUGIN, TOPICS.portals], (id: PortalId) => client.closePortal({ id }));
}
