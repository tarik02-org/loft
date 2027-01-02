import { FOLDER_TOOL } from "@loft/domain/OwnTool";
import { ask } from "@loft/database/Store";
import type { Environment } from "@loft/domain/Environment";
import type { NotFound } from "@loft/domain/error";
import * as PosixPath from "@loft/utils/PosixPath";
import * as Effect from "effect/Effect";

import { EnvironmentConnections } from "../environments/EnvironmentConnections.ts";
import { Repositories } from "../repositories/Repositories.ts";
import type { Begin, OfThread } from "./Folders.ts";
import { FolderStore } from "./FolderStore.ts";
import type { StoredFolder } from "./FolderStore.ts";
import { checkoutIn, isNoWork } from "./noWork.ts";
import { ToldFolderStore } from "./ToldFolderStore.ts";
import type { Deed, Work } from "./work.ts";

const code = (path: string) => `\`${path}\``;

interface WorkPlaces {
  /** The environment that a call names. */
  readonly environmentAt: (
    thread: OfThread,
    at: string | undefined,
  ) => Effect.Effect<Environment | undefined, NotFound>;
  /** Where commands of a thread begin, as its agent knows it. */
  readonly knownTo: (thread: OfThread, environment: Environment) => Effect.Effect<Begin | undefined>;
}

/** What an agent is told as it has worked somewhere. Nothing becomes a folder of the project by that. */
export const makeAfterWork = Effect.fn("makeAfterWork")(function* ({ environmentAt, knownTo }: WorkPlaces) {
  const store = yield* FolderStore;
  const told = yield* ToldFolderStore;
  const connections = yield* EnvironmentConnections;
  const repositories = yield* Repositories;

  /** The folder that a deed was in, if it is one that somebody should hear of. */
  const placeOf = Effect.fnUntraced(function* (
    environment: Environment,
    { path, kind }: Deed,
    {
      personHome,
      ownHome,
      from,
      kept,
    }: {
      readonly personHome: string;
      readonly ownHome: string;
      readonly from: string;
      readonly kept: ReadonlyArray<StoredFolder>;
    },
  ) {
    const full = PosixPath.resolve(from, personHome, path);
    const home = PosixPath.isWithin(full, ownHome) ? ownHome : personHome;
    const within = kept.filter((one) => PosixPath.isWithin(full, one.path));
    // A worktree is often made inside of its repository, and is a folder of its own all the same.
    if ((within.length > 0 && kind !== "worktree") || isNoWork(full, home)) {
      return undefined;
    }
    const checkout = checkoutIn(yield* repositories.around(environment, full), home);
    const folder = checkout?.path ?? (kind === "file" ? PosixPath.parent(full) : full);
    return isNoWork(folder, home) || kept.some((one) => one.path === folder) ? undefined : { folder, checkout };
  });

  const afterWork = Effect.fn("Folders.afterWork")(function* (
    { id: threadId, projectId }: OfThread,
    { at, deeds }: Work,
  ) {
    const environment = yield* Effect.orDie(environmentAt({ id: threadId, projectId }, at));
    if (environment === undefined) {
      return [];
    }
    const { home: ownHome, personHome } = yield* connections.opened(environment);
    const usual = yield* knownTo({ id: threadId, projectId }, environment);
    const from = usual === undefined ? ownHome : PosixPath.resolve(ownHome, personHome, usual.path);
    const kept = yield* ask(store.ofProjectAt(projectId, environment.id));
    const hasNone = kept.every(({ isHidden }) => isHidden);
    const said: Array<string> = [];
    /** The folders that these are about. */
    const about = new Set<string>();
    for (const deed of deeds) {
      if (deed.kind === "gone") {
        const gone = PosixPath.resolve(from, personHome, deed.path);
        if (kept.some(({ path, isHidden }) => path === gone && !isHidden)) {
          about.add(gone);
          said.push(`${code(gone)} is still one of the folders of this project. Take it away with \`${FOLDER_TOOL}\`.`);
        }
        continue;
      }
      const place = yield* placeOf(environment, deed, { personHome, ownHome, from, kept });
      if (place === undefined || about.has(place.folder)) {
        continue;
      }
      const { folder, checkout } = place;
      // Where the environment's usual folder is, single files need no word.
      if (checkout === undefined && usual?.isOfProject === false && PosixPath.isWithin(folder, from)) {
        continue;
      }
      const before = yield* ask(told.reminders(threadId, environment.id));
      // Single files are often written into several folders of one place: a word for each would be too many.
      if (
        checkout === undefined &&
        before.some((path) => PosixPath.isWithin(folder, path) || PosixPath.isWithin(path, PosixPath.parent(folder)))
      ) {
        continue;
      }
      if (!(yield* ask(told.addReminder({ threadId, environmentId: environment.id, path: folder })))) {
        continue;
      }
      about.add(folder);
      said.push(
        deed.kind === "worktree"
          ? `${code(folder)} is not one of the folders of this project. If you go on in this worktree, add it with \`${FOLDER_TOOL}\`, so that the person sees its files and changes, and take it away again when you remove it.`
          : hasNone
            ? `This project has no folder at ${environment.name} yet. If your task is in ${code(folder)}, add it with \`${FOLDER_TOOL}\`, so that the person sees its files and changes, and commands begin there. If you only had to do this one thing there, go on without a word. You are told this once.`
            : `${code(folder)} is outside of the folders of this project. If your task is there, add it with \`${FOLDER_TOOL}\`, so that the person sees its files and changes. If you only had to do this one thing there, go on without a word. You are told this once.`,
      );
    }
    return said;
  });

  return afterWork;
});
