import { fileId } from "@loft/domain/FilePlace";
import type { FileAddress } from "@loft/domain/FilePlace";
import type { ProjectId } from "@loft/domain/Project";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import type { Craft } from "../Craft.ts";
import { CraftId } from "../contract/CraftId.ts";
import { CraftStore } from "./CraftStore.ts";
import type { Shown } from "./CraftStore.ts";

interface Kept extends Pick<Shown, "projectId" | "file" | "title"> {
  readonly id: CraftId;
  readonly shownAt: number;
  readonly versions: ReadonlyArray<Craft["versions"][number] & { readonly page: string }>;
}

/** `CraftStore` in memory. */
export const CraftStoreTest = Layer.sync(CraftStore, () => {
  // The one that was shown last is the last one.
  const all = new Map<string, Kept>();
  const found = (id: ProjectId, file: FileAddress, number?: number) =>
    all.get(fileId(id, file))?.versions.findLast((one) => number === undefined || one.number === number);
  return {
    of: (id) =>
      Effect.sync(() =>
        [...all.values()]
          .filter(({ projectId }) => projectId === id)
          .toReversed()
          .map(({ id: craftId, file, title, shownAt, versions }) => ({
            id: craftId,
            file,
            title,
            shownAt,
            versions: versions.map((one) => ({ number: one.number, shownAt: one.shownAt })),
          })),
      ),
    get: (id) =>
      Effect.sync(() => {
        const one = [...all.values()].find((kept) => kept.id === id);
        return one && { projectId: one.projectId, file: one.file, title: one.title };
      }),
    copyAll: (from, projectId) =>
      Effect.sync(() => {
        for (const one of [...all.values()].filter((kept) => kept.projectId === from)) {
          all.set(fileId(projectId, one.file), { ...one, id: CraftId.make(crypto.randomUUID()), projectId });
        }
      }),
    keep: ({ projectId, file, title, page }) =>
      Effect.map(Clock.currentTimeMillis, (shownAt) => {
        const key = fileId(projectId, file);
        const versions = all.get(key)?.versions ?? [];
        const last = versions.at(-1);
        const number = last?.page === page ? last.number : (last?.number ?? 0) + 1;
        const id = all.get(key)?.id ?? CraftId.make(crypto.randomUUID());
        all.delete(key);
        all.set(key, {
          id,
          projectId,
          file,
          title,
          shownAt,
          versions: number === last?.number ? versions : [...versions, { number, shownAt, page }],
        });
        return number;
      }),
    page: (id, file, number) =>
      Effect.sync(() => {
        const one = found(id, file, number);
        return one && { number: one.number, page: one.page };
      }),
    last: (id, file) => Effect.sync(() => found(id, file)?.number),
  };
});
