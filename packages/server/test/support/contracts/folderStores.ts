import type { EnvironmentId } from "@loft/domain/Environment";
import type { ProjectId } from "@loft/domain/Project";
import { FolderId } from "@loft/domain/ProjectFolder";
import type { ThreadId } from "@loft/domain/Thread";
import type { ZoneId } from "@loft/domain/Zone";
import { RepositoryId } from "@loft/domain/Repository";
import { expect, layer } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";

import { FolderStore } from "../../../src/folders/FolderStore.ts";
import { ToldFolderStore } from "../../../src/folders/ToldFolderStore.ts";
import { CheckoutStore } from "../../../src/repositories/CheckoutStore.ts";

/** What folders are of, wherever that is kept. */
export class FolderGround extends Context.Service<
  FolderGround,
  {
    readonly environment: Effect.Effect<EnvironmentId>;
    readonly zone: Effect.Effect<ZoneId>;
    /** One that has these environments. */
    readonly project: (of: {
      readonly environmentIds: ReadonlyArray<EnvironmentId>;
      readonly zoneId?: ZoneId;
      readonly parentId?: ProjectId;
    }) => Effect.Effect<ProjectId>;
    readonly thread: (id: ProjectId) => Effect.Effect<ThreadId>;
  }
>()("@loft/server/test/FolderGround") {}

const NOWHERE = FolderId.make("00000000-0000-4000-8000-000000000000");
const plain = (environmentId: EnvironmentId, path: string) => ({
  environmentId,
  path,
  remote: null,
  isRepository: false,
});
/** A project with an environment. */
export const projectHere = Effect.gen(function* () {
  const ground = yield* FolderGround;
  const environmentId = yield* ground.environment;
  return { environmentId, projectId: yield* ground.project({ environmentIds: [environmentId] }) };
});

/** What the stores of folders and of checkouts promise, wherever they keep them. */
export const folderStoresContract = <E>(
  where: Layer.Layer<FolderStore | ToldFolderStore | CheckoutStore | FolderGround, E>,
) => {
  layer(where)("a store of folders", (it) => {
    it.effect("has the folders of a project in the order they came, of which the only one is the main one", () =>
      Effect.gen(function* () {
        const store = yield* FolderStore;
        const { projectId, environmentId } = yield* projectHere;
        const remote = "https://git.example/tides.git";
        const one = yield* store.put(projectId, { environmentId, path: "/b", remote, isRepository: true }, "person");
        const shown = { id: one, environmentId, path: "/b", remote, isRepository: true };
        expect(yield* store.shown(projectId)).toEqual([{ ...shown, isMain: true }]);
        expect(yield* store.get(one)).toEqual({ ...shown, isMain: true, projectId, isHidden: false, isByAgent: false });
        const other = yield* store.put(projectId, plain(environmentId, "/a"), "agent");
        // Nobody has said by now which of them it is.
        expect((yield* store.shown(projectId)).map(({ id, isMain }) => [id, isMain])).toEqual([
          [one, false],
          [other, false],
        ]);
        expect(yield* store.setMain(other)).toBe(true);
        expect(yield* store.setMain(one)).toBe(true);
        expect((yield* store.ofProjectAt(projectId, environmentId)).map(({ isMain }) => isMain)).toEqual([true, false]);
        yield* store.remove(one);
        expect((yield* store.shown(projectId)).map(({ id, isMain }) => [id, isMain])).toEqual([[other, true]]);
        expect([yield* store.get(one), yield* store.setMain(NOWHERE)]).toEqual([undefined, false]);
      }),
    );

    it.effect("shows none that is hidden, or whose environment the project does not have", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* FolderStore, yield* FolderGround];
        const { projectId, environmentId } = yield* projectHere;
        const elsewhere = yield* ground.environment;
        const [hidden, left] = [
          yield* store.put(projectId, plain(environmentId, "/hidden"), "person"),
          yield* store.put(projectId, plain(environmentId, "/left"), "person"),
        ];
        const away = yield* store.put(projectId, plain(elsewhere, "/away"), "person");
        yield* store.setMain(hidden);
        yield* store.hide(hidden);
        expect((yield* store.shown(projectId)).map(({ id, isMain }) => [id, isMain])).toEqual([[left, true]]);
        expect((yield* store.at(environmentId)).map(({ id }) => id)).toEqual([left]);
        expect((yield* store.at(elsewhere)).map(({ id }) => id)).toEqual([away]);
        const all = yield* store.ofProjectAt(projectId, environmentId);
        expect(all.map(({ id, isHidden, isMain }) => [id, isHidden, isMain])).toEqual([
          [hidden, true, false],
          [left, false, true],
        ]);
        // It is not to be the main one, and the one that is stays it.
        yield* store.setMain(left);
        expect(yield* store.setMain(hidden)).toBe(false);
        yield* store.put(projectId, plain(environmentId, "/more"), "person");
        expect((yield* store.shown(projectId)).map(({ id, isMain }) => [id, isMain])).toContainEqual([left, true]);
      }),
    );

    it.effect("shows one again as it is now, and leaves to a person what was theirs", () =>
      Effect.gen(function* () {
        const store = yield* FolderStore;
        const { projectId, environmentId } = yield* projectHere;
        const put = (by: "person" | "agent", isRepository = false) =>
          store.put(projectId, { ...plain(environmentId, "/a"), isRepository }, by);
        const id = yield* put("agent");
        expect(yield* store.get(id)).toMatchObject({ isByAgent: true });
        yield* store.hide(id);
        expect(yield* put("agent", true)).toBe(id);
        expect(yield* store.get(id)).toMatchObject({ isHidden: false, isRepository: true, isByAgent: true });
        yield* put("person");
        yield* put("agent");
        expect(yield* store.get(id)).toMatchObject({ isRepository: false, isByAgent: false });
        // The same path is another folder in another project.
        const { projectId: other } = yield* projectHere;
        expect(yield* store.put(other, plain(environmentId, "/a"), "person")).not.toBe(id);
      }),
    );

    it.effect("gives the turn only of a project that is there", () =>
      Effect.gen(function* () {
        const store = yield* FolderStore;
        const { projectId } = yield* projectHere;
        const gone: typeof projectId = `${projectId.slice(0, -4)}0000` as typeof projectId;
        expect([yield* store.turn(projectId), yield* store.turn(gone)]).toEqual([true, false]);
      }),
    );
  });

  layer(where)("a store of what agents were told of folders", (it) => {
    it.effect("has where a thread begins as it was told first, until it is told anew", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* ToldFolderStore, yield* FolderGround];
        const { projectId, environmentId } = yield* projectHere;
        const [id, other] = [yield* ground.thread(projectId), yield* ground.thread(projectId)];
        const second = yield* ground.environment;
        const at = { path: "/a", isOfProject: true };
        expect(yield* store.begin(id, environmentId)).toBeUndefined();
        expect(yield* store.addBegin(id, environmentId, at)).toBe(true);
        expect(yield* store.addBegin(id, environmentId, undefined)).toBe(false);
        expect(yield* store.begin(id, environmentId)).toEqual({ threadId: id, environmentId, ...at });
        yield* store.putBegin(id, environmentId, undefined);
        // The home folder is something that was told too.
        expect(yield* store.begin(id, environmentId)).toMatchObject({ path: null, isOfProject: false });
        yield* store.putBegin(other, environmentId, at);
        yield* store.replaceBegins(id, new Map([[second, at]]));
        expect(yield* store.begin(id, environmentId)).toBeUndefined();
        expect(yield* store.begin(id, second)).toMatchObject(at);
        expect(yield* store.begin(other, environmentId)).toMatchObject(at);
      }),
    );

    it.effect("notes once for each thread and environment that a folder was asked about", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* ToldFolderStore, yield* FolderGround];
        const { projectId, environmentId } = yield* projectHere;
        const [threadId, other] = [yield* ground.thread(projectId), yield* ground.thread(projectId)];
        const second = yield* ground.environment;
        const add = (path: string, more = {}) => store.addReminder({ threadId, environmentId, path, ...more });
        expect([yield* add("/b"), yield* add("/a"), yield* add("/b")]).toEqual([true, true, false]);
        expect([yield* add("/b", { threadId: other }), yield* add("/b", { environmentId: second })]).toEqual([
          true,
          true,
        ]);
        expect(yield* store.reminders(threadId, environmentId)).toEqual(["/a", "/b"]);
      }),
    );
  });

  layer(where)("a store of checkouts", (it) => {
    it.effect("has those that were seen beside those that are folders, but for what a person took away", () =>
      Effect.gen(function* () {
        const [store, folders, ground] = [yield* CheckoutStore, yield* FolderStore, yield* FolderGround];
        const { projectId, environmentId } = yield* projectHere;
        const elsewhere = yield* ground.environment;
        const at = (path: string, remote: string | null = null) => ({ environmentId, path, remote });
        yield* folders.put(projectId, { ...at("/folder", "r1"), isRepository: true }, "person");
        yield* folders.put(projectId, plain(environmentId, "/plain"), "person");
        // It has become a checkout since.
        const taken = yield* folders.put(projectId, plain(environmentId, "/taken"), "person");
        yield* folders.hide(taken);
        for (const seen of [at("/folder", "old"), at("/seen"), at("/taken"), at("/seen", "r2")]) {
          yield* store.see(projectId, seen);
        }
        yield* store.see(projectId, { ...at("/away"), environmentId: elsewhere });
        expect(yield* store.ofProject(projectId)).toEqual([at("/folder", "r1"), at("/seen", "r2")]);
        // What is in an environment stays there, whether the project has that now or not.
        expect(yield* store.at([elsewhere])).toEqual([
          { projectId, environmentId: elsewhere, path: "/away", isFolder: true },
        ]);
        expect((yield* store.at([environmentId])).map(({ path }) => path)).toEqual(["/folder", "/seen"]);
        expect(yield* store.at([])).toEqual([]);
        yield* store.forget(projectId, at("/seen"));
        expect(yield* store.ofProject(projectId)).toEqual([at("/folder", "r1")]);
      }),
    );

    it.effect("tells those that a project works in as its folders from what its agents have only been in", () =>
      Effect.gen(function* () {
        const [store, folders] = [yield* CheckoutStore, yield* FolderStore];
        const { projectId, environmentId } = yield* projectHere;
        const { projectId: other } = yield* projectHere;
        const own = Effect.map(store.at([environmentId]), (all) =>
          all.flatMap((one) => (one.projectId === projectId && one.isFolder ? [one.path] : [])),
        );
        for (const path of ["/work/app", "/work/apple", "/work/docs", "/trees/fix"]) {
          yield* store.see(projectId, { environmentId, path, remote: null });
        }
        yield* folders.put(other, plain(environmentId, "/work"), "person");
        // Nobody has said yet where it works.
        const before = yield* own;
        const hidden = yield* folders.put(projectId, plain(environmentId, "/work/docs"), "person");
        yield* folders.hide(hidden);
        yield* folders.put(projectId, plain(environmentId, "/work/app"), "agent");
        yield* folders.put(projectId, plain(environmentId, "/trees"), "agent");
        expect({ before: before.length, after: (yield* own).toSorted() }).toEqual({
          before: 4,
          after: ["/trees/fix", "/work/app"],
        });
      }),
    );

    it.effect("says where a folder of a project is, whether it is a checkout or not", () =>
      Effect.gen(function* () {
        const [store, folders, ground] = [yield* CheckoutStore, yield* FolderStore, yield* FolderGround];
        const environmentId = yield* ground.environment;
        const id = yield* ground.project({ environmentIds: [environmentId] });
        yield* folders.put(id, { ...plain(environmentId, "/site"), isRepository: true }, "person");
        const folderId = yield* folders.put(id, plain(environmentId, "/papers"), "person");
        const place = yield* store.placeOf(RepositoryId.make(folderId));
        expect(place).toEqual({ environmentId, path: "/papers" });
        expect(yield* store.placeOf(RepositoryId.make(crypto.randomUUID()))).toBeUndefined();
      }),
    );

    it.effect("says from where those of a project and directly inside it are, each once in a zone", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* CheckoutStore, yield* FolderGround];
        const environmentId = yield* ground.environment;
        const [zoneId, elsewhere] = [yield* ground.zone, yield* ground.zone];
        const environmentIds = [environmentId];
        const top = yield* ground.project({ environmentIds, zoneId });
        const inside = yield* ground.project({ environmentIds, zoneId, parentId: top });
        const below = yield* ground.project({ environmentIds, zoneId, parentId: inside });
        const other = yield* ground.project({ environmentIds, zoneId: elsewhere });
        const word = crypto.randomUUID();
        const seen = [
          [top, "/a", `b ${word}`],
          [top, "/none", null],
          [inside, "/a", `a ${word}`],
          [inside, "/b", `b ${word}`],
          [below, "/c", `c ${word}`],
          [other, "/a", `a ${word}`],
        ] as const;
        for (const [id, path, remote] of seen) {
          yield* store.see(id, { environmentId, path, remote });
        }
        expect(yield* store.remotes([top])).toEqual([
          { zoneId, remote: `a ${word}` },
          { zoneId, remote: `b ${word}` },
        ]);
        const all = (yield* store.remotes()).filter(({ remote }) => remote.endsWith(word));
        expect(all).toHaveLength(4);
        expect(all).toContainEqual({ zoneId: elsewhere, remote: `a ${word}` });
      }),
    );
  });
};
