import type { NotAlone } from "@loft/database/migrating";
import { atomically, passingOver, query, throughOutages } from "@loft/database/statements";
import type { PluginId, PluginSetup } from "@loft/domain/Plugin";
import type { ProjectId } from "@loft/domain/Project";
import type { ThreadId } from "@loft/domain/Thread";
import { usesPlugin } from "@loft/domain/Settings";
import { NotFound, Rejected } from "@loft/domain/error";
import { neededBy } from "@loft/plugin/host/needed";
import { runPlugins } from "@loft/plugin/host/runPlugins";
import type { ServerPlugin } from "@loft/plugin/server/ServerPlugin";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as SqlClient from "effect/sql/SqlClient";

import { InstanceNamesLive } from "../catalog/InstanceNamesLive.ts";
import { Approving } from "../access/Approving.ts";
import { Changes } from "../changes/Changes.ts";
import type { ItemStore } from "../history/ItemStore.ts";
import { ItemStoreLive } from "../history/ItemStoreLive.ts";
import type { SessionStore } from "../history/SessionStore.ts";
import { SessionStoreLive } from "../history/SessionStoreLive.ts";
import { NotificationStoreLive } from "../notifications/NotificationStoreLive.ts";
import { Projections } from "../projections/Projections.ts";
import { OPEN_HOOKS } from "../site/openRoutes.ts";
import { TerminalStoreLive } from "../terminals/TerminalStoreLive.ts";
import { AllUpdates } from "../updates/AllUpdates.ts";
import { HappeningStoreLive } from "../threads/HappeningStoreLive.ts";
import type { Drafts } from "../drafts/Drafts.ts";
import type { Views } from "../views/Views.ts";
import { Plugins } from "./Plugins.ts";
import { makeAlong } from "./along.ts";
import { makePluginBuilds } from "./builds.ts";
import { DUE, makeFoundPlugins } from "./foundPlugins.ts";
import { makeStyles } from "./styles.ts";
import { dataOf, erase } from "./erase.ts";
import { makePluginHost } from "./pluginHost.ts";
import { makePluginUpdates } from "./pluginUpdates.ts";
import { PluginStore } from "./PluginStore.ts";
import { PluginStoreLive } from "./PluginStoreLive.ts";
import { makeSettingsAt } from "./settingsAt.ts";
import { makeInstalled, makeSettling } from "./settling.ts";

/** Another server may have turned a plugin on or off, and what it said of that can be lost. */
const LOOKS_AGAIN = "1 minute";

const NONE = Effect.succeed([]);

const stopping = (stopsAfter?: ReadonlyArray<string>) => (stopsAfter === undefined ? {} : { stopsAfter });

const settingUp = (setup?: PluginSetup) => (setup === undefined ? {} : { setup });

const deferNotAlone = (effect: Effect.Effect<void, NotAlone>) =>
  Effect.catchTag(effect, "NotAlone", ({ message }) =>
    Effect.logWarning("A plugin waits for another server to stop before migrating", { detail: message }),
  );

export const makePlugins = Effect.fn("makePlugins")(function* (
  own: ReadonlyArray<ServerPlugin>,
  openHooks: typeof OPEN_HOOKS,
) {
  const builds = yield* makePluginBuilds(own);
  const found = yield* makeFoundPlugins(builds);
  const along = yield* makeAlong(builds);
  const styles = yield* makeStyles;
  const installed = makeInstalled(own);
  const sql = yield* SqlClient.SqlClient;
  const store = yield* PluginStore;
  const settingsAt = yield* makeSettingsAt;
  const fs = yield* FileSystem.FileSystem;
  /** Which plugins are used in a project, or in one thread there. */
  const usedIn = (id: ProjectId | null, threadId?: ThreadId) =>
    Effect.map(Effect.orDie(settingsAt(id, threadId)), (settings) => {
      const needs = new Map(installed.all().map((plugin) => [plugin.id, neededBy(plugin)]));
      // Two that need each other never run, and so are not used either.
      const isUsed = (one: PluginId, before: ReadonlyArray<PluginId> = []): boolean =>
        usesPlugin(settings, one) &&
        !before.includes(one) &&
        (needs.get(one) ?? []).every((needed) => isUsed(needed, [...before, one]));
      return new Set([...needs.keys()].filter((one) => isUsed(one)));
    });
  const approving = yield* Approving;
  const approverOf = (id: PluginId) => {
    const approver = approving.titleOf(id);
    return approver === undefined ? {} : { approver };
  };
  const changes = yield* Changes;
  const projections = yield* Projections;
  const keepers = yield* Effect.context<Drafts | ItemStore | Projections | SessionStore | Views>();
  // So that none is turned on while its data is deleted.
  const inTurn = yield* Semaphore.make(1);
  const provideSql = Effect.provideService(SqlClient.SqlClient, sql);
  const {
    host,
    folderOf,
    agentsAt,
    underway,
    setups,
    hooks,
    equipment,
    offers,
    contexts,
    mentioned,
    answering,
    programs,
    hosts,
    requested,
    secrets,
    isByPlace,
    actionsOf,
    toolsOf,
  } = yield* makePluginHost({ installed: installed.all, versionOf: installed.versionOf, usedIn, openHooks });
  const runner = yield* runPlugins({ plugins: own, ...host });
  const { seen, thoseOn, losing, settle } = yield* makeSettling({
    installed,
    builds,
    found,
    along: along.all,
    setups,
    agentsAt,
    runner,
  });
  // Nobody else is told: a server that is there may be about to give over to this one, with agents at work on its builds.
  yield* Effect.forEach(
    along.all,
    ({ id }) =>
      Effect.flatMap(along.fileOf(id), (file) => (file === undefined ? Effect.void : found.bring(file))).pipe(
        Effect.catchTag(["NotFound", "Rejected"], (error) =>
          Effect.logWarning("A newer version that came along was not taken", { plugin: id, error }),
        ),
      ),
    { discard: true },
  );
  yield* settle();
  yield* SubscriptionRef.changes(seen).pipe(
    Stream.map(({ more }) =>
      more.map(({ id, said: { version, newer, failed, updatesItself } }) => [
        id,
        version,
        newer?.build,
        newer?.release,
        failed?.build,
        updatesItself,
      ]),
    ),
    Stream.changesWith(Equal.equals),
    Stream.drop(1),
    Stream.runForEach(() => changes.tell("updates")),
    Effect.forkScoped,
  );
  const passing = passingOver("Which plugins are on was not looked for");
  // Servers on one database run the same plugins. Each finds in the table which.
  const lookAgain = (turned?: PluginId) =>
    throughOutages(Semaphore.withPermits(inTurn, 1)(deferNotAlone(settle(turned)))).pipe(passing);
  const { next } = yield* changes.signals;
  yield* next.pipe(
    Effect.flatMap((said) =>
      said.kind === "pluginTurned" ? lookAgain(said.id) : said.kind === "pluginUpdated" ? lookAgain() : Effect.void,
    ),
    Effect.forever,
    Effect.forkScoped,
  );
  const buildsNow = Effect.map(query(store.builds), (all) => all.map(({ hash }) => hash));
  let before = yield* buildsNow;
  yield* Effect.gen(function* () {
    const now = yield* throughOutages(buildsNow);
    // A server that has brought others along since may take the place of this one before the next look.
    const areKnown = Equal.equals(now, before);
    before = now;
    yield* areKnown ? lookAgain() : Effect.void;
  }).pipe(passing, Effect.delay(LOOKS_AGAIN), Effect.forever, Effect.forkScoped);

  /** After a change of one that did not come with Loft: other servers and pages have it then. */
  const changed = (id: PluginId) =>
    Effect.andThen(changes.signal({ kind: "pluginTurned", id }), deferNotAlone(settle(id)));
  yield* throughOutages(
    // Other servers find it by their looks, as each takes it once its own agents have nothing to lose.
    Effect.flatMap(found.lookAround, (ids) =>
      ids.length === 0 ? Effect.void : Semaphore.withPermits(inTurn, 1)(deferNotAlone(settle())),
    ),
  ).pipe(
    Effect.catchDefect((defect) => Effect.logError("Newer versions of plugins were not looked for", { defect })),
    Effect.delay(DUE),
    Effect.forever,
    Effect.forkScoped,
  );

  const mustBeInstalled = (id: PluginId) =>
    installed.all().some((plugin) => plugin.id === id)
      ? Effect.void
      : Effect.fail(new NotFound({ entity: "Plugin", id }));

  const take: Plugins["Service"]["take"] = Effect.fn("Plugins.take")(
    (build, by) =>
      Effect.flatMap(found.take(build, by), (id) =>
        Effect.andThen(changes.signal({ kind: by.isPerson ? "pluginTurned" : "pluginUpdated", id }), settle(id)).pipe(
          Effect.catchTag("NotAlone", ({ message }) => new Rejected({ reason: { _tag: "InUse" }, detail: message })),
        ),
      ),
    Semaphore.withPermits(inTurn, 1),
  );
  const updateItself: Plugins["Service"]["updateItself"] = Effect.fn("Plugins.updateItself")(
    (id, isOn) => Effect.andThen(found.updateItself(id, isOn), changed(id)),
    Semaphore.withPermits(inTurn, 1),
  );
  const updates = yield* AllUpdates;
  yield* updates.add(
    yield* makePluginUpdates({
      all: Effect.map(SubscriptionRef.get(seen), ({ all, more }) => {
        const names = new Map([...all, ...more.flatMap(({ alone }) => alone)].map(({ id, name }) => [id, name]));
        return more.map(({ id, said }) => ({ id, said, name: names.get(id) ?? id }));
      }),
      agentsAt: losing,
      take,
      check: Effect.andThen(found.lookNow, Semaphore.withPermits(inTurn, 1)(deferNotAlone(settle()))),
      updateItself,
    }),
  );

  return Plugins.of({
    infos: Stream.zipLatestWith(
      Stream.zipLatest(SubscriptionRef.changes(seen), underway.awaited),
      Stream.zipLatest(projections.problems, setups.all),
      ([{ all, more }, awaited], [problems, setup]) =>
        [...all, ...more.flatMap(({ alone }) => alone)].map((info) =>
          Object.assign(
            {},
            info,
            more.find(({ id }) => id === info.id)?.said,
            stopping(awaited.get(info.id)),
            settingUp(setup.get(info.id)),
            {
              problems: problems.get(info.id) ?? [],
              isByPlace: isByPlace(info.id),
              tools: toolsOf(info.id),
              ...approverOf(info.id),
              actions: actionsOf(info.id),
            },
          ),
        ),
    ),
    data: Effect.fn("Plugins.data")(function* (id) {
      yield* mustBeInstalled(id);
      return yield* provideSql(dataOf(id));
    }),
    erase: Effect.fn("Plugins.erase")(
      function* (id) {
        yield* mustBeInstalled(id);
        if ((yield* thoseOn).has(id)) {
          return yield* new Rejected({ reason: { _tag: "InUse" }, detail: "Turn the plugin off first" });
        }
        const { environments } = yield* provideSql(dataOf(id));
        if (environments.length > 0) {
          return yield* new Rejected({
            reason: { _tag: "InUse" },
            detail: `Its sandboxes still exist: ${environments.join(", ")}. Turn the plugin on and delete them first, because nothing else can manage them`,
          });
        }
        yield* erase(id).pipe(atomically, provideSql, Effect.provideContext(keepers));
        return yield* Effect.orDie(fs.remove(folderOf(id), { recursive: true, force: true }));
      },
      Semaphore.withPermits(inTurn, 1),
    ),
    open: found.open,
    find: found.find,
    take,
    distrust: Effect.fn("Plugins.distrust")(
      (fingerprint) => Effect.andThen(found.distrust(fingerprint), deferNotAlone(settle())),
      Semaphore.withPermits(inTurn, 1),
    ),
    updateItself,
    keep: Effect.fn("Plugins.keep")(
      (id, isOn) => Effect.andThen(found.keep(id, isOn), changed(id)),
      Semaphore.withPermits(inTurn, 1),
    ),
    halves: Effect.gen(function* () {
      const { all, more } = yield* SubscriptionRef.get(seen);
      const running = new Set(all.flatMap(({ id, state }) => (state._tag === "Running" ? [id] : [])));
      return more.filter(({ id, first }) => first.length > 0 && running.has(id));
    }),
    partOf: (name) => Effect.sync(() => builds.partOf(name)),
    notices: builds.notices,
    stylesOf: (first) => Effect.suspend(() => styles(builds.classesOf(new Set(first)))),
    remove: Effect.fn("Plugins.remove")(
      function* (id) {
        yield* builds.remove(id);
        yield* found.forget(id);
        // Whoever adds it again wants it to run.
        yield* query(store.forgetTurned(id));
        yield* changed(id);
      },
      Semaphore.withPermits(inTurn, 1),
    ),
    turn: Effect.fn("Plugins.turn")(
      function* (id, isOn) {
        const file = isOn ? yield* along.fileOf(id) : undefined;
        yield* file === undefined ? mustBeInstalled(id) : Effect.orDie(found.add(file));
        yield* query(store.turn(id, isOn));
        yield* changes.signal({ kind: "pluginTurned", id });
        return yield* deferNotAlone(settle(id));
      },
      Semaphore.withPermits(inTurn, 1),
    ),
    usedIn,
    isUsedIn: (id, projectId, threadId) => Effect.map(usedIn(projectId, threadId), (used) => used.has(id)),
    offers: Effect.fn("Plugins.offers")(function* (thread) {
      const used = yield* usedIn(thread.projectId, thread.id);
      return yield* Effect.filter(
        offers().filter(({ plugin }) => used.has(plugin)),
        ({ plugin }) => equipment.hasTools(plugin, thread),
      );
    }),
    // Plugins start in any order, and one that is turned off and on again is the last.
    contexts: (id, threadId) =>
      Effect.map(usedIn(id, threadId), (used) =>
        [...contexts]
          .toSorted(([one], [other]) => (one < other ? -1 : 1))
          .flatMap(([, one]) => (used.has(one.plugin) ? [one] : [])),
      ),
    mentioned: (id, kind) => Effect.sync(() => mentioned.get(`${id}/${kind}`)),
    credentialUsers: Effect.suspend(() =>
      Effect.forEach([...secrets], ({ by, thing: { credentials = NONE } }) =>
        Effect.map(credentials, (all) => all.map((user) => Object.assign({ plugin: by }, user))),
      ),
    ).pipe(
      Effect.map((all) => all.flat()),
      Effect.zipWith(equipment.credentialUsers, (users, more) => [...more, ...users]),
    ),
    hooks,
    sealed: Effect.sync(() =>
      [...secrets].flatMap(({ by, thing: { sealed } }) => (sealed === undefined ? [] : [{ ...sealed, plugin: by }])),
    ),
    prompts: Effect.suspend(() =>
      Effect.forEach([...secrets], ({ by, thing: { prompts = NONE } }) =>
        Effect.map(prompts, (all) => all.map((one) => Object.assign({ plugin: by }, one))),
      ),
    ).pipe(Effect.map((all) => all.flat())),
    answering: (id) => Effect.sync(() => answering.get(id)),
    requested: (id) => Effect.sync(() => requested.get(id)),
    program: (name) => Effect.sync(() => programs.get(name)),
    ofHost: (asked) => [...hosts.values()].find(({ domain }) => asked.endsWith(`.${domain}`))?.answer,
    programFile: Effect.fnUntraced(function* (name) {
      for (const { file } of programs.values()) {
        const path = yield* file?.(name) ?? Effect.undefined;
        if (path !== undefined) {
          return path;
        }
      }
      return undefined;
    }),
  });
});

export const PluginsLive = (installed: ReadonlyArray<ServerPlugin>, openHooks = OPEN_HOOKS) =>
  Layer.effect(Plugins, makePlugins(installed, openHooks)).pipe(
    Layer.provide(
      Layer.mergeAll(
        FetchHttpClient.layer,
        HappeningStoreLive,
        InstanceNamesLive,
        ItemStoreLive,
        NotificationStoreLive,
        PluginStoreLive,
        SessionStoreLive,
        TerminalStoreLive,
      ),
    ),
  );
