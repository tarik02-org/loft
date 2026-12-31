import type { ProjectId } from "@loft/domain/Project";
import * as PosixPath from "@loft/utils/PosixPath";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import type { FolderRows } from "../folders/FolderStoreTest.ts";
import { CheckoutStore } from "./CheckoutStore.ts";
import type { StoredCheckout } from "./CheckoutStore.ts";

const checkout = ({ environmentId, path, remote }: StoredCheckout): StoredCheckout => ({
  environmentId,
  path,
  remote,
});

/** `CheckoutStore` over rows in memory. */
export const checkoutStoreTest = ({ projects, folders, seen }: FolderRows) => {
  const indexOf = (id: ProjectId, { environmentId, path }: Pick<StoredCheckout, "environmentId" | "path">) =>
    seen.findIndex((one) => one.projectId === id && one.environmentId === environmentId && one.path === path);
  /** A person's word on one counts before what was seen. */
  const of = (id: ProjectId): ReadonlyArray<StoredCheckout> => {
    const own = [...folders.values()].filter(({ projectId }) => projectId === id);
    return [
      ...own.filter(({ isRepository, isHidden }) => isRepository && !isHidden),
      ...seen.filter(
        ({ projectId, environmentId, path }) =>
          projectId === id &&
          !own.some(
            (one) => one.environmentId === environmentId && one.path === path && (one.isRepository || one.isHidden),
          ),
      ),
    ].map(checkout);
  };
  return Layer.succeed(CheckoutStore, {
    all: Effect.sync(() => seen.map(checkout)),
    ofProject: (id) =>
      Effect.sync(() =>
        of(id).filter(({ environmentId }) => projects.get(id)?.environmentIds.has(environmentId) === true),
      ),
    at: (ids) =>
      Effect.sync(() =>
        [...projects.keys()].flatMap((projectId) =>
          of(projectId)
            .filter(({ environmentId }) => ids.includes(environmentId))
            .map(({ environmentId, path }) => {
              const there = [...folders.values()].filter(
                (one) => one.projectId === projectId && one.environmentId === environmentId && !one.isHidden,
              );
              const isFolder = there.length === 0 || there.some((one) => PosixPath.isWithin(path, one.path));
              return { projectId, environmentId, path, isFolder };
            }),
        ),
      ),
    remotes: (within) =>
      Effect.sync(() => {
        const found = [...projects].flatMap(([id, { zoneId, parentId }]) =>
          within === undefined || within.includes(id) || (parentId !== null && within.includes(parentId))
            ? of(id).flatMap(({ remote }) => (remote === null ? [] : [{ zoneId, remote }]))
            : [],
        );
        return found
          .filter(
            (one, at) => found.findIndex(({ zoneId, remote }) => zoneId === one.zoneId && remote === one.remote) === at,
          )
          .toSorted((one, other) => (one.remote < other.remote ? -1 : 1));
      }),
    placeOf: (id) =>
      Effect.sync(() => {
        const found = [...folders.values()].find((one) => one.id === id);
        return found === undefined ? undefined : { environmentId: found.environmentId, path: found.path };
      }),
    see: (projectId, found) =>
      Effect.sync(() => {
        const at = indexOf(projectId, found);
        seen.splice(at === -1 ? seen.length : at, 1, { ...checkout(found), projectId });
      }),
    forget: (id, one) =>
      Effect.sync(() => {
        const at = indexOf(id, one);
        if (at !== -1) {
          seen.splice(at, 1);
        }
      }),
  });
};
