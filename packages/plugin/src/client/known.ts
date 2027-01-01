import type { Connections, SignInEnd } from "@loft/domain/Connection";
import type { CredentialRef } from "@loft/domain/Credential";
import type { Environment } from "@loft/domain/Environment";
import type { Level } from "@loft/domain/Level";
import type { InstanceRef } from "@loft/domain/Equipment";
import type { Model } from "@loft/domain/Model";
import type { Project, ProjectId } from "@loft/domain/Project";
import type { SettingsPageId } from "@loft/domain/SettingsPlace";
import { ThreadId } from "@loft/domain/Thread";
import type { OlderInProject, Thread } from "@loft/domain/Thread";
import type { Zone, ZoneId } from "@loft/domain/Zone";
import type { Reason } from "@loft/utils/Reason";
import { useQuery } from "@tanstack/react-query";
import type * as Effect from "effect/Effect";
import { useContext } from "react";

import {
  AwayContext,
  PagePropertiesContext,
  ConnectionsContext,
  EnvironmentsContext,
  EquipmentContext,
  LevelsContext,
  ModelsContext,
  OlderThreadsContext,
  ProjectsContext,
  SignedInContext,
  ThreadsContext,
  ZoneForNewContext,
  ZonesContext,
} from "../host/clientContexts.ts";
import { missing } from "../host/missing.ts";

// What the app knows, each by itself: whoever asks for one is drawn again only as that changes.

/** How the sign-in ended that the browser has just come back from. */
export interface SignInOutcome {
  readonly end: SignInEnd;
  readonly connection: CredentialRef | undefined;
}

/** Something of the plugin that a project has, or that a person may bring in there. */
export interface EquipmentHere {
  readonly ref: InstanceRef;
  /** The key of its row on the plugin's page of the settings. */
  readonly row: string | null;
  readonly isHere: boolean;
}

export interface KnownEquipment {
  /** What of a plugin's page of the settings can be there, the main one first, without what would tie it to a zone. */
  readonly equipmentIn: (project: Project, page: SettingsPageId) => ReadonlyArray<EquipmentHere>;
  /** In words, where it is otherwise than usual: a part of what its row says. */
  readonly whereElse: (page: SettingsPageId, row: string) => string | undefined;
  /** For all threads of the project, by the hand of the person. */
  readonly bringIn: (projectId: ProjectId, ref: InstanceRef) => Effect.Effect<void, Reason>;
}

/** The custom properties that the page has by day and by night, such as `--background`, as the person's themes say them. */
export interface PageProperties {
  readonly light: Readonly<Record<string, string>>;
  readonly dark: Readonly<Record<string, string>>;
}

/** Those that people look at. For others, by their IDs, there are `useThread` and `useBringThreads`. */
export const useThreads = (): ReadonlyArray<Thread> => useContext(ThreadsContext) ?? missing();
const BETWEEN = " ";

/** Has these be among `useThreads` too, as far as they are there. Answers whether one of them is still asked for. */
export function useBringThreads(ids: ReadonlyArray<string | null | undefined>): boolean {
  const { bring } = useContext(OlderThreadsContext) ?? missing();
  const there = new Set<string>(useThreads().map(({ id }) => id));
  const wanted = ids.filter((id) => id !== undefined && id !== null && id !== "" && !there.has(id));
  const asked = [...new Set(wanted)].join(BETWEEN);
  return useQuery({
    // As the app has them, so one that is gone is not asked for by each.
    queryKey: ["threads", "brought", asked],
    queryFn: () => bring(asked.split(BETWEEN).map((id) => ThreadId.make(id))).then(() => null),
    staleTime: Infinity,
    enabled: asked !== "",
  }).isLoading;
}

/** Which projects have threads that are not among `useThreads`. */
export const useOlder = (): ReadonlyArray<OlderInProject> => (useContext(OlderThreadsContext) ?? missing()).inProjects;

/** Has all threads of a project but subagents be among them. */
export function useBringOfProject(projectId: ProjectId | null | undefined): boolean {
  const { bringOf } = useContext(OlderThreadsContext) ?? missing();
  return useQuery({
    queryKey: ["threads", "of project", projectId],
    queryFn: () => (projectId === null || projectId === undefined ? null : bringOf(projectId).then(() => null)),
    staleTime: Infinity,
    enabled: projectId !== null && projectId !== undefined,
  }).isLoading;
}

/** One of them, however old. Until it is no longer asked for, nobody knows that it is gone. */
export function useThread(id: string | null | undefined): {
  readonly thread: Thread | undefined;
  readonly isAsked: boolean;
} {
  const isAsked = useBringThreads([id]);
  const thread = useThreads().find((one) => one.id === id);
  return { thread, isAsked: thread === undefined && isAsked };
}

/** With what they are inside of. */
export const useProjects = (): ReadonlyArray<Project> => useContext(ProjectsContext) ?? missing();
export const useZones = (): ReadonlyArray<Zone> => useContext(ZonesContext) ?? missing();
/** The zone of a project that somebody begins now, where the form does not ask for one. */
export const useZoneForNew = (): (() => ZoneId) => useContext(ZoneForNewContext) ?? missing();
/** How far agents go: those that a person has made, as `Level` of the domain reads them. */
export const useLevels = (): ReadonlyArray<Level> => useContext(LevelsContext)?.made ?? missing();
/** Levels offered in pickers, including built-ins, in the order chosen in Settings. */
export const useVisibleLevels = (): ReadonlyArray<Level> => useContext(LevelsContext)?.visible ?? missing();
/** Those that some provider offers now. */
export const useModels = (): ReadonlyArray<Model> => useContext(ModelsContext) ?? missing();
export const useEnvironments = (): ReadonlyArray<Environment> => useContext(EnvironmentsContext) ?? missing();
export const useEquipment = (): KnownEquipment => useContext(EquipmentContext) ?? missing();
/** Whether there is no connection to the server, for longer than it takes to make one. What was read before is all there is. */
export const useIsAway = (): boolean => useContext(AwayContext) ?? missing();
/** For what is drawn apart from the page, or taken along. Which of the two is on says `useMode` of `@loft/ui/appearance`. */
export const usePageProperties = (): PageProperties => useContext(PagePropertiesContext) ?? missing();
/** What one can sign in to, and is signed in to. `SignIn.tsx` has components for it. */
export const useConnections = (): Connections => useContext(ConnectionsContext) ?? missing();
/** Nothing where the browser has come back from none. */
export const useSignedIn = (): SignInOutcome | undefined => {
  const signedIn = useContext(SignedInContext);
  return signedIn === undefined ? missing() : (signedIn ?? undefined);
};
