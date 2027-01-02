import { PluginId } from "@loft/domain/Plugin";
import type { ThreadId } from "@loft/domain/Thread";
import { clientOf, followed } from "@loft/plugin/client/OtherHalf";
import { asking } from "@loft/plugin/client/ask";
import { usePluginChange } from "@loft/plugin/client/change";
import { useLook, useStatuses } from "@loft/plugin/client/connectionStatus";
import { makePluginContext } from "@loft/plugin/client/shared";
import { makeWanted } from "@loft/plugin/client/wanted";
import { useQuery } from "@tanstack/react-query";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import { useState } from "react";
import { createStore, useStore } from "zustand";

import { CodingRpcs } from "../CodingRpcs.ts";
import type { SignedIn } from "../CodingRpcs.ts";
import type { Link } from "../Link.ts";
import type { AccountId, ForgeKind, ItemRef, ShownForge } from "../contract/Forge.ts";
import { TOPICS } from "../topics.ts";

/** How long somebody has paused before a host is asked for what they write. */
export const SEARCH_PAUSE_MILLISECONDS = 250;

/** All that is kept, to be read again after a change. What follows one of `TOPICS` has its name behind it. */
export const ALL = "coding";
/** Apart from that, or each change would have hosts searched again. */
export const FOUND = "coding/found";
/** Files as they are with a commit, which no change makes others. */
export const WHOLE = "coding/whole";
/** The page of the settings that has its accounts. */
export const SETTINGS = PluginId.make(ALL);
export const told = { staleTime: Infinity } as const;

const SECOND = 1000;
/** How often to look again while checks run, and otherwise. */
export const SOON = 15 * SECOND;
export const LATER = 60 * SECOND;
/** How long settings are taken for what they were. */
export const SETTLED = 60 * LATER;

const NO_HOSTS: ReadonlyArray<ShownForge> = [];
const NOBODY: SignedIn = { accounts: [], sites: [] };
const NO_LINKS: ReadonlyArray<Link> = [];

/** Asks the server, and follows which kinds of hosts there are, for as long as the app is open. */
export const makeCoding = Effect.fn("makeCoding")(function* () {
  const client = yield* clientOf(CodingRpcs);
  const hosts = createStore(() => NO_HOSTS);
  yield* followed(client.hosts(), (next) => {
    hosts.setState(next, true);
  });

  return {
    client,
    /** Pull requests whose changes somebody has pressed a link to, by their IDs. */
    wantedChanges: makeWanted<string, object>(),
    /** The line of a file that somebody is to be led to, by the file. */
    wantedLines: makeWanted<string, { readonly line: number }>(),
    hosts,
  };
});

/** What the plugin knows here, for whatever draws it. */
export class Client extends Context.Service<Client, Effect.Success<ReturnType<typeof makeCoding>>>()("coding/Client") {}
export type Coding = Effect.Success<ReturnType<typeof makeCoding>>;

export const { within, useShared: useCoding } = makePluginContext<Coding>();

/** How each account does. */
export function useAccountStatuses() {
  const { client } = useCoding();
  return useStatuses(ALL, () => client.statuses());
}

export function useLookAt(id: AccountId) {
  const { client } = useCoding();
  useLook(ALL, id, () => client.look({ id }));
}

export function usePullUpdates(id: AccountId) {
  const { client } = useCoding();
  const queryKey = [ALL, TOPICS.statuses, "pullUpdates", id];
  const { data } = useQuery({ queryKey, queryFn: asking(() => client.pullUpdates({ id })), ...told });
  const retry = usePluginChange(queryKey, () => client.retryEvents({ id }));
  return { updates: data, retry };
}

/** Kinds of hosts, whom Loft is there, and what threads are about. */
export function useOverview() {
  const { client, hosts } = useCoding();
  const forges = useStore(hosts);
  const { data: signedIn = NOBODY, isPending } = useQuery({
    queryKey: [ALL, TOPICS.accounts],
    queryFn: asking(() => client.accounts()),
    ...told,
  });
  const { data: links = NO_LINKS } = useQuery({
    queryKey: [ALL, TOPICS.links],
    queryFn: asking(() => client.links()),
    ...told,
  });
  const { accounts } = signedIn;

  return {
    forges,
    links,
    ...signedIn,
    /** Whether the accounts are not known yet. */
    isPending,
    forgeOf: (kind: ForgeKind | undefined) => forges.find((forge) => forge.kind === kind),
    /** The account that something there is linked with, or one that works. */
    accountOn: (address: string, isIt: (ref: ItemRef) => boolean) => {
      const there = accounts.filter((account) => account.address === address);
      const linked = links.find(({ ref }) => isIt(ref) && there.some(({ id }) => id === ref.accountId));
      return (
        there.find(({ id }) => id === linked?.ref.accountId) ??
        there.find(({ problem }) => problem === null) ??
        there[0]
      );
    },
  };
}

function makeSteadyLinks() {
  let last: ReadonlyArray<Link> = NO_LINKS;
  return (next: ReadonlyArray<Link>): ReadonlyArray<Link> => {
    if (!Equal.equals(last, next)) {
      last = next;
    }
    return last;
  };
}

/** Links belonging to a single thread, stable across updates to other threads' links. */
export function useLinksOfThread(threadId: ThreadId): ReadonlyArray<Link> {
  const { client } = useCoding();
  const [steady] = useState(makeSteadyLinks);
  const { data = NO_LINKS } = useQuery({
    queryKey: [ALL, TOPICS.links],
    queryFn: asking(() => client.links()),
    select: (all) => steady(all.filter((link) => link.threadId === threadId)),
    ...told,
  });
  return data;
}
