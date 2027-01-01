import { isInMoment, oncePerMoment } from "@loft/database/Moment";
import { query } from "@loft/database/statements";
import type { Credential } from "@loft/domain/Credential";
import { groupNamed, refOf } from "@loft/domain/Equipment";
import type { Standing } from "@loft/domain/Equipment";
import { standingIn } from "@loft/domain/Instance";
import type { Instance } from "@loft/domain/Instance";
import type { PluginId } from "@loft/domain/Plugin";
import type { ProjectId } from "@loft/domain/Project";
import type { Thread } from "@loft/domain/Thread";
import { NO_ZONE } from "@loft/domain/Zones";
import type { Equipment, PluginInstance, PluginInstances } from "@loft/plugin/server/Equipment";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";

import { InstanceNames } from "../catalog/InstanceNames.ts";
import { Credentials } from "../credentials/Credentials.ts";
import { Instances } from "../equipment/Instances.ts";
import { TurnedOff } from "../equipment/TurnedOff.ts";
import { Projects } from "../projects/Projects.ts";
import type { Whose } from "../projects/Projects.ts";
import { putWhileOpen } from "../registry/ScopedRegistry.ts";

/** What of plugins threads can work with, and what of it they have. */
export const makePluginEquipment = Effect.fn("makePluginEquipment")(function* () {
  const credentials = yield* Credentials;
  const instances = yield* Instances;
  const projects = yield* Projects;
  const turnedOff = yield* TurnedOff;
  const names = yield* InstanceNames;
  const had = new Map<PluginId, PluginInstances>();

  const instanceOf = (plugin: PluginId, all: ReadonlyArray<Credential>, one: PluginInstance): Instance => ({
    ref: refOf(one.kind, one.name),
    kindName: one.kindName,
    about: one.about,
    ...(one.shownAs === undefined ? {} : { shownAs: one.shownAs }),
    // Without its credential it is nowhere.
    zones: one.zones ?? all.find(({ ref }) => ref === one.credential)?.zones ?? NO_ZONE,
    problem: one.problem,
    usual: null,
    ...(one.group === undefined ? {} : { group: { key: groupNamed(one.kind, one.group), name: one.group } }),
    ...(one.isUntrusted === true ? { isUntrusted: true } : {}),
    place: { page: one.page ?? plugin, row: one.row },
    canBeMain: true,
    canRename: had.get(plugin)?.rename !== undefined,
    isTemporary: false,
  });
  /**
   * What all of them have. Whoever prepares a message asks for each, one after the other. Asked at the same time they are
   * one trip to the database, however many plugins there are: see `together`.
   */
  const lists = oncePerMoment(() =>
    Effect.forEach([...had], ([plugin, { list }]) => Effect.map(Effect.exit(list), (all) => [plugin, all] as const), {
      concurrency: "unbounded",
    }).pipe(
      // One that failed is asked again by whoever needs it.
      Effect.map((all) => new Map(all.flatMap(([plugin, own]) => (Exit.isSuccess(own) ? [[plugin, own.value]] : [])))),
    ),
  );
  const listOf = oncePerMoment(
    Effect.fnUntraced(function* (plugin: PluginId) {
      const known = (yield* isInMoment) ? (yield* lists(undefined)).get(plugin) : undefined;
      const own = known ?? (yield* had.get(plugin)?.list ?? Effect.succeed([]));
      const all = own.every(({ zones }) => zones !== undefined) ? [] : yield* credentials.list;
      return own.map((one) => ({ one, instance: instanceOf(plugin, all, one) }));
    }),
  );

  const those = Effect.fn("Equipment.those")(
    function* (plugin: PluginId, id: ProjectId, whose: Whose, isWanted: (standing: Standing) => boolean) {
      const { view, settings } = yield* projects.equipped(id, whose);
      const off = yield* turnedOff.list;
      const present = (yield* listOf(plugin)).filter(
        ({ instance }) =>
          !off.some(({ page, row }) => page === instance.place.page && row === instance.place.row) &&
          isWanted(standingIn(view, instance).standing),
      );
      return present
        .map(({ one: { kind, name, row }, instance: { ref } }) => ({
          kind,
          name,
          row,
          isMain: settings.mains.get(kind)?.value === ref,
        }))
        .toSorted((one, other) => Number(other.isMain) - Number(one.isMain) || (one.name < other.name ? -1 : 1));
    },
    Effect.orElseSucceed(() => []),
  );

  const here = (plugin: PluginId, id: ProjectId, whose: Whose) =>
    those(plugin, id, whose, (standing) => standing === "here");

  return {
    /** Whether it says one by one what threads can work with. */
    hasInstances: (plugin: PluginId) => had.has(plugin),
    /** Whether agents there have tools of the plugin: one without instances has them for all. */
    hasTools: (plugin: PluginId, { id, projectId }: Pick<Thread, "id" | "projectId">) =>
      had.has(plugin) ? Effect.map(here(plugin, projectId, id), (all) => all.length > 0) : Effect.succeed(true),
    register: Effect.fnUntraced(function* (plugin: PluginId, own: PluginInstances) {
      yield* putWhileOpen(had, plugin, own);
      const { rename } = own;
      yield* instances.register({
        list: Effect.map(listOf(plugin), (all) => all.map(({ instance }) => instance)),
        ...(rename === undefined
          ? {}
          : { rename: ({ place }: Instance, name: string) => rename(place.row ?? "", name) }),
      });
    }),
    credentialUsers: Effect.suspend(() =>
      Effect.forEach([...had], ([plugin, { list }]) =>
        Effect.map(list, (all) =>
          all.flatMap(({ kind, name, kindName, credential, zones = null, row, page, problem }) =>
            credential === null
              ? []
              : [
                  {
                    plugin,
                    credential,
                    kindName,
                    name: refOf(kind, name),
                    row,
                    ...(page === undefined ? {} : { page }),
                    zones,
                    problem,
                  },
                ],
          ),
        ),
      ),
    ).pipe(Effect.map((all) => all.flat())),
    serviceOf: (plugin: PluginId) =>
      ({
        renamed: ({ kind, name }, next) => query(names.rename(refOf(kind, name), refOf(kind, next))),
        forget: ({ kind, name }) => query(names.forget(refOf(kind, name))),
        here: (id, threadId) => here(plugin, id, threadId ?? "any"),
        reachable: (id, threadId) =>
          those(plugin, id, threadId ?? "any", (standing) => standing === "here" || standing === "demand"),
        within: (id) => those(plugin, id, "any", (standing) => standing !== "outside"),
        bring: Effect.fn("Equipment.bring")(function* (id, row) {
          if ((yield* here(plugin, id, "any")).some((one) => one.row === row)) {
            return;
          }
          const found = (yield* listOf(plugin)).find(({ one }) => one.row === row);
          if (found !== undefined) {
            yield* projects
              .bring(id, { instances: [found.instance], by: "person" })
              .pipe(Effect.ignore({ log: "Debug", message: "What a person uses was not brought in" }));
          }
        }),
      }) satisfies Partial<Equipment["Service"]>,
  };
});
