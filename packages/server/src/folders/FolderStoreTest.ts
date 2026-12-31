import type { EnvironmentId } from "@loft/domain/Environment";
import type { ProjectId } from "@loft/domain/Project";
import { FolderId } from "@loft/domain/ProjectFolder";
import type { ThreadId } from "@loft/domain/Thread";
import type { ZoneId } from "@loft/domain/Zone";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import type { StoredCheckout } from "../repositories/CheckoutStore.ts";
import type { Begin } from "./Folders.ts";
import { FolderStore } from "./FolderStore.ts";
import type { StoredFolder } from "./FolderStore.ts";
import { ToldFolderStore } from "./ToldFolderStore.ts";
import type { Reminder, ToldBegin } from "./ToldFolderStore.ts";

/** What rows of folders are of. */
interface ProjectWithFolders {
  readonly zoneId: ZoneId;
  readonly parentId: ProjectId | null;
  /** Those that it has now. */
  readonly environmentIds: ReadonlySet<EnvironmentId>;
}
/** Folders of projects and what agents know of them, with the checkouts that these were in: they are asked together. */
export interface FolderRows {
  readonly projects: Map<ProjectId, ProjectWithFolders>;
  readonly folders: Map<FolderId, StoredFolder>;
  readonly seen: Array<StoredCheckout & { readonly projectId: ProjectId }>;
  readonly begins: Array<ToldBegin>;
  readonly reminders: Array<Reminder>;
}
export const makeFolderRows = (): FolderRows => ({
  projects: new Map(),
  folders: new Map(),
  seen: [],
  begins: [],
  reminders: [],
});

const areTogether = (one: StoredFolder, other: StoredFolder) =>
  one.projectId === other.projectId && one.environmentId === other.environmentId;

/** `FolderStore` over rows in memory. */
export const folderStoreTest = ({ projects, folders }: FolderRows) => {
  /** The only one is the main one, without a word. */
  const shown = (folder: StoredFolder): StoredFolder => ({
    ...folder,
    isMain:
      folder.isMain ||
      (!folder.isHidden &&
        ![...folders.values()].some((one) => one.id !== folder.id && !one.isHidden && areTogether(one, folder))),
  });
  const all = () => [...folders.values()].map(shown);
  const change = (id: FolderId, to: Partial<StoredFolder>) => {
    const folder = folders.get(id);
    if (folder !== undefined) {
      folders.set(id, { ...folder, ...to });
    }
  };
  return Layer.succeed(FolderStore, {
    all: Effect.sync(all),
    shown: (id) =>
      Effect.sync(() =>
        all()
          .filter(
            ({ projectId, environmentId, isHidden }) =>
              projectId === id && !isHidden && projects.get(id)?.environmentIds.has(environmentId) === true,
          )
          .map(({ projectId: _projectId, isHidden: _isHidden, isByAgent: _isByAgent, ...folder }) => folder),
      ),
    at: (id) => Effect.sync(() => all().filter(({ environmentId, isHidden }) => environmentId === id && !isHidden)),
    ofProjectAt: (id, environmentId) =>
      Effect.sync(() => all().filter((one) => one.projectId === id && one.environmentId === environmentId)),
    get: (id) => Effect.sync(() => all().find((one) => one.id === id)),
    turn: (id) => Effect.sync(() => projects.has(id)),
    put: (projectId, { environmentId, path, remote, isRepository }, by) =>
      Effect.sync(() => {
        const known = [...folders.values()].find(
          (one) => one.projectId === projectId && one.environmentId === environmentId && one.path === path,
        );
        const isByAgent = by === "agent";
        if (known !== undefined) {
          change(known.id, { remote, isRepository, isHidden: false, isByAgent: known.isByAgent && isByAgent });
          return known.id;
        }
        const id = FolderId.make(crypto.randomUUID());
        const more = { isMain: false, isHidden: false, isByAgent };
        folders.set(id, { id, projectId, environmentId, path, remote, isRepository, ...more });
        return id;
      }),
    setMain: (id) =>
      Effect.sync(() => {
        const folder = folders.get(id);
        if (folder === undefined || folder.isHidden) {
          return false;
        }
        for (const other of folders.values()) {
          if (areTogether(other, folder)) {
            change(other.id, { isMain: other.id === id });
          }
        }
        return true;
      }),
    hide: (id) =>
      Effect.sync(() => {
        change(id, { isHidden: true, isMain: false });
      }),
    remove: (id) =>
      Effect.sync(() => {
        folders.delete(id);
      }),
  });
};

const beginOf = (threadId: ThreadId, environmentId: EnvironmentId, from: Begin | undefined): ToldBegin => ({
  threadId,
  environmentId,
  path: from?.path ?? null,
  isOfProject: from?.isOfProject ?? false,
});

/** `ToldFolderStore` over rows in memory. */
export const toldFolderStoreTest = ({ begins, reminders }: FolderRows) => {
  const indexOf = (id: ThreadId, environmentId: EnvironmentId) =>
    begins.findIndex((one) => one.threadId === id && one.environmentId === environmentId);
  const put = (row: ToldBegin) => {
    const at = indexOf(row.threadId, row.environmentId);
    begins.splice(at === -1 ? begins.length : at, 1, row);
  };
  const ofThread = (id: ThreadId, environmentId: EnvironmentId) =>
    reminders.filter((one) => one.threadId === id && one.environmentId === environmentId).map(({ path }) => path);
  return Layer.succeed(ToldFolderStore, {
    all: Effect.sync(() => ({ begins: [...begins], reminders: [...reminders] })),
    begin: (id, environmentId) => Effect.sync(() => begins[indexOf(id, environmentId)]),
    addBegin: (id, environmentId, from) =>
      Effect.sync(() => {
        const isNew = indexOf(id, environmentId) === -1;
        if (isNew) {
          put(beginOf(id, environmentId, from));
        }
        return isNew;
      }),
    putBegin: (id, environmentId, from) =>
      Effect.sync(() => {
        put(beginOf(id, environmentId, from));
      }),
    replaceBegins: (id, all) =>
      Effect.sync(() => {
        const others = begins.filter(({ threadId }) => threadId !== id);
        const own = [...all].map(([environmentId, from]) => beginOf(id, environmentId, from));
        begins.splice(0, begins.length, ...others, ...own);
      }),
    reminders: (id, environmentId) => Effect.sync(() => ofThread(id, environmentId).toSorted()),
    addReminder: (reminder) =>
      Effect.sync(() => {
        const isNew = !ofThread(reminder.threadId, reminder.environmentId).includes(reminder.path);
        if (isNew) {
          reminders.push(reminder);
        }
        return isNew;
      }),
  });
};
