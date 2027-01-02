import { ask, makeAtomically, orDieAway } from "@loft/database/Store";
import { NotFound } from "@loft/domain/error";
import type { ProjectId } from "@loft/domain/Project";
import { FolderProblem } from "@loft/domain/ProjectFolder";
import type { FolderId } from "@loft/domain/ProjectFolder";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { Catalog } from "../catalog/Catalog.ts";
import { EnvironmentConnections } from "../environments/EnvironmentConnections.ts";
import { EnvironmentFiles } from "../environments/EnvironmentFiles.ts";
import { isFull, meantFrom } from "../environments/paths.ts";
import { environmentMeant } from "../projects/environmentMeant.ts";
import { Projects } from "../projects/Projects.ts";
import { CheckoutStore } from "../repositories/CheckoutStore.ts";
import { CheckoutStoreLive } from "../repositories/CheckoutStoreLive.ts";
import { makeAfterWork } from "./afterWork.ts";
import { makeFolderBegins } from "./folderBegins.ts";
import { makeFolderChoices } from "./folderChoices.ts";
import { Folders } from "./Folders.ts";
import type { OfThread, SeenFolder } from "./Folders.ts";
import { FolderStore } from "./FolderStore.ts";
import { FolderStoreLive } from "./FolderStoreLive.ts";
import { keepFolder } from "./keepFolder.ts";
import { makeWanted, whyNotForAgents } from "./wantedFolder.ts";
import type { Work } from "./work.ts";
import { makeLook } from "./seenFolders.ts";
import { makeToldFolders } from "./toldFolders.ts";
import { ToldFolderStoreLive } from "./ToldFolderStoreLive.ts";

const problem = (detail: string) => new FolderProblem({ detail });
export const makeFolders = Effect.fn("makeFolders")(function* () {
  const store = yield* FolderStore;
  const checkouts = yield* CheckoutStore;
  const catalog = yield* Catalog;
  const connections = yield* EnvironmentConnections;
  const files = yield* EnvironmentFiles;
  const projects = yield* Projects;
  const atomically = yield* makeAtomically();
  const { begin, knownTo, beginOf, beginAnew, beginAll } = yield* makeFolderBegins();
  const { known: knownInFolders, lookIn, make } = yield* makeFolderChoices();
  const look = yield* makeLook();
  const wantedBy = yield* makeWanted({ look });
  const { told, tell } = yield* makeToldFolders({ begin, beginAll });

  const list = Effect.fnUntraced(function* (id: ProjectId) {
    return yield* ask(store.shown(id));
  });

  const add: Folders["Service"]["add"] = Effect.fn("Folders.add")(function* (
    id,
    { environmentId, isMain = false, ...wanted },
    by,
  ) {
    // Those of a project are the same for all of its threads, also where only one of them has the environment.
    const { environments } = yield* projects.equipped(id, "any");
    if (!environments.some((one) => one.id === environmentId)) {
      return yield* new NotFound({ entity: "Environment", id: environmentId });
    }
    const folder = yield* look({ environmentId, ...wanted });
    const home =
      by === "agent" ? (yield* connections.status(yield* catalog.environment(environmentId))).home : undefined;
    return yield* Effect.gen(function* () {
      if (!(yield* store.turn(id))) {
        return yield* new NotFound({ entity: "Project", id });
      }
      const known = (yield* store.ofProjectAt(id, environmentId)).find(({ path }) => path === folder.path);
      const why =
        home === undefined ? undefined : whyNotForAgents(folder.path, { home, isTakenAway: known?.isHidden === true });
      if (why !== undefined) {
        return yield* problem(why);
      }
      const added = yield* keepFolder(store, id, folder, { isMain, by });
      const { keptInstead } = folder;
      const isNew = known === undefined || known.isHidden;
      return isNew && keptInstead !== undefined ? { ...added, keptInstead } : added;
    }).pipe(atomically, orDieAway);
  });

  const environmentAt = ({ id, projectId }: OfThread, at: string | undefined) =>
    Effect.map(projects.equipped(projectId, id), (equipped) => environmentMeant(equipped, at));

  const placed: Folders["Service"]["placed"] = Effect.fn("Folders.placed")(
    function* (thread, trace) {
      const environment = yield* environmentAt(thread, trace.at);
      if (environment === undefined || trace.paths.every(isFull)) {
        return trace;
      }
      const from = yield* knownTo(thread, environment);
      return {
        at: environment.name,
        paths: from === undefined ? trace.paths : trace.paths.map((path) => meantFrom(from.path, path)),
      };
    },
    (placing, _thread, trace) => Effect.catchTag(placing, "NotFound", () => Effect.succeed(trace)),
  );

  const afterWork = yield* makeAfterWork({ environmentAt, knownTo });

  const beginIn = Effect.fn("Folders.beginIn")(function* (
    id: ProjectId,
    seen: ReadonlyArray<SeenFolder>,
    by: "person" | "agent",
  ) {
    const { environmentIds } = yield* Effect.orDie(projects.get(id));
    const here = seen.filter(({ environmentId }) => environmentIds.includes(environmentId));
    yield* Effect.andThen(
      store.turn(id),
      Effect.forEach(here, (folder) => keepFolder(store, id, folder, { isMain: true, by }), {
        discard: true,
      }),
    ).pipe(atomically, orDieAway);
  });

  const toldInFolders = Effect.fnUntraced(function* (id: ProjectId) {
    return yield* told(id);
  });

  // It is a word beside what the call did, and must not be in its way.
  const afterWorkInFolders = Effect.fnUntraced(function* (thread: OfThread, work: Work) {
    return yield* afterWork(thread, work).pipe(
      Effect.catchTag("EnvironmentUnavailable", () => Effect.succeed<ReadonlyArray<string>>([])),
      Effect.catchDefect((defect) =>
        Effect.as(Effect.logError("It was not looked where an agent has worked", { defect }), []),
      ),
    );
  });

  const setMain = Effect.fn("Folders.setMain")(function* (id: FolderId) {
    const isMain = yield* Effect.gen(function* () {
      const folder = yield* store.get(id);
      return folder !== undefined && (yield* store.turn(folder.projectId)) && (yield* store.setMain(id));
    }).pipe(atomically, orDieAway);
    return isMain ? undefined : yield* new NotFound({ entity: "Folder", id });
  });

  const remove = Effect.fn("Folders.remove")(function* (id: FolderId, by: "person" | "agent") {
    const folder = yield* ask(store.get(id));
    if (folder === undefined || (by === "agent" && folder.isHidden)) {
      return;
    }
    if (by === "person") {
      yield* orDieAway(atomically(Effect.andThen(store.turn(folder.projectId), store.hide(id))));
      return;
    }
    const isGone =
      !folder.isByAgent &&
      (yield* files.entry(yield* Effect.orDie(catalog.environment(folder.environmentId)), folder.path).pipe(
        Effect.map((entry) => entry === undefined),
        // It may well be there.
        Effect.catchTag("FileFailed", () => Effect.succeed(false)),
      ));
    yield* Effect.gen(function* () {
      yield* store.turn(folder.projectId);
      // A person may have added it themselves by now, or taken it away, which is to be known later.
      const now = yield* store.get(id);
      if (now === undefined || now.isHidden) {
        return undefined;
      }
      if (!now.isByAgent && !isGone) {
        return yield* problem(`The person added ${folder.path} themselves. Ask them to take it away.`);
      }
      yield* store.remove(id);
      // Nor been seen.
      return yield* checkouts.forget(now.projectId, now);
    }).pipe(atomically, orDieAway);
  });

  return Folders.of({
    list,
    look,
    wanted: wantedBy,
    known: knownInFolders,
    lookIn,
    make,
    beginIn,
    add,
    begin,
    beginOf,
    beginAnew,
    tell,
    placed,
    told: toldInFolders,
    afterWork: afterWorkInFolders,
    setMain,
    remove,
  });
});

export const FoldersLive = Layer.effect(Folders, makeFolders()).pipe(
  Layer.provide(Layer.mergeAll(CheckoutStoreLive, FolderStoreLive, ToldFolderStoreLive)),
);
