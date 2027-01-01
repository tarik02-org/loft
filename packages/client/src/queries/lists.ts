import type * as Project from "@loft/domain/Project";
import type * as Thread from "@loft/domain/Thread";
import type { WaitsFor } from "@loft/domain/WaitsFor";
import { groupsAmong } from "@loft/domain/projectTree";
import { ask } from "@loft/plugin/host/ask";
import { queryOptions, useSuspenseQueries, useSuspenseQuery } from "@tanstack/react-query";

import { KEYS } from "#/connection/keys.ts";
import { loft } from "#/connection/rpc.ts";
import { toldBy } from "#/queries/followChanges.ts";
import { readThreads } from "#/queries/rows.ts";

// The lists of the app are there before anything is drawn, or the page says what is wrong. What is asked for later is a
// query, whose hook gives all of it where a page says that there is nothing: a list that failed must not look empty. A
// hook that gives only `data`, or `?? []`, is for what stands beside something else, and is missed without a word.

export const queries = {
  zones: queryOptions({ ...toldBy(KEYS.zones), queryFn: () => ask(loft["zones.list"]()) }),
  environments: queryOptions({ ...toldBy(KEYS.environments), queryFn: () => ask(loft["environments.list"]()) }),
  models: queryOptions({ ...toldBy(KEYS.models), queryFn: () => ask(loft["providers.models"]()) }),
  profiles: queryOptions({ ...toldBy(KEYS.profiles), queryFn: () => ask(loft["profiles.list"]()) }),
  settings: queryOptions({ ...toldBy(KEYS.settings), queryFn: () => ask(loft["settings.get"]()) }),
  policies: queryOptions({ ...toldBy(KEYS.policies), queryFn: () => ask(loft["policies.list"]()) }),
  levels: queryOptions({ ...toldBy(KEYS.levels), queryFn: () => ask(loft["levels.list"]()) }),
  providers: queryOptions({ ...toldBy(KEYS.providers), queryFn: () => ask(loft["providers.list"]()) }),
  harnesses: queryOptions({
    ...toldBy([...KEYS.providers, "harnesses"]),
    queryFn: () => ask(loft["harnesses.list"]()),
  }),
  keychain: queryOptions({ ...toldBy(KEYS.keychain), queryFn: () => ask(loft["credentials.list"]()) }),
  mcpServers: queryOptions({ ...toldBy(KEYS.mcpServers), queryFn: () => ask(loft["mcp.list"]()) }),
  skills: queryOptions({ ...toldBy(KEYS.skills), queryFn: () => ask(loft["skills.list"]()) }),
  turnedOff: queryOptions({ ...toldBy(KEYS.turnedOff), queryFn: () => ask(loft["turnedOff.list"]()) }),
  equipment: queryOptions({ ...toldBy(KEYS.equipment), queryFn: () => ask(loft["equipment.list"]()) }),
  projects: queryOptions({
    ...toldBy(KEYS.projects),
    queryFn: () => ask(loft["projects.list"]()),
  }),
  threads: queryOptions({ ...toldBy(KEYS.threads), queryFn: readThreads }),
  /** Which projects have threads that `threads` has not. */
  older: queryOptions({
    ...toldBy([...KEYS.threads, "older"]),
    queryFn: () => ask(loft["threads.older"]()),
  }),
  waits: queryOptions({ ...toldBy(KEYS.waits), queryFn: () => ask(loft["threads.waits"]()) }),
  outcomes: queryOptions({ ...toldBy(KEYS.outcomes), queryFn: () => ask(loft["projects.outcomes"]()) }),
  subscriptions: queryOptions({
    ...toldBy(KEYS.subscriptions),
    queryFn: () => ask(loft["subscriptions.list"]()),
  }),
  machines: queryOptions({ ...toldBy(KEYS.machines), queryFn: () => ask(loft["machines.list"]()) }),
  computers: queryOptions({ ...toldBy(KEYS.computers), queryFn: () => ask(loft["computers.list"]()) }),
  templates: queryOptions({
    ...toldBy(KEYS.machineTemplates),
    queryFn: () => ask(loft["machines.templates"]()),
  }),
  environmentProviders: queryOptions({
    ...toldBy(KEYS.environmentProviders),
    queryFn: () => ask(loft["machines.providers"]()),
  }),
  requests: queryOptions({ ...toldBy(KEYS.requests), queryFn: () => ask(loft["requests.open"]()) }),
};

/**
 * Asks for all lists together, or each would be waited for after the other, and holds them for as long as it is there:
 * so none is waited for afterwards. It is not drawn anew with them.
 */
export function useAllLists(): void {
  useSuspenseQueries({ queries: Object.values(queries), combine: () => undefined });
}

export const useZones = () => useSuspenseQuery(queries.zones).data;
export const useEnvironments = () => useSuspenseQuery(queries.environments).data;
export const useModels = () => useSuspenseQuery(queries.models).data;
export const useProfiles = () => useSuspenseQuery(queries.profiles).data;
export const useSettings = () => useSuspenseQuery(queries.settings).data;
/** Those that a person has made: `choosable` has those that came with Loft too. */
export const useLevels = () => useSuspenseQuery(queries.levels).data;
export const usePolicies = () => useSuspenseQuery(queries.policies).data;
export const useProviders = () => useSuspenseQuery(queries.providers).data;
/** Programs that a person has signed in to, whose models stand beside those of providers. */
export const useHarnesses = () => useSuspenseQuery(queries.harnesses).data;
export const useProjects = () => useSuspenseQuery(queries.projects).data;
/** What threads can be narrowed to. */
export const useGroups = () => groupsAmong(useProjects(), useThreads(), useOlder());
/** Those that a person may want something in: they have named also what has a single thread so far. */
export const useProjectsToPick = () => {
  const groups = new Set(useGroups());
  return useProjects()
    .filter((one) => one.isNamed || groups.has(one))
    .toSorted((one, other) => one.name.localeCompare(other.name));
};
export const useOlder = () => useSuspenseQuery(queries.older).data;
export const useThreads = () => useSuspenseQuery(queries.threads).data;
/** What is read of the threads: another thing only where that is, and not with each word that is said in any of them. */
export const useOfThreads = <Read>(select: (threads: ReadonlyArray<Thread.Thread>) => Read): Read =>
  useSuspenseQuery({ ...queries.threads, select }).data;
export const useOfProjects = <Read>(select: (projects: ReadonlyArray<Project.Project>) => Read): Read =>
  useSuspenseQuery({ ...queries.projects, select }).data;
/** What will wake threads by themselves. One that is not among them is done, or waits for the person. */
export const useWaits = () => useSuspenseQuery(queries.waits).data;
/** What plugins know of the work of projects: whether it is done, or not yet. */
export const useOutcomes = () => useSuspenseQuery(queries.outcomes).data;
const NONE: ReadonlyArray<WaitsFor> = [];
export const useWaitsOf = (id: Thread.ThreadId): ReadonlyArray<WaitsFor> =>
  useSuspenseQuery({ ...queries.waits, select: (all) => all.find(({ threadId }) => threadId === id)?.waits ?? NONE })
    .data;
/** What agents wait for the person with. */
export const useRequests = () => useSuspenseQuery(queries.requests).data;
export const useCredentials = () => useSuspenseQuery(queries.keychain).data.credentials;
/** Where a new credential can be kept, Loft itself first. */
export const useStores = () => useSuspenseQuery(queries.keychain).data.stores;
export const useMcpServers = () => useSuspenseQuery(queries.mcpServers).data;
export const useSkills = () => useSuspenseQuery(queries.skills).data;
/** What threads want to hear of, with those that ended lately. */
export const useSubscriptions = () => useSuspenseQuery(queries.subscriptions).data;
/** What is behind the environments that Loft made, by the same ID. */
export const useMachines = () => useSuspenseQuery(queries.machines).data;
export const useTemplates = () => useSuspenseQuery(queries.templates).data;
export const useComputers = () => useSuspenseQuery(queries.computers).data;
export const useEnvironmentProviders = () => useSuspenseQuery(queries.environmentProviders).data;
/** The connections that a person has turned off, by their rows in the settings. */
export const useTurnedOffList = () => useSuspenseQuery(queries.turnedOff).data;
/** All that threads can work with, whatever it is. */
export const useEquipment = () => useSuspenseQuery(queries.equipment).data;
