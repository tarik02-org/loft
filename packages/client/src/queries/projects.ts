import { answered } from "@loft/utils/answering";
import * as Project from "@loft/domain/Project";
import type { KeptFor } from "@loft/domain/ProjectMove";
import type * as Settings from "@loft/domain/Settings";
import { changeOf } from "@loft/domain/SettingsChange";
import type * as Zone from "@loft/domain/Zone";
import { ask } from "@loft/plugin/host/ask";
import { isServerAway, orAway } from "@loft/plugin/client/ask";
import { useSteadyMutation } from "@loft/plugin/client/change";
import { keepPreviousData, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import { useCallback } from "react";

import { KEYS } from "#/connection/keys.ts";
import { isLost, loft, loftFor } from "#/connection/rpc.ts";
import { kindOf } from "#/connection/kept.ts";
import { equippedAs } from "#/equipment/equipment.ts";
import { pinnedAs, pinsOf } from "#/projects/pins.ts";
import { untilRead, useChange } from "#/queries/change.ts";
import { changeEach } from "#/queries/each.ts";
import type { Edited } from "#/queries/change.ts";
import { toldBy } from "#/queries/followChanges.ts";
import { queries, useOfProjects } from "#/queries/lists.ts";
import { projectRow } from "#/queries/rows.ts";

export const useConfigureProject = (projectId: Project.ProjectId) =>
  useChange(
    ({ shown, wanted }: Edited<Settings.Settings>) =>
      loft["projects.configure"]({ projectId, settings: changeOf(shown, wanted) }),
    { reads: [projectRow(projectId)], scope: `project ${projectId}` },
  );

const NOTHING_KEPT: ReadonlyArray<KeptFor> = [];

export const useEnterZone = (projectId: Project.ProjectId) =>
  useChange((zoneId: Zone.ZoneId) => loft["projects.enter"]({ projectId, zoneId }), { reads: [KEYS.projects] });

/** Makes one without a thread. All others come with a message. */
export const useCreateProject = () =>
  useChange((project: Project.NewProject) => loft["projects.create"](project), { reads: [KEYS.projects] });

/** With a name, a new one is made for them, inside of what is said. */
interface MoveTo {
  readonly parentId: Project.ProjectId | null;
  readonly name?: string;
}

/** The first one says where they are by then: all others go to the same place. */
const moveAll = Effect.fnUntraced(function* ([first, ...others]: ReadonlyArray<Project.ProjectId>, to: MoveTo) {
  if (first !== undefined) {
    const { parentId } = yield* loft["projects.move"]({ projectId: first, ...to });
    yield* changeEach(others, (projectId) => loft["projects.move"]({ projectId, parentId }));
  }
});
export const useMoveProjects = (projectIds: ReadonlyArray<Project.ProjectId>) =>
  useChange((to: MoveTo) => moveAll(projectIds, to), { reads: [KEYS.projects] });

/** The same for one, which is said only as it is moved. */
export const useMoveProject = () =>
  useChange(
    ({ projectId, parentId }: { readonly projectId: Project.ProjectId; readonly parentId: Project.ProjectId | null }) =>
      loft["projects.move"]({ projectId, parentId }),
    { reads: [KEYS.projects] },
  );

/** What moving one would change, as it is now. */
export const previewOfMove = (projectId: Project.ProjectId, parentId: Project.ProjectId | null) =>
  orAway(loft["projects.previewMove"]({ projectId, parentId }));

/** What moving each would change, and what is in the way. */
export const useMovePreviews = (
  projectIds: ReadonlyArray<Project.ProjectId>,
  parentId: Project.ProjectId | null,
  isWanted: boolean,
) =>
  useQueries({
    queries: projectIds.map((projectId) => ({
      queryKey: [...KEYS.projects, projectId, "move", parentId],
      queryFn: () => ask(loft["projects.previewMove"]({ projectId, parentId })),
      enabled: isWanted,
      // What it says may be another thing by the next time.
      gcTime: 0,
    })),
  });

const alongOf = (all: ReadonlyArray<KeptFor>) => all.filter(({ zoneId }) => zoneId === null);
/** What plugins have as a part of each project, such as work that begins there. */
export const useAlong = (): ReadonlyArray<KeptFor> => {
  const projectIds = useOfProjects((all) => all.map(({ id }) => id));
  return (
    useQuery({
      ...toldBy([...KEYS.projects, "kept", "along", projectIds]),
      queryFn: () => ask(loft["projects.kept"]({ projectIds })),
      select: alongOf,
      placeholderData: keepPreviousData,
    }).data ?? NOTHING_KEPT
  );
};

/** Has these environments attached. Where it is inside of stays: that is another thing to do. */
export const useEquip = ({ id: projectId, environmentIds: shown }: Project.Project) =>
  useChange(
    ({ environmentIds }: Project.NewPlace) =>
      loft["projects.equip"]({ projectId, ...equippedAs(shown, environmentIds) }),
    { reads: [projectRow(projectId)] },
  );

export const useUpdateProject = (projectId: Project.ProjectId) =>
  useChange((change: Project.UpdateProject) => loft["projects.update"]({ projectId, ...change }), {
    reads: [projectRow(projectId)],
  });

/** The same change to several. */
export const useUpdateProjects = () =>
  useChange(
    ({
      projectIds,
      change,
    }: {
      readonly projectIds: ReadonlyArray<Project.ProjectId>;
      readonly change: Project.UpdateProject;
    }) => changeEach(projectIds, (projectId) => loft["projects.update"]({ projectId, ...change })),
    { reads: (updated) => updated.map(({ id }) => projectRow(id)) },
  );

type Pins = ReadonlyArray<Project.ProjectId> | undefined;
const PINS_KEY = ["pins"];
/**
 * Pins these, in this order. Shown at once: what was dragged must not jump back while the server hears of it. It goes back
 * to what the server had once the last one has failed.
 */
export function useArrangePins() {
  const cache = useQueryClient();
  /** Those that nobody has heard of yet, the last one at the end. */
  const underway = () => cache.getMutationCache().findAll({ mutationKey: PINS_KEY, status: "pending" });
  return useSteadyMutation({
    mutationKey: PINS_KEY,
    mutationFn: (projectIds: ReadonlyArray<Project.ProjectId>) => ask(loft["projects.pin"]({ projectIds })),
    onMutate: (ids) => {
      const { queryKey } = queries.projects;
      return cache.cancelQueries({ queryKey }).then(() => {
        const all = cache.getQueryData(queryKey);
        // SAFETY: only this has the key, and answers with that here.
        const earlier = underway().flatMap(({ state }) => (state.context as { readonly had: Pins } | undefined) ?? []);
        const had = earlier[0]?.had ?? (all && pinsOf(all));
        cache.setQueryData(queryKey, all && pinnedAs(all, ids));
        return { had };
      });
    },
    onError: (_error, ids, before) => {
      const had = before?.had;
      if (had !== undefined && underway().at(-1)?.state.variables === ids) {
        cache.setQueryData(queries.projects.queryKey, (all) => all && pinnedAs(all, had));
      }
    },
    onSettled: (_answer, error) => untilRead(error, cache.invalidateQueries({ queryKey: queries.projects.queryKey })),
  });
}

const ALL_OF_PROJECTS = [KEYS.projects, KEYS.threads];
/** Nobody sees them any more, and they can be restored for a while. It answers with those that are gone, and why not all. */
export const useRemoveProjects = () =>
  useChange(
    ({
      projectIds,
      children,
    }: {
      readonly projectIds: ReadonlyArray<Project.ProjectId>;
      readonly children?: Project.Children | undefined;
    }) =>
      Effect.partition(
        projectIds,
        (projectId) =>
          Effect.as(
            orAway(loft["projects.remove"]({ projectId, ...(children === undefined ? {} : { children }) })),
            projectId,
          ),
        { concurrency: "unbounded" },
      ).pipe(Effect.map(([gone, [refusal]]) => ({ gone, refusal }))),
    // Nothing can be read while the server is away, and whoever has asked is to be told so.
    { reads: ({ refusal }) => (isServerAway(refusal) ? [] : ALL_OF_PROJECTS) },
  );

/** With all that there was. */
export const useRestoreProjects = () =>
  useChange(
    (projectIds: ReadonlyArray<Project.ProjectId>) =>
      changeEach(projectIds, (projectId) => loft["projects.restore"]({ projectId })),
    { reads: ALL_OF_PROJECTS },
  );
export const useRemoveForGood = () =>
  useChange((projectId: Project.ProjectId) => loft["projects.removeForGood"]({ projectId }), {
    reads: [KEYS.projects],
  });

const NONE_DELETED: ReadonlyArray<Project.DeletedProject> = [];
/** Those that can be restored, the last one to be deleted first. */
export const useDeletedProjects = (): ReadonlyArray<Project.DeletedProject> =>
  useQuery({ queryKey: [...KEYS.projects, "deleted"], queryFn: () => ask(loft["projects.deleted"]()) }).data ??
  NONE_DELETED;
/** The one of these that a link to a project or a thread leads into; nothing while nobody knows. */
export const useDeletedWith = (id: string | undefined) =>
  useQuery({
    queryKey: [...KEYS.projects, "deleted", id],
    queryFn: () => ask(loft["projects.deletedWith"]({ id: id ?? "" })),
    enabled: id !== undefined,
  }).data ?? undefined;

const layoutKey = (projectId: Project.ProjectId) => [...KEYS.layout, projectId];

/** The last arrangement on its way to the server: who comes back at once must not get the one before it. */
let layoutSaved: Promise<unknown> = Promise.resolve();
/** Of each project the last one that was to be saved. */
const lastArranged = new Map<Project.ProjectId, Project.Arranged>();
const AGAIN_AFTER = "2 seconds";

const LAYOUTS = kindOf("layouts", Project.Layout);
/**
 * At once, and not with what is kept now and then: a page that is loaded again begins with this one, and whatever was in
 * front in an older one would stay there.
 */
const keepLayout = (projectId: Project.ProjectId, layout: Project.Layout) => {
  Effect.runFork(LAYOUTS.set(projectId, layout));
};

/**
 * As this device had it, and then as the server has it, which is read again each time the project is opened or shown
 * again: another browser may have arranged it meanwhile. Nothing until one of them is there.
 */
export function useSavedLayout(projectId: Project.ProjectId) {
  const here = useQuery({
    queryKey: [...layoutKey(projectId), "here"],
    queryFn: () => answered(Effect.map(LAYOUTS.get(projectId), (layout) => ({ layout }))),
    staleTime: Infinity,
    // Whoever comes back has it at once, and what was made of it stays.
    gcTime: Infinity,
  });
  const said = useQuery({
    queryKey: layoutKey(projectId),
    queryFn: () =>
      ask(
        Effect.promise(() => layoutSaved).pipe(
          Effect.andThen(loft["projects.layout"]({ projectId })),
          // Nobody waits for the device, which may never answer.
          Effect.tap((layout) => Effect.forkDetach(LAYOUTS.set(projectId, layout), { startImmediately: true })),
        ),
      ),
    staleTime: Infinity,
    gcTime: Infinity,
    refetchOnMount: "always",
    // Without the server it is asked for until that is there.
    retry: (failures, error) => isServerAway(error) || failures < 3,
    retryDelay: 1000,
  });
  return {
    layout: said.data === undefined ? here.data?.layout : said.data,
    /** Whether the server has said it, since it was asked last. */
    isSaid: said.isSuccess && said.fetchStatus === "idle",
    error: said.data === undefined ? said.error : null,
  };
}

/** Drops what is kept of projects that are gone. */
export const dropLayouts = (left: ReadonlySet<string>): Effect.Effect<void> => LAYOUTS.dropOthers(left);

/**
 * Keeps an arrangement here and on the server. Without a connection it is sent again until it is there, also once the
 * person is elsewhere, or the server's older one would take its place as they come back. One before the last is not to
 * come after that.
 */
export function useSaveLayout(projectId: Project.ProjectId) {
  const cache = useQueryClient();
  return useCallback(
    (layout: Project.Arranged) => {
      // The last change is often saved as the page closes.
      const saved = { projectId, layout };
      keepLayout(projectId, layout);
      lastArranged.set(projectId, layout);
      cache.setQueryData<Project.Layout>(layoutKey(projectId), layout);
      const request = loftFor(saved)["projects.saveLayout"](saved);
      const saving = ask(
        Effect.retry(request, {
          while: (error) => isLost(error) && lastArranged.get(projectId) === layout,
          schedule: Schedule.spaced(AGAIN_AFTER),
        }),
      );
      layoutSaved = saving.catch(() => undefined);
      return saving;
    },
    [cache, projectId],
  );
}
