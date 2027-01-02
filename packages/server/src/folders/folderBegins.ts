import { ask, makeAtomically, orDieAway } from "@loft/database/Store";
import type { Environment, EnvironmentId } from "@loft/domain/Environment";
import type { ProjectId } from "@loft/domain/Project";
import type { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";

import { MachineRecords } from "../environments/MachineRecords.ts";
import type { Begin, Folders, OfThread } from "./Folders.ts";
import { FolderStore } from "./FolderStore.ts";
import { ToldFolderStore } from "./ToldFolderStore.ts";

/** Where commands begin, as it is by now and as the agent of a thread was told. */
export const makeFolderBegins = Effect.fn("makeFolderBegins")(function* () {
  const store = yield* FolderStore;
  const told = yield* ToldFolderStore;
  const machines = yield* MachineRecords;
  const atomically = yield* makeAtomically();

  const begin = Effect.fn("Folders.begin")(function* (
    id: ProjectId,
    environment: Environment,
  ): Effect.fn.Return<Begin | undefined> {
    const main = (yield* ask(store.ofProjectAt(id, environment.id))).find(({ isMain }) => isMain);
    if (main !== undefined) {
      return { path: main.path, isOfProject: true };
    }
    if (environment.folder !== undefined) {
      return { path: environment.folder, isOfProject: false };
    }
    // The first that an archive keeps is where work in one that Loft made is not lost.
    const folder = (yield* machines.get(environment.id))?.spec.folders[0];
    return folder === undefined
      ? undefined
      : { path: /^[~/]/.test(folder) ? folder : `~/${folder}`, isOfProject: false };
  });

  /** As the agent of a thread was told last, if it was. */
  const lastTold = Effect.fnUntraced(function* (threadId: ThreadId, { id }: Environment) {
    const found = yield* ask(told.begin(threadId, id));
    return found === undefined
      ? undefined
      : { begin: found.path === null ? undefined : { path: found.path, isOfProject: found.isOfProject } };
  });

  const knownTo = Effect.fnUntraced(function* ({ id, projectId }: OfThread, environment: Environment) {
    const found = yield* lastTold(id, environment);
    return found === undefined ? yield* begin(projectId, environment) : found.begin;
  });

  const beginOf: Folders["Service"]["beginOf"] = Effect.fn("Folders.beginOf")(function* (thread, environment) {
    const found = yield* lastTold(thread.id, environment);
    if (found !== undefined) {
      return found.begin;
    }
    const from = yield* begin(thread.projectId, environment);
    const isFirst = yield* ask(told.addBegin(thread.id, environment.id, from));
    // Another call was first, and all of them begin in one place.
    return isFirst ? from : yield* knownTo(thread, environment);
  });

  const beginAnew: Folders["Service"]["beginAnew"] = Effect.fn("Folders.beginAnew")(function* (thread, environment) {
    const from = yield* begin(thread.projectId, environment);
    yield* ask(told.putBegin(thread.id, environment.id, from));
    return from;
  });

  /** Has a thread begin in all of these as it is by now. */
  const beginAll = Effect.fnUntraced(function* (thread: OfThread, environments: ReadonlyArray<Environment>) {
    const begins = new Map<EnvironmentId, Begin | undefined>();
    for (const environment of environments) {
      begins.set(environment.id, yield* begin(thread.projectId, environment));
    }
    const change = told.replaceBegins(thread.id, begins);
    // Without any it is a single statement.
    yield* begins.size === 0 ? ask(change) : orDieAway(atomically(change));
    return begins;
  });

  return { begin, knownTo, beginOf, beginAnew, beginAll };
});
