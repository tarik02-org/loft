import { expect, layer } from "@effect/vitest";
import type { FileAddress } from "@loft/domain/FilePlace";
import type { ProjectId } from "@loft/domain/Project";
import { RepositoryId } from "@loft/domain/Repository";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";

import { CraftId } from "../src/contract/CraftId.ts";
import { CraftStore } from "../src/server/CraftStore.ts";

/** Makes the projects that crafts are of, wherever those are kept. */
export class CraftGround extends Context.Service<CraftGround, { readonly project: Effect.Effect<ProjectId> }>()(
  "@loft/plugin-crafts/test/CraftGround",
) {}

const KEPT: FileAddress = { place: null, path: "/workspace/tides 100%/a.html" };
const THERE: FileAddress = {
  place: { _tag: "Repository", repositoryId: RepositoryId.make("6a0e0a5c-6d0c-4a51-9d0c-1f3a7b0c2d11") },
  path: "docs/a.html",
};

/** What a store of crafts promises, wherever it keeps them. */
export const craftStoreContract = <E>(where: Layer.Layer<CraftStore | CraftGround, E>) => {
  layer(where)("a store of crafts", (it) => {
    it.effect("keeps a version for each other page of a file, and none for the same one", () =>
      Effect.gen(function* () {
        const store = yield* CraftStore;
        const projectId = yield* (yield* CraftGround).project;
        const shown = (page: string, title = "Tides") => store.keep({ projectId, file: KEPT, title, page });
        const numbers = [yield* shown("one"), yield* shown("one"), yield* shown("two"), yield* shown("one", "Waves")];
        expect(numbers).toEqual([1, 1, 2, 3]);
        const [craft, ...others] = yield* store.of(projectId);
        expect(others).toEqual([]);
        expect(craft).toMatchObject({
          file: KEPT,
          title: "Waves",
          versions: [{ number: 1 }, { number: 2 }, { number: 3 }],
        });
        expect(yield* store.page(projectId, KEPT)).toEqual({ number: 3, page: "one" });
        expect(yield* store.page(projectId, KEPT, 2)).toEqual({ number: 2, page: "two" });
        expect(yield* store.page(projectId, KEPT, 4)).toBeUndefined();
        expect(yield* store.last(projectId, KEPT)).toBe(3);
        const { id } = yield* Effect.fromNullishOr(craft);
        expect(yield* store.get(id)).toEqual({ projectId, file: KEPT, title: "Waves" });
        expect(yield* store.get(CraftId.make(crypto.randomUUID()))).toBeUndefined();
      }),
    );

    it.effect("copies all of a project for another one, which then goes its own way", () =>
      Effect.gen(function* () {
        const store = yield* CraftStore;
        const ground = yield* CraftGround;
        const [from, to] = [yield* ground.project, yield* ground.project];
        yield* store.keep({ projectId: from, file: KEPT, title: "Tides", page: "one" });
        yield* store.keep({ projectId: from, file: KEPT, title: "Tides", page: "two" });
        yield* store.keep({ projectId: from, file: THERE, title: "There", page: "b" });
        yield* store.copyAll(from, to);
        const [before, copied] = [yield* store.of(from), yield* store.of(to)];
        const withoutId = (all: typeof before) => all.map(({ id: _id, ...craft }) => craft);
        expect(withoutId(copied)).toEqual(withoutId(before));
        expect(copied.map(({ id }) => id)).not.toEqual(before.map(({ id }) => id));
        expect(yield* store.page(to, KEPT, 1)).toEqual({ number: 1, page: "one" });
        yield* store.keep({ projectId: to, file: KEPT, title: "Tides", page: "three" });
        expect([yield* store.last(from, KEPT), yield* store.last(to, KEPT)]).toEqual([2, 3]);
      }),
    );

    it.effect("knows a file by its project and its place, and has the one that was shown last first", () =>
      Effect.gen(function* () {
        const store = yield* CraftStore;
        const ground = yield* CraftGround;
        const [one, other] = [yield* ground.project, yield* ground.project];
        yield* store.keep({ projectId: one, file: KEPT, title: "Kept", page: "a" });
        yield* store.keep({ projectId: one, file: THERE, title: "There", page: "b" });
        yield* store.keep({ projectId: other, file: KEPT, title: "Of another", page: "c" });
        expect((yield* store.of(one)).map(({ title }) => title)).toEqual(["There", "Kept"]);
        yield* store.keep({ projectId: one, file: KEPT, title: "Kept", page: "a" });
        expect((yield* store.of(one)).map(({ file }) => file)).toEqual([KEPT, THERE]);
        expect((yield* store.page(other, KEPT))?.page).toBe("c");
        expect(yield* store.last(other, THERE)).toBeUndefined();
      }),
    );
  });
};
