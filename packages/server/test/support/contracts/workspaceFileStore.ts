import type { ProjectId } from "@loft/domain/Project";
import { expect, layer } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import type * as Layer from "effect/Layer";

import { WorkspaceFileStore } from "../../../src/files/WorkspaceFileStore.ts";

/** Projects, wherever they are kept. */
export class WorkspaceGround extends Context.Service<WorkspaceGround, { readonly project: Effect.Effect<ProjectId> }>()(
  "@loft/server/test/WorkspaceGround",
) {}

const project = Effect.flatMap(WorkspaceGround, (ground) => ground.project);
const file = (path: string, content: Uint8Array | null = Uint8Array.of(1, 0, 255)) => ({
  id: crypto.randomUUID(),
  path,
  kind: "file" as const,
  mode: 0o644,
  size: content?.length ?? 0,
  content,
  target: null,
});
const folder = (path: string) => ({ ...file(path, null), kind: "directory" as const, mode: 0o755 });
const pathsOf = (all: ReadonlyArray<{ readonly path: string }>) => all.map(({ path }) => path);
const isRefused = <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.map(Effect.exit(effect), Exit.isFailure);

/** What a store of the files of projects promises, wherever it keeps them. */
export const workspaceFileStoreContract = <E>(where: Layer.Layer<WorkspaceFileStore | WorkspaceGround, E>) => {
  layer(where)("a store of files of projects", (it) => {
    it.effect("has a file, a folder and a link as they were put, each in its project alone", () =>
      Effect.gen(function* () {
        const store = yield* WorkspaceFileStore;
        const [id, other] = [yield* project, yield* project];
        const [text, notes] = [file("/a"), folder("/notes")];
        const link = { ...file("/link", null), kind: "symlink" as const, mode: 0o777, target: "../a" };
        for (const one of [link, notes, text]) {
          yield* store.put(id, one);
        }
        yield* store.put(other, file("/a", Uint8Array.of(9)));
        const { content, ...at } = text;
        const [found] = yield* store.at(id, ["/a", "/none"]);
        expect(found).toEqual({ ...at, modifiedAt: expect.any(Number) });
        expect(yield* store.content(id, "/a")).toEqual({ id: text.id, content });
        expect(yield* store.content(id, "/link")).toEqual({ id: link.id, content: null });
        expect(yield* store.content(id, "/none")).toBeUndefined();
        expect((yield* store.of(id)).map(({ path, kind, target }) => [path, kind, target])).toEqual([
          ["/a", "file", null],
          ["/link", "symlink", "../a"],
          ["/notes", "directory", null],
        ]);
        const all = (yield* store.all).filter(({ projectId }) => projectId === id || projectId === other);
        expect(all).toHaveLength(4);
      }),
    );

    it.effect("tells what is in a folder from what is below it, and from what is only called alike", () =>
      Effect.gen(function* () {
        const store = yield* WorkspaceFileStore;
        const id = yield* project;
        for (const path of ["/a", "/a/b", "/a/b/c", "/a.txt", "/ab", "/a%"]) {
          yield* store.put(id, folder(path));
        }
        expect(pathsOf(yield* store.in(id, "/a"))).toEqual(["/a/b"]);
        expect(pathsOf(yield* store.in(id, "/"))).toEqual(["/a", "/a%", "/a.txt", "/ab"]);
        expect(pathsOf(yield* store.from(id, "/a"))).toEqual(["/a", "/a/b", "/a/b/c"]);
        yield* store.remove(id, "/a");
        expect(pathsOf(yield* store.of(id))).toEqual(["/a%", "/a.txt", "/ab"]);
        // Nor is a name a pattern.
        for (const path of ["/a%/c", "/ab/c"]) {
          yield* store.put(id, folder(path));
        }
        expect(pathsOf(yield* store.from(id, "/a%"))).toEqual(["/a%", "/a%/c"]);
      }),
    );

    it.effect("puts a file in place of the one that is there, and counts what is taken but for that", () =>
      Effect.gen(function* () {
        const store = yield* WorkspaceFileStore;
        const id = yield* project;
        yield* store.put(id, { ...file("/a"), size: 100 });
        yield* store.put(id, { ...file("/b"), size: 20 });
        const next = { ...file("/a", Uint8Array.of(7)), size: 3, mode: 0o755 };
        yield* store.put(id, next);
        expect(yield* store.at(id, ["/a"])).toMatchObject([{ id: next.id, size: 3, mode: 0o755 }]);
        expect(yield* store.takenBeside(id, "/a")).toEqual({ count: 1, size: 20 });
        expect(yield* store.takenBeside(id, "/none")).toEqual({ count: 2, size: 23 });
        expect(yield* store.takenBeside(yield* project, "/a")).toEqual({ count: 0, size: 0 });
        expect(yield* isRefused(store.put(id, { ...file("/c"), content: null }))).toBe(true);
      }),
    );

    it.effect("moves one with what it has, but not to where another one is", () =>
      Effect.gen(function* () {
        const store = yield* WorkspaceFileStore;
        const id = yield* project;
        const [one, other] = [file("/a"), file("/dir/b")];
        yield* store.put(id, one);
        yield* store.put(id, other);
        yield* store.move(one.id, "/dir/a");
        expect(pathsOf(yield* store.in(id, "/dir"))).toEqual(["/dir/a", "/dir/b"]);
        expect(yield* store.content(id, "/dir/a")).toEqual({ id: one.id, content: one.content });
        expect(yield* isRefused(store.move(one.id, "/dir/b"))).toBe(true);
      }),
    );

    it.effect("changes only what is said of one", () =>
      Effect.gen(function* () {
        const store = yield* WorkspaceFileStore;
        const id = yield* project;
        yield* store.put(id, file("/a"));
        const at = Effect.map(store.at(id, ["/a"]), ([one]) => [one?.mode, one?.modifiedAt]);
        const [, before] = yield* at;
        yield* store.change(id, "/a", { mode: 0o600 });
        expect(yield* at).toEqual([0o600, before]);
        yield* store.change(id, "/a", { modifiedAt: 1_700_000_000_123 });
        expect(yield* at).toEqual([0o600, 1_700_000_000_123]);
      }),
    );

    it.effect("empties a project, and leaves it the key that it had first", () =>
      Effect.gen(function* () {
        const store = yield* WorkspaceFileStore;
        const [id, other] = [yield* project, yield* project];
        expect(yield* store.key(id)).toBeUndefined();
        yield* store.addKey(id, Uint8Array.of(1, 0, 255));
        yield* store.addKey(id, Uint8Array.of(2));
        yield* store.put(id, file("/a"));
        yield* store.put(other, file("/a"));
        yield* store.removeAll(id);
        expect([yield* store.of(id), (yield* store.of(other)).length]).toEqual([[], 1]);
        expect([yield* store.key(id), yield* store.key(other)]).toEqual([Uint8Array.of(1, 0, 255), undefined]);
      }),
    );
  });
};
